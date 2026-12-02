"""Campaign execution: HTTP client, one run as a state machine, outcome, results.

Each run is a generator that sends a command, then yields until the effect
shows up in the server's files (ops.json, recorder status, recordings,
vehicles.json). The loop refreshes one snapshot per second and advances every
active run, so up to 4 runs proceed in parallel without threads.
Spec: docs/specs/2026-12-02-ad-test-campaign-design.md, sections 6.4 and 6.5.
"""
import csv
import io
import itertools
import json
import math
import os
import time
import urllib.error
import urllib.request

import campaign

POLL_S = 1.0
RESEND_AFTER_S = 5
ARM_TIMEOUT_S = 10
DISARM_TIMEOUT_S = 10
CONFIGURE_TIMEOUT_S = 10
START_TIMEOUT_S = 15
PAIR_AFTER_STOP_S = 30
PAUSE_AFTER_S = 30
ABORT_AFTER_PAUSE_S = 600
REACHED_M = 5.0

FIELDS = ["run", "vehicle", "vehicleName", "vehicleId", "xml", "lane", "label", "outcome", "recording",
          "routeMatchesLane", "placeErrM", "placeYawErrDeg", "implYawErrMaxDeg", "settleS", "durationS",
          "endDistM", "endReason", "adErrorSeen", "recorderErrors", "error", "startedAt", "endedAt"]


class Aborted(Exception):
    pass


# ── HTTP client ────────────────────────────────────────────────────────

