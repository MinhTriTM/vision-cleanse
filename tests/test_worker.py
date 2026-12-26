"""Tests for the JSON-RPC 2.0 stdio worker (GPUI backend)."""

import io
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from helpers import gradient, noise

from vision_cleanse import __version__
from vision_cleanse.worker import handle_request, serve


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

    def test_entry_point_declared(self):
        pyproject = (Path(__file__).parent.parent / "pyproject.toml").read_text(
            encoding="utf-8")
        self.assertIn(
            'vision-cleanse-worker = "vision_cleanse.worker:main"', pyproject)


if __name__ == "__main__":
    unittest.main()
