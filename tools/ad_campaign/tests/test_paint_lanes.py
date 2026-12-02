"""paint_lanes.py: one terrain.paintPath per lane, --dry-run sends nothing, waits for each job."""
import contextlib
import io
import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import lanes  # noqa: E402
import paint_lanes  # noqa: E402

FIXTURE = os.path.join(HERE, "fixtures", "AutoDrive_config.xml")


class Stub(BaseHTTPRequestHandler):
    """Fakes the mod: a posted terrain.paintPath runs for two polls, then ends done (or error)."""
    posts = []
    status = None
    polls_left = 0
    final = "done"

    def do_GET(self):
        if self.path != "/api/terrain/paint" or Stub.status is None:
            self.send_response(404)
            self.end_headers()
            return
        if Stub.status["state"] == "running":
            Stub.polls_left -= 1
            if Stub.polls_left <= 0:
                Stub.status["state"] = Stub.final
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(Stub.status).encode())

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Stub.posts.append(body)
        Stub.status = {"id": body["id"], "cmd": body["cmd"], "state": "running"}
        Stub.polls_left = 2
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"{}")

    def log_message(self, *a):
        pass


class CommandTest(unittest.TestCase):
    def test_lane_command_carries_the_whole_waypoint_path(self):
        lane = lanes.load_lanes(FIXTURE)["R5 dense"]
        c = paint_lanes.lane_command(lane, "concrete01", 0.6)
        self.assertEqual(c["cmd"], "terrain.paintPath")
        self.assertEqual(c["layer"], "concrete01")
        self.assertEqual(c["width"], "0.6")
        self.assertEqual(c["noFieldClear"], "1")
        pts = c["points"].split(";")
        self.assertEqual(len(pts), len(lane.path))
        self.assertEqual(pts[0], "1548.50,-1179.00")
        self.assertEqual(pts[-1], "%.2f,%.2f" % (lane.end_x, lane.end_z))


class CliTest(unittest.TestCase):
    def setUp(self):
        self.httpd = HTTPServer(("127.0.0.1", 0), Stub)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        self.url = "http://127.0.0.1:%d" % self.httpd.server_port
        Stub.posts, Stub.status, Stub.final = [], None, "done"

    def run_main(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = paint_lanes.main(["--ad-config", FIXTURE, "--poll", "0.01"] + list(args))
        return code, out.getvalue(), err.getvalue()

    def test_dry_run_prints_one_command_per_lane_and_sends_nothing(self):
        code, out, _ = self.run_main("--dry-run", "--server", "http://127.0.0.1:9")
        self.assertEqual(code, 0)
        self.assertEqual(Stub.posts, [])
        cmds = [json.loads(l) for l in out.splitlines() if l.startswith("{")]
        self.assertEqual(len(cmds), 14)
        self.assertTrue(all(c["cmd"] == "terrain.paintPath" and c["layer"] == "concrete01"
                            and c["width"] == "0.6" for c in cmds))
        self.assertIn("R5 dense", out)

    def test_lane_filter_layer_and_width(self):
        code, out, _ = self.run_main("--dry-run", "--lane", "R5 dense", "--lane", "Hairpin safe",
                                     "--layer", "asphalt", "--width", "1")
        cmds = [json.loads(l) for l in out.splitlines() if l.startswith("{")]
        self.assertEqual(code, 0)
        self.assertEqual(len(cmds), 2)
        self.assertEqual({c["layer"] for c in cmds}, {"asphalt"})
        self.assertEqual({c["width"] for c in cmds}, {"1.0"})

    def test_unknown_lane_exits_2(self):
        code, _, err = self.run_main("--dry-run", "--lane", "nope")
        self.assertEqual(code, 2)
        self.assertIn("nope", err)

    def test_sends_each_lane_and_waits_for_its_job(self):
        code, out, _ = self.run_main("--server", self.url, "--lane", "R5 dense", "--lane", "R5 safe")
        self.assertEqual(code, 0, out)
        self.assertEqual([p["cmd"] for p in Stub.posts], ["terrain.paintPath"] * 2)
        self.assertEqual(len({p["id"] for p in Stub.posts}), 2, "each lane has its own command id")
        self.assertEqual(Stub.status["state"], "done", "the second lane was sent after the first ended")
        self.assertIn("R5 safe: done", out)

    def test_failed_job_stops_and_exits_1(self):
        Stub.final = "error"
        code, out, _ = self.run_main("--server", self.url, "--lane", "R5 dense", "--lane", "R5 safe")
        self.assertEqual(code, 1)
        self.assertEqual(len(Stub.posts), 1, "no lane after a failed one")

    def test_unreachable_server_exits_2(self):
        code, _, _ = self.run_main("--server", "http://127.0.0.1:9", "--lane", "R5 dense")
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