class Server:
    """The FarmMonitor dashboard server: /api/command plus read-only routes."""

    def __init__(self, base, timeout=10):
        self.base = base.rstrip("/")
        self.timeout = timeout
        self._ids = itertools.count(1)

    def _get(self, path):
        try:
            with urllib.request.urlopen(self.base + path, timeout=self.timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            raise

    def _json(self, path):
        raw = self._get(path)
        return None if raw is None else json.loads(raw)

    def new_id(self):
        return "camp-%d-%d" % (int(time.time() * 1000), next(self._ids))

    def command(self, **attrs):
        attrs = {k: str(v) for k, v in attrs.items() if v is not None and v != ""}
        attrs.setdefault("id", self.new_id())
        req = urllib.request.Request(self.base + "/api/command", data=json.dumps(attrs).encode(),
                                     headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=self.timeout) as r:
            r.read()
        return attrs["id"]

    def vehicles(self):
        """(timestamp, [vehicle rows]) from vehicles.json."""
        data = self._json("/api/vehicles") or {}
        return data.get("timestamp"), data.get("vehicles") or []

    def markers(self):
        data = self._json("/api/data") or {}
        return (data.get("autoDriveMarkers") or {}).get("markers") or []

    def ops(self):
        data = self._json("/api/campaign/ops") or {}
        return {o.get("id"): o for o in data.get("ops") or []}

    def recorder(self):
        """(recorder status, [recording summaries])."""
        data = self._json("/api/recordings") or {}
        return data.get("status") or {}, data.get("recordings") or []

    def download(self, name, ext):
        return self._get("/api/recordings/%s%s" % (name, ext))


# ── Outcome ────────────────────────────────────────────────────────────

ROUTE_START_MAX_M = 30.0


def route_matches_lane(header, lane):
    """True when AD's first route runs along the lane to its end: every waypoint
    on the lane path, in order, the last one the lane end, the first one within
    ROUTE_START_MAX_M of the lane start. AD drops the waypoints next to the
    vehicle (recording 2026-12-02_180030_Vario1050solo-R5_dense starts at
    waypoint 3 of 1..28). None without a route or a lane path."""
    routes = header.get("routes") or []
    wps = routes[0].get("waypoints") if routes else None
    if not wps or not lane.path:
        return None
    rank = {wid: i for i, wid in enumerate(lane.path)}
    ranks = [rank.get(w.get("id")) for w in wps]
    if None in ranks or ranks != sorted(ranks) or wps[-1].get("id") != lane.end_wp:
        return False
    first = wps[0]
    if first.get("x") is None or first.get("z") is None:
        return False
    return math.hypot(first["x"] - lane.x, first["z"] - lane.z) <= ROUTE_START_MAX_M


def classify(header, csv_text, lane, timed_out, ad_error_seen):
    """Outcome fields of one recording (spec 6.5)."""
    last = None
    for r in csv.DictReader(io.StringIO(csv_text or "")):
        if r.get("ad_active") == "1" and r.get("x") and r.get("z"):
            last = r
    end_dist = None
    if last is not None:
        end_dist = math.hypot(float(last["x"]) - lane.end_x, float(last["z"]) - lane.end_z)
    route_ok = route_matches_lane(header, lane)
    if ad_error_seen:
        outcome = "ad_error"
    elif timed_out:
        outcome = "timeout"
    elif end_dist is not None and end_dist <= REACHED_M:
        outcome = "reached"
    else:
        outcome = "stopped_short"
    duration = header.get("durationMs")
    return {
        "outcome": outcome,
        "endDistM": None if end_dist is None else round(end_dist, 2),
        "routeMatchesLane": route_ok,
        "durationS": None if duration is None else round(duration / 1000.0, 1),
        "endReason": header.get("endReason"),
        "recorderErrors": len(header.get("errors") or []),
        "xml": (header.get("vehicle") or {}).get("configFileName"),
    }


# ── Results ────────────────────────────────────────────────────────────

class Results:
    def __init__(self, folder):
        self.jsonl = os.path.join(folder, "results.jsonl")
        self.csv = os.path.join(folder, "results.csv")

    def done_keys(self):
        keys = set()
        if os.path.exists(self.jsonl):
            with open(self.jsonl, encoding="utf-8") as f:
                for line in f:
                    if line.strip():
                        row = json.loads(line)
                        if row.get("outcome") != "aborted":
                            keys.add((row["vehicle"], row["lane"]))
        return keys

    def append(self, row):
        with open(self.jsonl, "a", encoding="utf-8") as f:
            f.write(json.dumps(row) + "\n")
        new = not os.path.exists(self.csv)
        with open(self.csv, "a", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
            if new:
                w.writeheader()
            w.writerow({k: ("" if row.get(k) is None else row.get(k)) for k in FIELDS})


# ── Runner ─────────────────────────────────────────────────────────────

class Runner:
    def __init__(self, cfg, server, folder, vehicles, end_index, clock=time.monotonic, sleep=time.sleep,
                 log=print):
        self.cfg, self.server, self.folder = cfg, server, folder
        self.vehicles, self.end_index = vehicles, end_index
        self.clock, self.sleep, self.log = clock, sleep, log
        self.slot = {v.label: i for i, v in enumerate(vehicles)}
        self.results = Results(folder)
        self.t = 0.0  # seconds of game time seen running (paused time excluded)
        self._wall = None
        self._stamp = object()
        self._stamp_wall = None
        self.paused_s = 0.0
        self.ops, self.status, self.recordings, self.rows = {}, {}, [], {}

    # Snapshot ------------------------------------------------------------

    def refresh(self):
        now = self.clock()
        dt = 0.0 if self._wall is None else now - self._wall
        self._wall = now
        try:
            stamp, rows = self.server.vehicles()
            self.ops = self.server.ops()
            self.status, self.recordings = self.server.recorder()
            self.rows = {r.get("id"): r for r in rows}
        except (urllib.error.URLError, OSError, ValueError) as e:
            stamp = self._stamp
            if self.paused_s == 0:
                self.log("server unreachable: %s" % e)
        if stamp != self._stamp:
            self._stamp, self._stamp_wall = stamp, now
        if self._stamp_wall is not None and now - self._stamp_wall < PAUSE_AFTER_S:
            if self.paused_s > 0:
                self.log("game running again after %.0f s" % self.paused_s)
            self.paused_s = 0.0
            self.t += dt
        else:
            if self.paused_s == 0:
                self.log("no game update for %d s: game paused or minimised, timers paused" % PAUSE_AFTER_S)
            self.paused_s += dt
            if self.paused_s > ABORT_AFTER_PAUSE_S:
                raise Aborted("no game update for %d min" % (ABORT_AFTER_PAUSE_S // 60))

    def rec_entry(self, v):
        for e in self.status.get("vehicles") or []:
            if e.get("id") == v.id or (v.netId and e.get("netId") == v.netId):
                return e
        return None

    def find_pair(self, label, known):
        for r in self.recordings:
            if r.get("label") == label and r.get("name") not in known:
                return r
        return None

    def wait(self, cond, timeout_s, resend=None):
        """Yields until cond() is truthy (returned) or timeout_s of game time pass (None)."""
        deadline = self.t + timeout_s
        resend_at = self.t + RESEND_AFTER_S if resend else None
        while True:
            yield
            r = cond()
            if r:
                return r
            if self.t >= deadline:
                return None
            if resend_at is not None and self.t >= resend_at:
                resend()
                resend_at = None

    def send(self, cmd, v=None, **attrs):
        if v is not None:
            attrs.update(uniqueId=v.id, netId=v.netId)
        cid = self.server.command(cmd=cmd, **attrs)
        self.log("  -> %s %s" % (cmd, " ".join("%s=%s" % kv for kv in sorted(attrs.items()))))
        return cid

    # Steps ---------------------------------------------------------------

    def place(self, v, x, z, heading, refill):
        cid = self.server.new_id()
        attrs = {"x": "%.3f" % x, "z": "%.3f" % z, "heading": "%.2f" % heading, "refill": "1" if refill else ""}

        def send():
            self.send("vehicle.place", v, id=cid, **attrs)

        def final():
            op = self.ops.get(cid)
            return op if op and op.get("state") in ("settled", "error") else None

        send()
        op = yield from self.wait(final, self.cfg["settleTimeoutS"],
                                  resend=lambda: cid not in self.ops and send())
        return op or self.ops.get(cid) or {"state": "error", "error": "no ops.json entry"}

    def disarm(self, v):
        if self.rec_entry(v) is None:
            return True

        def stop():
            self.send("recorder.stop", v)

        stop()
        return (yield from self.wait(lambda: self.rec_entry(v) is None, DISARM_TIMEOUT_S, resend=stop))

    def arm(self, v, label):
        e = self.rec_entry(v)
        if e is not None and (e.get("label") != label or e.get("state") != "armed"):
            if not (yield from self.disarm(v)):
                return False
            e = None
        if e is not None:
            return True

        def start():
            self.send("recorder.start", v, mode="auto", value=label)

        start()
        return (yield from self.wait(lambda: (self.rec_entry(v) or {}).get("label") == label, ARM_TIMEOUT_S,
                                     resend=lambda: self.rec_entry(v) is None and start()))

    def run_one(self, run):
        v, lane = run.vehicle, run.lane
        row = {"run": run.index, "vehicle": v.label, "vehicleName": v.name, "vehicleId": v.id,
               "lane": lane.name, "label": run.label, "startedAt": _now()}
        self.log("run %d %s on %s: place" % (run.index, v.label, lane.name))

        # 1. Place.
        x, z = lane.place_point(self.cfg["leadInM"])
        op = yield from self.place(v, x, z, lane.heading_deg, self.cfg["refill"])
        pose = op.get("pose") or {}
        impl = pose.get("implYawErrDeg") or []
        row.update(placeErrM=pose.get("errM"), placeYawErrDeg=pose.get("yawErrDeg"),
                   implYawErrMaxDeg=max(impl) if impl else None,
                   settleS=None if op.get("settleMs") is None else round(op["settleMs"] / 1000.0, 2))
        if op.get("state") != "settled":
            return self._end(row, "place_failed", "place: %s" % op.get("error"))
        known = {r.get("name") for r in self.recordings}

        # 2. Arm.
        if not (yield from self.arm(v, run.label)):
            return self._end(row, "start_failed", "recorder.start: %s" % (self.status.get("lastError") or "not armed"))

        # 3. Configure DriveTo the end marker.
        def configure():
            self.send("autodrive.configure", v, mode="1", marker1=str(self.end_index[lane.name]))

        def configured():
            r = self.rows.get(v.id) or {}
            return r.get("adDestination") == lane.end_marker and str(r.get("adMode")) == "1"

        configure()
        if not (yield from self.wait(configured, CONFIGURE_TIMEOUT_S, resend=configure)):
            yield from self.disarm(v)
            return self._end(row, "start_failed", "autodrive.configure not seen in vehicles.json")

        # 4. Start.
        self.send("autodrive.startStop", v, mode="start")
        if not (yield from self.wait(lambda: (self.rec_entry(v) or {}).get("state") == "recording",
                                     START_TIMEOUT_S)):
            self.send("autodrive.startStop", v, mode="stop")
            yield from self.disarm(v)
            return self._end(row, "start_failed", "AutoDrive did not start (recorder not recording)")

        # 5. Drive.
        seen = {"adError": False}

        def drove():
            if (self.rows.get(v.id) or {}).get("adError"):
                seen["adError"] = True
            return self.find_pair(run.label, known)

        pair = yield from self.wait(drove, self.cfg["runTimeoutS"])
        timed_out = pair is None
        if timed_out:
            self.log("run %d: timeout after %d s, stopping AutoDrive" % (run.index, self.cfg["runTimeoutS"]))
            self.send("autodrive.startStop", v, mode="stop")
            pair = yield from self.wait(lambda: self.find_pair(run.label, known), PAIR_AFTER_STOP_S)

        # 6. Collect.
        yield from self.disarm(v)
        row["adErrorSeen"] = seen["adError"]
        if pair is None:
            return self._end(row, "timeout" if timed_out else "stopped_short", "no recording written")
        row["recording"] = pair["name"]
        try:
            header, csv_text = self.download(pair["name"])
        except (urllib.error.URLError, OSError, ValueError) as e:
            return self._end(row, "timeout" if timed_out else "stopped_short", "download failed: %s" % e)
        res = classify(header, csv_text, lane, timed_out, seen["adError"])
        outcome = res.pop("outcome")
        row.update(res)
        return self._end(row, outcome, None)

    def download(self, name):
        rec_dir = os.path.join(self.folder, "recordings")
        os.makedirs(rec_dir, exist_ok=True)
        raw_json, raw_csv = self.server.download(name, ".json"), self.server.download(name, ".csv")
        if raw_json is None or raw_csv is None:
            raise OSError("%s is gone from the game folder" % name)
        for ext, raw in ((".json", raw_json), (".csv", raw_csv)):
            with open(os.path.join(rec_dir, name + ext), "wb") as f:
                f.write(raw)
        return json.loads(raw_json), raw_csv.decode("utf-8")

    def _end(self, row, outcome, error):
        row.update(outcome=outcome, error=error, endedAt=_now())
        self.log("run %d %s on %s: %s%s" % (row["run"], row["vehicle"], row["lane"], outcome,
                                             " (%s)" % error if error else ""))
        return row

    def park(self, v):
        x, z, h = campaign.parking_slot(self.cfg["parking"], self.slot[v.label])
        self.log("park %s at slot %d" % (v.label, self.slot[v.label]))
        op = yield from self.place(v, x, z, h, False)
        if op.get("state") != "settled":
            self.log("park %s failed: %s" % (v.label, op.get("error")))

    # Loops ---------------------------------------------------------------

    def foreign_armed(self):
        ours = {v.id for v in self.vehicles} | {v.netId for v in self.vehicles}
        return [e for e in self.status.get("vehicles") or []
                if e.get("id") not in ours and e.get("netId") not in ours]

    def run(self, runs):
        """Runs every run not already in results.jsonl; returns the rows written."""
        done = self.results.done_keys()
        pending = [r for r in runs if r.key not in done]
        if len(pending) < len(runs):
            self.log("resume: %d of %d runs already done" % (len(runs) - len(pending), len(runs)))
        self.refresh()
        parallel = min(self.cfg["parallel"], campaign.RECORDER_MAX_VEHICLES - len(self.foreign_armed()))
        if parallel < 1:
            raise Aborted("the recorder already arms %d other vehicles; disarm them first" % len(self.foreign_armed()))
        if parallel < self.cfg["parallel"]:
            self.log("parallel reduced to %d: %d other vehicles are armed" % (parallel, len(self.foreign_armed())))
        written = []
        tasks = {}  # generator -> (kind, run or None, vehicle)

        def start(r):
            g = self.run_one(r)
            tasks[g] = ("run", r, r.vehicle)
            next(g)

        try:
            while pending or tasks:
                self.refresh()
                for g, (kind, r, v) in list(tasks.items()):
                    try:
                        next(g)
                        continue
                    except StopIteration as stop:
                        del tasks[g]
                        result = stop.value
                    if kind != "run":
                        continue
                    self.results.append(result)
                    written.append(result)
                    nxt = next((p for p in pending if p.vehicle is v), None)
                    busy_lanes = {t[1].lane.name for t in tasks.values() if t[0] == "run"}
                    if nxt is not None and nxt.lane.name not in busy_lanes:
                        pending.remove(nxt)
                        start(nxt)
                    else:
                        pg = self.park(v)
                        tasks[pg] = ("park", None, v)
                        next(pg)
                busy_v = {t[2].label for t in tasks.values()}
                busy_l = {t[1].lane.name for t in tasks.values() if t[0] == "run"}
                free = parallel - sum(1 for t in tasks.values() if t[0] == "run")
                for r in campaign.pick_runs(pending, busy_v, busy_l, free):
                    pending.remove(r)
                    start(r)
                if pending or tasks:
                    self.sleep(POLL_S)
        except (Aborted, KeyboardInterrupt) as e:
            self.log("aborting: %s" % (e or "interrupted"))
            for g, (kind, r, v) in tasks.items():
                g.close()
                self.send("autodrive.startStop", v, mode="stop")
                self.send("recorder.stop", v)
                if kind == "run":
                    row = {"run": r.index, "vehicle": v.label, "vehicleName": v.name, "vehicleId": v.id,
                           "lane": r.lane.name, "label": r.label}
                    self._end(row, "aborted", str(e) or "interrupted")
                    self.results.append(row)
                    written.append(row)
            raise
        return written

    def drive(self, gens):
        """Advances the generators to completion, one snapshot per second."""
        active = []
        for g in gens:
            next(g)
            active.append(g)
        while active:
            self.refresh()
            for g in list(active):
                try:
                    next(g)
                except StopIteration:
                    active.remove(g)
            if active:
                self.sleep(POLL_S)

    def restore(self, v, pose):
        """Cleanup of one vehicle: stop AD, disarm, back to its pose before the campaign."""
        if (self.rows.get(v.id) or {}).get("adActive"):
            self.send("autodrive.startStop", v, mode="stop")
        yield from self.disarm(v)
        self.log("return %s to %.1f, %.1f" % (v.label, pose["x"], pose["z"]))
        op = yield from self.place(v, pose["x"], pose["z"], campaign.heading_from_rot(pose["rot"]), False)
        if op.get("state") != "settled":
            self.log("return %s failed: %s" % (v.label, op.get("error")))


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%S")
