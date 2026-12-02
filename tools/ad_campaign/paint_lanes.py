#!/usr/bin/env python3
"""Paint the AutoDrive test lanes on the ground (stdlib only).

  paint_lanes.py [--ad-config XML] [--server URL] [--layer NAME] [--width M]
                 [--lane NAME ...] [--dry-run]

Reads every "TT <lane> start/end" lane of AutoDrive_config.xml (lanes.py) and
sends one terrain.paintPath per lane with the lane's whole waypoint path, then
waits for that paint job to end (GET /api/terrain/paint) before the next
lane. The field layers are left as they are (noFieldClear=1). --dry-run prints
the commands, one JSON object per line, and sends nothing. Exit code: 0 all
lanes painted, 1 a job failed or timed out, 2 bad arguments or no server.
Spec: docs/specs/2026-12-02-terrain-paint-debug-design.md, section "Paint path".
"""
import argparse
import json
import os
import sys
import time
import urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import lanes as lanes_mod  # noqa: E402
import runner  # noqa: E402

DEFAULT_CONFIG = os.path.expanduser("~/FS25/savegame3/AutoDrive_config.xml")
ENDED = ("done", "error", "dryRun")


def lane_command(lane, layer, width):
    return {
        "cmd": "terrain.paintPath",
        "layer": layer,
        "width": str(width),
        "noFieldClear": "1",
        "points": ";".join("%.2f,%.2f" % (x, z) for x, z in lane.path_xz),
    }


def paint_status(server):
    return server._json("/api/terrain/paint") or {}


def wait_job(server, job_id, timeout_s, poll_s):
    """The final status of job job_id, or None after timeout_s."""
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        st = paint_status(server)
        if st.get("id") == job_id and st.get("state") in ENDED:
            return st
        time.sleep(poll_s)
    return None


def wait_idle(server, timeout_s, poll_s):
    """True once no paint job runs."""
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if paint_status(server).get("state") != "running":
            return True
        time.sleep(poll_s)
    return False


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--ad-config", default=DEFAULT_CONFIG)
    ap.add_argument("--server", default="http://localhost:8091")
    ap.add_argument("--layer", default="concrete01")
    ap.add_argument("--width", type=float, default=0.6)
    ap.add_argument("--lane", action="append", help="lane name, repeatable (default: every lane)")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--timeout", type=float, default=900, help="seconds to wait for each job")
    ap.add_argument("--poll", type=float, default=2, help="seconds between status polls")
    args = ap.parse_args(argv)

    try:
        all_lanes = lanes_mod.load_lanes(args.ad_config)
    except (OSError, ValueError) as e:
        print("cannot read %s: %s" % (args.ad_config, e), file=sys.stderr)
        return 2
    names = args.lane or list(all_lanes)
    missing = [n for n in names if n not in all_lanes]
    if missing:
        print("unknown lane(s): %s; known: %s" % (", ".join(missing), ", ".join(all_lanes)), file=sys.stderr)
        return 2
    plan = []
    for n in names:
        if len(all_lanes[n].path_xz) < 2:
            print("skip %s: no waypoint path from start to end" % n, file=sys.stderr)
            continue
        plan.append((n, lane_command(all_lanes[n], args.layer, args.width)))

    if args.dry_run:
        for n, c in plan:
            print("# %s: %d points" % (n, len(all_lanes[n].path_xz)))
            print(json.dumps(c))
        return 0

    server = runner.Server(args.server)
    try:
        if not wait_idle(server, args.timeout, args.poll):
            print("a paint job is still running after %d s" % args.timeout, file=sys.stderr)
            return 1
    except (urllib.error.URLError, OSError) as e:
        print("server %s unreachable: %s" % (args.server, e), file=sys.stderr)
        return 2
    for n, c in plan:
        job_id = server.command(**c)
        print("%s: sent %s (%d points)" % (n, job_id, len(all_lanes[n].path_xz)), flush=True)
        st = wait_job(server, job_id, args.timeout, args.poll)
        if st is None:
            print("%s: no end after %d s (is the mod running the new build?)" % (n, args.timeout), flush=True)
            return 1
        print("%s: %s, %s/%s pieces%s" % (n, st.get("state"), st.get("tilesDone"), st.get("tilesTotal"),
                                         ", errors: %s" % st["errors"] if st.get("errors") else ""), flush=True)
        if st.get("state") != "done":
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
