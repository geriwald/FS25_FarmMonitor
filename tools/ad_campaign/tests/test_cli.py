"""run_campaign.py against a local HTTP stub: --dry-run sends nothing, errors exit 2."""
import contextlib
import io
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import run_campaign  # noqa: E402

FIXTURE = os.path.join(HERE, "fixtures", "AutoDrive_config.xml")
VEHICLES = {"timestamp": "t", "vehicles": [
    {"id": "251008", "netId": "98", "name": "VNX 300", "rootId": "251008", "adMode": 1, "x": 1, "z": 2, "rot": 0},
    {"id": "248273", "netId": "97", "name": "Profi Liner", "rootId": "251008", "adMode": None},
]}
MARKERS = [{"id": 1, "name": "TT R5 dense start"}, {"id": 2, "name": "TT R5 dense end"}]


class Stub(BaseHTTPRequestHandler):
    posts = []

    def do_GET(self):
        body = {"/api/vehicles": VEHICLES, "/api/data": {"autoDriveMarkers": {"markers": MARKERS}},
                "/api/recordings": {"status": {"vehicles": [{"id": "1", "label": "x"}]}, "recordings": []}
                }.get(self.path)
        self.send_response(200 if body is not None else 404)
        self.end_headers()
        if body is not None:
            self.wfile.write(json.dumps(body).encode())

    def do_POST(self):
        Stub.posts.append(self.path)
        self.send_response(200)
        self.end_headers()

    def log_message(self, *a):
        pass


class CliTest(unittest.TestCase):
    def setUp(self):
        self.httpd = HTTPServer(("127.0.0.1", 0), Stub)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        self.url = "http://127.0.0.1:%d" % self.httpd.server_port
        Stub.posts = []

    def campaign_file(self, **extra):
        data = {"name": "smoke", "server": self.url, "adConfig": FIXTURE, "lanes": ["R5 dense"],
                "vehicles": [{"label": "VNX300", "id": "251008", "netId": "98"}], "out": tempfile.mkdtemp()}
        data.update(extra)
        f = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        json.dump(data, f)
        f.close()
        self.addCleanup(os.unlink, f.name)
        return f.name, data["out"]

    def test_dry_run_prints_the_plan_and_sends_nothing(self):
        path, out = self.campaign_file()
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = run_campaign.main([path, "--dry-run"])
        text = buf.getvalue()
        self.assertEqual(code, 0)
        self.assertEqual(Stub.posts, [])
        self.assertEqual(os.listdir(out), [], "dry run creates no campaign folder")
        self.assertIn("VNX300-R5_dense", text)
        self.assertIn("VNX 300 + Profi Liner", text)
        self.assertIn("marker 2", text)
        self.assertIn("1548.50", text)
        self.assertIn("Other vehicles armed", text)

    def test_unknown_vehicle_exits_2(self):
        path, _ = self.campaign_file(vehicles=[{"label": "x", "id": "1"}])
        with contextlib.redirect_stderr(io.StringIO()) as err:
            self.assertEqual(run_campaign.main([path, "--dry-run"]), 2)
        self.assertIn("'x'", err.getvalue())

    def test_missing_marker_exits_2(self):
        path, _ = self.campaign_file(lanes=["R10 dense"])
        with contextlib.redirect_stderr(io.StringIO()) as err:
            self.assertEqual(run_campaign.main([path, "--dry-run"]), 2)
        self.assertIn("TT R10 dense end", err.getvalue())

    def test_unreachable_server_exits_2(self):
        path, _ = self.campaign_file(server="http://127.0.0.1:9")
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(run_campaign.main([path, "--dry-run"]), 2)


if __name__ == "__main__":
    unittest.main()
