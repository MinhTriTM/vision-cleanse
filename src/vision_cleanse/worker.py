"""JSON-RPC 2.0 worker over stdio (newline-delimited JSON).

This is the backend half of the layered architecture: the GPUI
(Rust) desktop app spawns ``vision-cleanse-worker`` as a child
process and talks to it over stdin/stdout. There is no way to
write a GPUI interface in Python, so Python stays a headless
worker and Rust owns every pixel.

Protocol
--------
One JSON object per line on stdin, one JSON object per line on
stdout (NDJSON). stdout carries *only* protocol messages; all
diagnostics go to stderr so the stream can never be corrupted.

Requests::

    {"jsonrpc": "2.0", "id": 1, "method": "ping"}
    {"jsonrpc": "2.0", "id": 2, "method": "version"}
    {"jsonrpc": "2.0", "id": 3, "method": "scan",
     "params": {"root": "/data/set", "apply": false}}
    {"jsonrpc": "2.0", "id": 4, "method": "cancel"}
    {"jsonrpc": "2.0", "id": 5, "method": "shutdown"}

``serve()`` runs each ``scan`` on a worker thread so ``ping``
(heartbeat), ``cancel`` and ``shutdown`` stay responsive while a
long scan runs. ``ping`` reports ``busy``/``current_scan_id`` so
the GUI can tell a slow scan from a hung worker. ``cancel`` sets a
cooperative flag polled by ``core.clean`` at safe checkpoints; the
cancelled scan answers with error ``-32001`` and
``data.cancelled=true``. A second concurrent ``scan`` is rejected
with ``-32002`` (busy). ``shutdown`` cancels any running scan,
answers, then ``serve()`` returns 0; EOF on stdin does the same
without an answer.

Responses follow JSON-RPC 2.0: ``result`` on success, ``error``
with a standard code on failure (-32700 parse, -32600 invalid
request, -32601 method not found, -32602 invalid params,
-32603 internal error). Requests without an ``id`` are
notifications and get no response. Batch arrays are supported.

During ``scan`` the worker emits progress notifications::

    {"jsonrpc": "2.0", "method": "progress",
     "params": {"id": 3, "method": "scan", "stage": "started"}}
    {"jsonrpc": "2.0", "method": "progress",
     "params": {"id": 3, "method": "scan", "stage": "finished"}}

``scan`` params (all optional except ``root``) mirror
:func:`vision_cleanse.core.clean` / the CLI flags: ``splits``,
``phash_threshold``, ``dhash_threshold``, ``near_mode``,
``hash_algo``, ``apply`` (default false = dry-run),
``quarantine_dir``, ``report_dir``, ``coco``, ``coco_output``,
``lang``, ``min_size``, ``yolo``, ``charts``, ``charts_dir`` and
``allow_external_splits``. Unknown params are rejected so GUI
typos surface immediately instead of being silently ignored.
The ``result`` of ``scan`` is the full report dict from
``clean()``.
"""

from __future__ import annotations

import json
import queue
import sys
import threading
import traceback
from pathlib import Path
from typing import Any, Callable, TextIO

from . import __version__
from .core import ScanCancelled, clean
from .i18n import SUPPORTED

METHODS = ("ping", "version", "scan", "cancel", "shutdown")

# JSON-RPC 2.0 reserved error codes.
PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603
# Server-error range (-32000..-32099) for worker-specific states.
SCAN_CANCELLED = -32001
WORKER_BUSY = -32002


