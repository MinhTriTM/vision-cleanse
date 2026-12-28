"""Tests for the JSON-RPC 2.0 stdio worker (GPUI backend)."""

import io
import json
import shutil
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from helpers import gradient, noise

from vision_cleanse import __version__
from vision_cleanse.core import ScanCancelled
from vision_cleanse.worker import WorkerState, handle_request, serve


def _rpc(method, params=None, request_id=1):
    request = {"jsonrpc": "2.0", "id": request_id, "method": method}
    if params is not None:
        request["params"] = params
    return request


def _serve_lines(lines):
    stdout = io.StringIO()
    serve(io.StringIO("\n".join(lines) + "\n"), stdout)
    return [json.loads(line) for line in stdout.getvalue().splitlines()]


class TestWorkerDispatch(unittest.TestCase):
    def test_ping(self):
        response = handle_request(_rpc("ping"))
        self.assertEqual(response["jsonrpc"], "2.0")
        self.assertEqual(response["id"], 1)
        self.assertTrue(response["result"]["pong"])

    def test_version(self):
        response = handle_request(_rpc("version"))
        self.assertEqual(response["result"]["version"], __version__)
        self.assertIn("scan", response["result"]["methods"])

    def test_unknown_method(self):
        response = handle_request(_rpc("explode"))
        self.assertEqual(response["error"]["code"], -32601)

    def test_invalid_request(self):
        response = handle_request({"method": "ping"})
        self.assertEqual(response["error"]["code"], -32600)

    def test_notification_gets_no_response(self):
        self.assertIsNone(handle_request({"jsonrpc": "2.0", "method": "ping"}))

    def test_scan_param_validation(self):
        for params in (
            {},                                        # root missing
            {"root": "/nonexistent/vision-cleanse"},   # root not a dir
            {"root": 42},                              # root not a string
            {"root": ".", "near_mode": "xor"},         # bad choice
            {"root": ".", "phash_threshold": True},    # bool is not an int
            {"root": ".", "phash_threshold": 999},     # out of range
            {"root": ".", "apply": "yes"},             # apply must be bool
            {"root": ".", "splits": "train"},          # splits must be a list
            {"root": ".", "bogus_param": 1},           # unknown param
        ):
            with self.subTest(params=params):
                response = handle_request(_rpc("scan", params))
                self.assertEqual(response["error"]["code"], -32602)


