"""Runs against a fake server (criteria 11 and 12): command order, outcomes, results, resume."""
import csv
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import campaign  # noqa: E402
import lanes  # noqa: E402
import runner  # noqa: E402

LANES = lanes.load_lanes(os.path.join(HERE, "fixtures", "AutoDrive_config.xml"))
MARKERS = {1: "TT R5 dense start", 2: "TT R5 dense end", 5: "TT R10 dense start", 6: "TT R10 dense end",
           9: "TT R20 dense start", 10: "TT R20 dense end"}


class FakeGame:
    """The server's files as the mod would write them, one game step per poll.

    behaviour per vehicle id: "reach" (default), "short", "stuck", "place_error", "no_start".
    """

    def __init__(self, vehicles, behaviour=None, drive_polls=3):
        self.v = {v["id"]: dict(v) for v in vehicles}
        self.behaviour = behaviour or {}
        self.drive_polls = drive_polls
        self.log = []  # (cmd, vehicle id)
        self.ops = {}
        self.rec = {}  # vehicle id -> {label, state}
        self.recordings = []
        self.files = {}
        self.driving = {}  # vehicle id -> polls left (None = until stopped)
        self.stamp = 0
        self.pending = []  # commands applied at the next poll
        self.lane_now = {}
        self.max_parallel_driving = 0
        self.pair_n = 0
        self._ids = 0

    # Server interface ---------------------------------------------------

    def new_id(self):
        self._ids += 1
        return "fake-%d" % self._ids

    def command(self, **a):
        a.setdefault("id", self.new_id())
        self.log.append((a["cmd"], a.get("uniqueId")))
        self.pending.append(a)
        return a["id"]

    def vehicles_rows(self):
        return list(self.v.values())

    def vehicles(self):  # called first by Runner.refresh: one game step
        self.step()
        self.stamp += 1
        return self.stamp, self.vehicles_rows()

    def ops_(self):
        return dict(self.ops)

    def recorder(self):
        status = {"vehicles": [{"id": vid, "netId": self.v[vid]["netId"], **e} for vid, e in self.rec.items()]}
        return status, list(self.recordings)

    def download(self, name, ext):
        return self.files.get(name + ext)

    # Game ---------------------------------------------------------------

    def step(self):
        for vid, left in list(self.driving.items()):
            if left is None:
                continue
            if left <= 1:
                self.finish(vid, "adStopped", reached=self.behaviour.get(vid) != "short")
            else:
                self.driving[vid] = left - 1
        self.max_parallel_driving = max(self.max_parallel_driving, len(self.driving))
        cmds, self.pending = self.pending, []
        for a in cmds:
            getattr(self, "do_" + a["cmd"].replace(".", "_"))(a)

    def do_vehicle_place(self, a):
        vid = a["uniqueId"]
        if self.behaviour.get(vid) == "place_error":
            self.ops[a["id"]] = {"id": a["id"], "state": "error", "error": "teleportVehicle missing"}
            return
        self.v[vid]["x"], self.v[vid]["z"] = float(a["x"]), float(a["z"])
        self.ops[a["id"]] = {"id": a["id"], "state": "settled", "settleMs": 1200,
                             "pose": {"errM": 0.04, "yawErrDeg": 0.3, "implYawErrDeg": [1.5, 4.0]}}

    def do_recorder_start(self, a):
        vid = a["uniqueId"]
        if vid not in self.rec:
            self.rec[vid] = {"label": a["value"], "state": "armed"}

    def do_recorder_stop(self, a):
        self.rec.pop(a["uniqueId"], None)

    def do_autodrive_configure(self, a):
        v = self.v[a["uniqueId"]]
        v["adMode"] = int(a["mode"])
        v["adDestination"] = MARKERS[int(a["marker1"])]

    def do_autodrive_startStop(self, a):
        vid = a["uniqueId"]
        if a["mode"] == "start":
            if self.behaviour.get(vid) == "no_start":
                return
            self.driving[vid] = None if self.behaviour.get(vid) == "stuck" else self.drive_polls
            self.rec[vid]["state"] = "recording"
            self.v[vid]["adActive"] = True
        elif vid in self.driving:
            self.finish(vid, "adStopped", reached=False)

    def finish(self, vid, reason, reached):
        del self.driving[vid]
        self.v[vid]["adActive"] = False
        e = self.rec.get(vid)
        if e is None or e["state"] != "recording":
            return
        e["state"] = "armed"
        lane = next(l for l in LANES.values() if l.end_marker == self.v[vid]["adDestination"])
        ex, ez = (lane.end_x + 1, lane.end_z) if reached else (lane.end_x + 20, lane.end_z)
        self.pair_n += 1
        name = "2026-12-02_1800%02d_%s" % (self.pair_n, e["label"])
        header = {"label": e["label"], "endReason": reason, "durationMs": 42000, "errors": ["x: y"],
                  "vehicle": {"configFileName": "data/vehicles/x.xml"},
                  "routes": [{"waypoints": [{"id": lane.next_wp, "x": lane.x, "z": lane.z},
                                            {"id": lane.end_wp, "x": lane.end_x, "z": lane.end_z}]}]}
        rows = ["t_ms,x,z,ad_active", "0,%.1f,%.1f,1" % (lane.x, lane.z), "1,%.1f,%.1f,1" % (ex, ez),
                "2,%.1f,%.1f,0" % (ex, ez + 50)]
        self.files[name + ".json"] = json.dumps(header).encode()
        self.files[name + ".csv"] = ("\n".join(rows) + "\n").encode()
        self.recordings.insert(0, {"name": name, "label": e["label"], "endReason": reason})