class WorkerState:
    """Shared mutable state between the serve loop and scan thread."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.cancel_event = threading.Event()
        self.current_scan_id: Any = None
        self.shutdown_requested = False

    @property
    def busy(self) -> bool:
        with self.lock:
            return self.current_scan_id is not None

    def begin_scan(self, request_id: Any) -> bool:
        """Claim the single scan slot; False when already busy."""
        with self.lock:
            if self.current_scan_id is not None:
                # Idempotent for the same id: serve() pre-claims the
                # slot before spawning the scan thread so a cancel
                # arriving immediately still lands on this scan.
                return self.current_scan_id == request_id
            self.current_scan_id = request_id
            self.cancel_event.clear()
            return True

    def end_scan(self, request_id: Any) -> None:
        with self.lock:
            if self.current_scan_id == request_id:
                self.current_scan_id = None

    def request_cancel(self) -> Any:
        """Set the cooperative cancel flag; return the scan id hit."""
        with self.lock:
            scan_id = self.current_scan_id
        if scan_id is not None:
            self.cancel_event.set()
        return scan_id


class RpcError(Exception):
    """An error that maps directly onto a JSON-RPC error object."""

    def __init__(self, code: int, message: str, data: Any = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.data = data


def _invalid(message: str) -> RpcError:
    return RpcError(INVALID_PARAMS, message)


# --- parameter validation helpers -------------------------------------
# bool is a subclass of int in Python, so every int check must
# exclude bool explicitly or ``true`` would pass as threshold 1.

def _check_bool(params: dict, name: str, default: bool | None) -> bool | None:
    value = params.get(name, default)
    if value is not None and not isinstance(value, bool):
        raise _invalid(f"'{name}' must be a boolean")
    return value


def _check_int(params: dict, name: str, default: int,
               lo: int, hi: int | None = None) -> int:
    value = params.get(name, default)
    if isinstance(value, bool) or not isinstance(value, int):
        raise _invalid(f"'{name}' must be an integer")
    if value < lo or (hi is not None and value > hi):
        bound = f"{lo}..{hi}" if hi is not None else f">= {lo}"
        raise _invalid(f"'{name}' must be {bound}, got {value}")
    return value


def _check_choice(params: dict, name: str, default: str,
                  choices: tuple[str, ...]) -> str:
    value = params.get(name, default)
    if value not in choices:
        raise _invalid(f"'{name}' must be one of {list(choices)}, got {value!r}")
    return value


def _check_path(params: dict, name: str) -> str | None:
    value = params.get(name)
    if value is not None and (not isinstance(value, str) or not value.strip()):
        raise _invalid(f"'{name}' must be a non-empty string path or null")
    return value


_SCAN_PARAMS = {
    "root", "splits", "phash_threshold", "dhash_threshold", "near_mode",
    "hash_algo", "apply", "quarantine_dir", "report_dir", "coco",
    "coco_output", "lang", "min_size", "yolo", "charts", "charts_dir",
    "allow_external_splits",
}


def _scan_kwargs(params: Any) -> dict:
    """Validate scan params and translate them to clean() kwargs."""
    if not isinstance(params, dict):
        raise _invalid("'params' must be an object")
    unknown = sorted(set(params) - _SCAN_PARAMS)
    if unknown:
        raise _invalid(f"unknown scan param(s): {', '.join(unknown)}")

    root = params.get("root")
    if not isinstance(root, str) or not root.strip():
        raise _invalid("'root' is required and must be a non-empty string path")
    if not Path(root).is_dir():
        raise _invalid(f"'root' is not an existing directory: {root}")

    splits = params.get("splits", ["train", "val", "test"])
    if (not isinstance(splits, list) or not splits
            or not all(isinstance(s, str) and s.strip() for s in splits)):
        raise _invalid("'splits' must be a non-empty list of split names")

    report_dir = _check_path(params, "report_dir")
    charts = _check_bool(params, "charts", False)
    charts_dir = _check_path(params, "charts_dir")
    if charts and charts_dir is None:
        # Mirror the CLI (<report-dir>/charts); without a report dir
        # put charts next to the dataset instead of the process cwd.
        if report_dir:
            charts_dir = str(Path(report_dir) / "charts")
        else:
            root_path = Path(root)
            charts_dir = str(root_path.parent / f"{root_path.name}_charts")

    return {
        "root": root,
        "splits": tuple(splits),
        "phash_threshold": _check_int(params, "phash_threshold", 10, 0, 64),
        "dhash_threshold": _check_int(params, "dhash_threshold", 10, 0, 64),
        "near_mode": _check_choice(params, "near_mode", "or", ("or", "and")),
        "hash_algo": _check_choice(params, "hash_algo", "md5", ("md5", "sha256")),
        # Dry-run stays the default: only an explicit apply=true moves files.
        "dry_run": not _check_bool(params, "apply", False),
        "quarantine_dir": _check_path(params, "quarantine_dir"),
        "report_dir": report_dir,
        "coco_path": _check_path(params, "coco"),
        "coco_output": _check_path(params, "coco_output"),
        "lang": _check_choice(params, "lang", "vi", tuple(SUPPORTED)),
        "min_size": _check_int(params, "min_size", 32, 0),
        "yolo": _check_bool(params, "yolo", None),
        "charts_dir": charts_dir if charts else None,
        "allow_external_splits": _check_bool(params, "allow_external_splits", False),
    }


# --- request dispatch ---------------------------------------------------

def _dispatch(method: str, params: Any,
              notify: Callable[[str, dict], None], request_id: Any,
              state: WorkerState) -> Any:
    if method == "ping":
        with state.lock:
            current = state.current_scan_id
        return {"pong": True, "status": "ok", "busy": current is not None,
                "current_scan_id": current}
    if method == "version":
        return {
            "version": __version__,
            "protocol": "jsonrpc-2.0-ndjson",
            "methods": list(METHODS),
        }
    if method == "cancel":
        scan_id = state.request_cancel()
        return {"cancelled": scan_id is not None, "scan_id": scan_id}
    if method == "shutdown":
        scan_id = state.request_cancel()
        state.shutdown_requested = True
        return {"shutdown": True, "cancelled_scan_id": scan_id}
    if method == "scan":
        try:
            kwargs = _scan_kwargs(params if params is not None else {})
        except Exception:
            state.end_scan(request_id)  # release serve()'s pre-claim
            raise
        if not state.begin_scan(request_id):
            raise RpcError(
                WORKER_BUSY,
                "worker is busy with another scan; cancel it first",
                data={"busy": True})
        notify("progress", {"id": request_id, "method": "scan",
                            "stage": "started", "root": kwargs["root"],
                            "dry_run": kwargs["dry_run"]})
        try:
            report = clean(cancel_check=state.cancel_event.is_set, **kwargs)
        except ScanCancelled:
            notify("progress", {"id": request_id, "method": "scan",
                                "stage": "cancelled"})
            raise RpcError(SCAN_CANCELLED, "scan cancelled",
                           data={"cancelled": True}) from None
        except Exception:
            notify("progress", {"id": request_id, "method": "scan",
                                "stage": "failed"})
            raise
        finally:
            state.end_scan(request_id)
        notify("progress", {"id": request_id, "method": "scan",
                            "stage": "finished",
                            "images_found": report.get("images_found"),
                            "to_quarantine": report.get("to_quarantine")})
        return report
    raise RpcError(METHOD_NOT_FOUND, f"method not found: {method!r}")


def _error_response(request_id: Any, error: RpcError) -> dict:
    body: dict[str, Any] = {"code": error.code, "message": error.message}
    if error.data is not None:
        body["data"] = error.data
    return {"jsonrpc": "2.0", "id": request_id, "error": body}


def handle_request(request: Any,
                   notify: Callable[[str, dict], None] | None = None,
                   state: WorkerState | None = None) -> dict | None:
    """Handle one decoded JSON-RPC request; return the response or None.

    ``notify(method, params)`` is called for progress notifications.
    Notifications (requests without ``id``) return ``None``.
    ``state`` is shared with the serve loop so cancel/shutdown can
    reach a scan running on another thread; a fresh state is used
    for one-shot calls (tests, embedding).
    """
    if notify is None:
        notify = lambda method, params: None  # noqa: E731
    if state is None:
        state = WorkerState()
    if not isinstance(request, dict) or request.get("jsonrpc") != "2.0" \
            or not isinstance(request.get("method"), str):
        return _error_response(
            request.get("id") if isinstance(request, dict) else None,
            RpcError(INVALID_REQUEST, "invalid JSON-RPC 2.0 request"),
        )
    is_notification = "id" not in request
    request_id = request.get("id")
    try:
        result = _dispatch(request["method"], request.get("params"),
                           notify, request_id, state)
    except RpcError as exc:
        return None if is_notification else _error_response(request_id, exc)
    except Exception as exc:  # noqa: BLE001 - report, never crash the worker
        traceback.print_exc(file=sys.stderr)
        if is_notification:
            return None
        return _error_response(
            request_id, RpcError(INTERNAL_ERROR, f"{type(exc).__name__}: {exc}"))
    if is_notification:
        return None
    return {"jsonrpc": "2.0", "id": request_id, "result": result}


def _send(stream: TextIO, payload: Any) -> None:
    # default=str is a safety net: a stray Path in a report must not
    # kill the protocol stream mid-response.
    stream.write(json.dumps(payload, ensure_ascii=False, default=str) + "\n")
    stream.flush()


def serve(stdin: TextIO, stdout: TextIO) -> int:
    """Serve NDJSON JSON-RPC requests until shutdown or EOF.

    Scans run on a daemon worker thread so ping/cancel/shutdown
    stay responsive during a long scan; every other method is
    answered inline. All stdout writes are serialized with a lock
    so progress notifications can never interleave mid-line with
    a response. Returns exit code 0 on clean shutdown/EOF.
    """
    state = WorkerState()
    send_lock = threading.Lock()
    scan_threads: list[threading.Thread] = []

    def send(payload: Any) -> None:
        with send_lock:
            _send(stdout, payload)

    def notify(method: str, params: dict) -> None:
        send({"jsonrpc": "2.0", "method": method, "params": params})

    def run_scan(request: dict) -> None:
        response = handle_request(request, notify, state)
        if response is not None:
            send(response)

    # Reader thread: stdin iteration blocks, and the main loop must
    # stay free to answer cancel/shutdown while a scan runs.
    lines: queue.Queue[str | None] = queue.Queue()

    def reader() -> None:
        try:
            for line in stdin:
                lines.put(line)
        except (OSError, ValueError):
            pass
        lines.put(None)  # EOF sentinel

    threading.Thread(target=reader, daemon=True,
                     name="vision-cleanse-stdin").start()

    while not state.shutdown_requested:
        line = lines.get()
        if line is None:  # EOF: GUI closed the pipe.
            break
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except json.JSONDecodeError as exc:
            send(_error_response(
                None, RpcError(PARSE_ERROR, f"parse error: {exc}")))
            continue
        if isinstance(request, list):  # JSON-RPC batch (inline)
            if not request:
                send(_error_response(
                    None, RpcError(INVALID_REQUEST, "empty batch")))
                continue
            responses = [r for r in (handle_request(item, notify, state)
                                     for item in request) if r is not None]
            if responses:
                send(responses)
            continue
        if isinstance(request, dict) and request.get("method") == "scan" \
                and "id" in request:
            if not state.begin_scan(request["id"]):
                send(_error_response(request["id"], RpcError(
                    WORKER_BUSY,
                    "worker is busy with another scan; cancel it first",
                    data={"busy": True})))
                continue
            thread = threading.Thread(
                target=run_scan, args=(request,), daemon=True,
                name="vision-cleanse-scan")
            scan_threads.append(thread)
            thread.start()
            continue
        response = handle_request(request, notify, state)
        if response is not None:
            send(response)

    # Clean shutdown: cancel any running scan and wait briefly for
    # it to unwind at its next checkpoint instead of dying mid-move.
    state.request_cancel()
    for thread in scan_threads:
        thread.join(timeout=10)
    return 0


def main() -> int:
    """Console entry point: ``vision-cleanse-worker``."""
    # Protocol is UTF-8 NDJSON regardless of the host console codepage.
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    print(f"vision-cleanse-worker {__version__} ready "
          f"(methods: {', '.join(METHODS)})", file=sys.stderr, flush=True)
    try:
        return serve(sys.stdin, sys.stdout)
    except BrokenPipeError:
        return 0


if __name__ == "__main__":
    sys.exit(main())