class TestWorkerScan(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        root = self.tmp / "dataset"
        for split in ("train", "test"):
            (root / split / "cat").mkdir(parents=True)
        gradient(root / "train" / "cat" / "a.png")
        gradient(root / "test" / "cat" / "a_copy.png")  # exact duplicate
        noise(root / "train" / "cat" / "b.png", seed=7)
        self.root = root

    def test_scan_dry_run_with_progress(self):
        notifications = []
        response = handle_request(
            _rpc("scan", {"root": str(self.root)}, request_id=9),
            notify=lambda method, params: notifications.append((method, params)),
        )
        report = response["result"]
        self.assertTrue(report["dry_run"])
        self.assertEqual(report["images_found"], 3)
        self.assertEqual(report["duplicate_groups"], 1)
        self.assertEqual(report["to_quarantine"], 1)
        # Dry-run moves nothing.
        self.assertTrue((self.root / "train" / "cat" / "a.png").exists())
        stages = [p["stage"] for m, p in notifications if m == "progress"]
        self.assertEqual(stages, ["started", "finished"])
        self.assertTrue(all(p["id"] == 9 for _, p in notifications))


class TestWorkerServe(unittest.TestCase):
    def test_ndjson_stream_and_broken_json(self):
        messages = _serve_lines([
            json.dumps(_rpc("ping", request_id=1)),
            "{this is not json",
            json.dumps(_rpc("nope", request_id=2)),
            "",  # blank lines are ignored
            json.dumps(_rpc("version", request_id=3)),
        ])
        self.assertEqual(len(messages), 4)
        self.assertTrue(messages[0]["result"]["pong"])
        self.assertEqual(messages[1]["error"]["code"], -32700)
        self.assertIsNone(messages[1]["id"])
        self.assertEqual(messages[2]["error"]["code"], -32601)
        self.assertEqual(messages[3]["result"]["version"], __version__)

    def test_batch(self):
        messages = _serve_lines([
            json.dumps([_rpc("ping", request_id=1),
                        _rpc("version", request_id=2)]),
        ])
        self.assertEqual(len(messages), 1)
        self.assertEqual([m["id"] for m in messages[0]], [1, 2])

    def test_cancel_and_shutdown_without_scan(self):
        state = WorkerState()
        response = handle_request(_rpc("cancel"), state=state)
        self.assertFalse(response["result"]["cancelled"])
        response = handle_request(_rpc("shutdown"), state=state)
        self.assertTrue(response["result"]["shutdown"])
        self.assertTrue(state.shutdown_requested)

    def test_ping_reports_busy_state(self):
        state = WorkerState()
        self.assertFalse(
            handle_request(_rpc("ping"), state=state)["result"]["busy"])
        self.assertTrue(state.begin_scan(7))
        result = handle_request(_rpc("ping"), state=state)["result"]
        self.assertTrue(result["busy"])
        self.assertEqual(result["current_scan_id"], 7)
        # Second scan slot claim fails while busy.
        self.assertFalse(state.begin_scan(8))
        state.end_scan(7)
        self.assertFalse(state.busy)

    def test_scan_cancelled_error_code(self):
        state = WorkerState()
        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch("vision_cleanse.worker.clean",
                            side_effect=ScanCancelled("x")):
                response = handle_request(
                    _rpc("scan", {"root": tmp}, request_id=5), state=state)
        self.assertEqual(response["error"]["code"], -32001)
        self.assertTrue(response["error"]["data"]["cancelled"])
        self.assertFalse(state.busy)  # slot released after cancel

    def test_scan_busy_rejected(self):
        state = WorkerState()
        self.assertTrue(state.begin_scan(1))
        with tempfile.TemporaryDirectory() as tmp:
            response = handle_request(
                _rpc("scan", {"root": tmp}, request_id=2), state=state)
        self.assertEqual(response["error"]["code"], -32002)
        state.end_scan(1)

    def test_serve_shutdown_stops_and_ping_during_scan(self):
        # Slow fake clean(): ping + cancel must be answered while the
        # scan thread is still running, then shutdown ends serve().
        started = threading.Event()

        def slow_clean(cancel_check=None, **kwargs):
            started.set()
            for _ in range(500):
                if cancel_check and cancel_check():
                    raise ScanCancelled("cancelled in test")
                time.sleep(0.01)
            return {"images_found": 0, "to_quarantine": 0}

        class Pipe(io.StringIO):
            pass

        stdin = Pipe()
        stdout = io.StringIO()
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch("vision_cleanse.worker.clean", slow_clean):
            lines = [
                json.dumps(_rpc("scan", {"root": tmp}, request_id=10)),
                json.dumps(_rpc("ping", request_id=11)),
                json.dumps(_rpc("cancel", request_id=12)),
                json.dumps(_rpc("shutdown", request_id=13)),
            ]
            stdin.write("\n".join(lines) + "\n")
            stdin.seek(0)
            # serve reads via a reader thread; StringIO iteration is
            # fine here because all lines are already buffered.
            code = serve(stdin, stdout)
        self.assertEqual(code, 0)
        messages = [json.loads(line)
                    for line in stdout.getvalue().splitlines()]
        by_id = {m["id"]: m for m in messages if "id" in m}
        self.assertTrue(by_id[11]["result"]["pong"])       # heartbeat
        self.assertTrue(by_id[12]["result"]["cancelled"])  # cancel hit
        self.assertEqual(by_id[10]["error"]["code"], -32001)
        self.assertTrue(by_id[13]["result"]["shutdown"])

    def test_entry_point_declared(self):
        pyproject = (Path(__file__).parent.parent / "pyproject.toml").read_text(
            encoding="utf-8")
        self.assertIn(
            'vision-cleanse-worker = "vision_cleanse.worker:main"', pyproject)


if __name__ == "__main__":
    unittest.main()