def fleet(*ids):
    return [{"id": i, "netId": "n" + i, "name": "V" + i, "rootId": i, "adMode": 1, "x": 0, "z": 0, "rot": 0}
            for i in ids]


class FakeServer:
    """Adapts FakeGame to the Server interface (ops() name clash)."""

    def __init__(self, game):
        self.g = game

    def __getattr__(self, name):
        return getattr(self.g, name)

    def ops(self):
        return self.g.ops_()


def make(tmp, ids, lane_names, behaviour=None, parallel=4, run_timeout=60, drive_polls=3):
    game = FakeGame(fleet(*ids), behaviour, drive_polls)
    cfg = dict(campaign.DEFAULTS, name="t", parallel=parallel, runTimeoutS=run_timeout,
               vehicles=[{"label": "v" + i, "id": i} for i in ids])
    vs = campaign.resolve_vehicles(cfg["vehicles"], game.vehicles_rows())
    ls = campaign.select_lanes(LANES, lane_names)
    end_index = {l.name: k for k, n in MARKERS.items() for l in ls if n == l.end_marker}
    clock = {"t": 0.0}

    def sleep(s):
        clock["t"] += s

    r = runner.Runner(cfg, FakeServer(game), tmp, vs, end_index, clock=lambda: clock["t"], sleep=sleep,
                      log=lambda *_: None)
    return game, r, campaign.plan_runs(vs, ls)


class RunnerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()

    def test_one_run_command_order_and_reached(self):
        game, r, runs = make(self.tmp, ["1"], ["R5 dense"])
        rows = r.run(runs)
        self.assertEqual([c for c, _ in game.log], ["vehicle.place", "recorder.start", "autodrive.configure",
                                                     "autodrive.startStop", "recorder.stop", "vehicle.place"])
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row["outcome"], "reached")
        self.assertTrue(row["routeMatchesLane"])
        self.assertEqual(row["label"], "v1-R5_dense")
        self.assertAlmostEqual(row["endDistM"], 1.0)
        self.assertEqual(row["implYawErrMaxDeg"], 4.0)
        self.assertEqual(row["settleS"], 1.2)
        self.assertEqual(row["durationS"], 42.0)
        self.assertEqual(row["recorderErrors"], 1)
        self.assertEqual(row["xml"], "data/vehicles/x.xml")
        rec = os.path.join(self.tmp, "recordings", row["recording"])
        self.assertTrue(os.path.exists(rec + ".csv") and os.path.exists(rec + ".json"))
        # The first place goes to the lane start, the last to parking slot 0.
        places = [a for a in game.ops]
        self.assertEqual(len(places), 2)

    def test_outcomes(self):
        cases = {"short": "stopped_short", "stuck": "timeout", "place_error": "place_failed",
                 "no_start": "start_failed"}
        for behaviour, outcome in cases.items():
            tmp = tempfile.mkdtemp()
            game, r, runs = make(tmp, ["1"], ["R5 dense"], behaviour={"1": behaviour}, run_timeout=20)
            rows = r.run(runs)
            self.assertEqual(rows[0]["outcome"], outcome, behaviour)
            self.assertEqual(game.rec, {}, behaviour + ": recorder disarmed at the end")
            self.assertFalse(game.driving, behaviour + ": AutoDrive stopped")
            self.assertEqual(game.log[-1][0], "vehicle.place", behaviour + ": parked last")

    def test_timeout_keeps_the_recording(self):
        game, r, runs = make(self.tmp, ["1"], ["R5 dense"], behaviour={"1": "stuck"}, run_timeout=20)
        row = r.run(runs)[0]
        self.assertEqual(row["outcome"], "timeout")
        self.assertTrue(row["recording"])
        self.assertIn(("autodrive.startStop", "1"), game.log[4:])

    def test_parallel_runs_and_results_files(self):
        game, r, runs = make(self.tmp, ["1", "2", "3"], ["R5 dense", "R10 dense", "R20 dense"],
                             parallel=2, drive_polls=4)
        rows = r.run(runs)
        self.assertEqual(len(rows), 9)
        self.assertEqual({row["outcome"] for row in rows}, {"reached"})
        self.assertLessEqual(game.max_parallel_driving, 2)
        self.assertEqual(game.max_parallel_driving, 2)
        with open(os.path.join(self.tmp, "results.csv")) as f:
            got = list(csv.DictReader(f))
        self.assertEqual(len(got), 9)
        self.assertEqual(list(got[0].keys()), runner.FIELDS)
        self.assertEqual(len(os.listdir(os.path.join(self.tmp, "recordings"))), 18)

    def test_resume_skips_finished_runs(self):
        game, r, runs = make(self.tmp, ["1"], ["R5 dense", "R10 dense"])
        r.results.append({"run": 1, "vehicle": "v1", "lane": "R5 dense", "outcome": "reached"})
        r.results.append({"run": 2, "vehicle": "v1", "lane": "R10 dense", "outcome": "aborted"})
        rows = r.run(runs)
        self.assertEqual([row["lane"] for row in rows], ["R10 dense"])

    def test_rows_are_written_as_runs_end(self):
        game, r, runs = make(self.tmp, ["1"], ["R5 dense", "R10 dense"], behaviour={"1": "place_error"})
        written = []
        orig = r.results.append
        r.results.append = lambda row: (written.append(row["lane"]), orig(row))
        r.run(runs)
        self.assertEqual(written, ["R5 dense", "R10 dense"])
        with open(os.path.join(self.tmp, "results.jsonl")) as f:
            self.assertEqual(len(f.readlines()), 2)

    def test_pause_freezes_timers_then_aborts(self):
        game, r, runs = make(self.tmp, ["1"], ["R5 dense"], behaviour={"1": "stuck"}, run_timeout=20)
        frozen = {"on": False}
        real = game.vehicles

        def vehicles():
            if frozen["on"]:
                return game.stamp, game.vehicles_rows()
            return real()
        game.vehicles = vehicles
        orig_step = game.do_autodrive_startStop

        def start_then_freeze(a):
            orig_step(a)
            if a["mode"] == "start":
                frozen["on"] = True
        game.do_autodrive_startStop = start_then_freeze
        with self.assertRaises(runner.Aborted):
            r.run(runs)
        self.assertLess(r.t, 20 + 31, "game time stops while paused")
        with open(os.path.join(self.tmp, "results.jsonl")) as f:
            self.assertEqual(json.loads(f.readline())["outcome"], "aborted")

    def test_foreign_armed_vehicles_reduce_parallel(self):
        game, r, runs = make(self.tmp, ["1", "2"], ["R5 dense", "R10 dense"], parallel=4)
        game.v["9"] = fleet("9")[0]
        for vid in ("9", "8", "7"):
            game.rec[vid] = {"label": "x", "state": "armed"}
            game.v.setdefault(vid, fleet(vid)[0])
        rows = r.run(runs)
        self.assertEqual(len(rows), 4)
        self.assertEqual(game.max_parallel_driving, 1)
        game.rec["6"] = {"label": "x", "state": "armed"}
        game.v["6"] = fleet("6")[0]
        tmp = tempfile.mkdtemp()
        r2 = runner.Runner(r.cfg, r.server, tmp, r.vehicles, r.end_index, clock=r.clock, sleep=r.sleep,
                           log=lambda *_: None)
        with self.assertRaises(runner.Aborted):
            r2.run(runs)


class ClassifyTest(unittest.TestCase):
    def route(self, ids, lane):
        pos = {lane.start_wp: (lane.x, lane.z)}
        return {"routes": [{"waypoints": [dict(id=i, x=pos.get(i, (lane.x, lane.z + 23.1))[0],
                                              z=pos.get(i, (lane.x, lane.z + 23.1))[1]) for i in ids]}]}

    def test_route_match(self):
        lane = LANES["R5 dense"]
        csv_text = "x,z,ad_active\n%f,%f,1\n" % (lane.end_x, lane.end_z)

        def match(ids, header=None):
            return runner.classify(header or self.route(ids, lane), csv_text, lane, False, False)["routeMatchesLane"]
        # Recording 2026-12-02_180030_Vario1050solo-R5_dense: AD drove 3..28,
        # skipping the two waypoints next to the vehicle.
        self.assertTrue(match(list(range(3, 29))))
        self.assertTrue(match(list(range(1, 29))))
        self.assertFalse(match([3, 4, 1927, 28]), "a waypoint off the lane")
        self.assertFalse(match(list(range(3, 20))), "does not end at the lane end")
        self.assertFalse(match([3, 5, 4, 28]), "out of order")
        far = self.route(list(range(20, 29)), lane)
        far["routes"][0]["waypoints"][0]["z"] = lane.z + 120
        self.assertFalse(match(None, far), "starts far from the lane start")
        self.assertIsNone(runner.classify({}, csv_text, lane, False, False)["routeMatchesLane"])
        self.assertEqual(runner.classify(self.route(list(range(3, 29)), lane), csv_text, lane, False,
                                         False)["outcome"], "reached")

    def test_ad_error_wins(self):
        lane = LANES["R5 dense"]
        res = runner.classify({}, "x,z,ad_active\n0,0,1\n", lane, True, True)
        self.assertEqual(res["outcome"], "ad_error")
        self.assertEqual(runner.classify({}, "", lane, False, False)["outcome"], "stopped_short")


if __name__ == "__main__":
    unittest.main()
