#!/usr/bin/env python3
"""AutoDrive test campaign runner (stdlib only).

  run_campaign.py CAMPAIGN.json [--dry-run] [--step] [--server URL]
  run_campaign.py --resume FOLDER [--server URL]
  run_campaign.py --cleanup FOLDER [--server URL]

Drives every (vehicle, lane) pair of the campaign file with AutoDrive,
records each drive with the FarmMonitor recorder and downloads it into
<out>/<YYYY-MM-DD_HHMMSS>_<name>/. --dry-run prints the plan and sends no
command. --step runs the first pair only. --cleanup stops AutoDrive, disarms
the recorder and returns each vehicle to where it stood before the campaign.
Spec: docs/specs/2026-12-02-ad-test-campaign-design.md, section 6.
"""
import argparse
import json
import os
import sys
import time
import urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import campaign  # noqa: E402
import lanes as lanes_mod  # noqa: E402
import runner  # noqa: E402


def make_logger(folder):
    path = os.path.join(folder, "runner.log") if folder else None

    def log(msg):
        line = "%s %s" % (time.strftime("%H:%M:%S"), msg)
        print(line, flush=True)
        if path:
            with open(path, "a", encoding="utf-8") as f:
                f.write(line + "\n")
    return log


def write_json(folder, name, data):
    with open(os.path.join(folder, name), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)


def resolve(cfg, server):
    """(lanes, vehicles, end marker index per lane) from the AD config and the live server."""
    lanes = campaign.select_lanes(lanes_mod.load_lanes(cfg["adConfig"]), cfg["lanes"])
    _, rows = server.vehicles()
    if not rows:
        raise campaign.CampaignError("vehicles.json is empty: is the game running with FarmMonitor?")
    vehicles = campaign.resolve_vehicles(cfg["vehicles"], rows)
    end_index = campaign.end_marker_indices(lanes, server.markers())
    return lanes, vehicles, end_index


def print_plan(cfg, lanes, vehicles, end_index, runs, armed):
    print("Campaign %s: %d vehicles x %d lanes = %d runs, parallel %d, server %s"
          % (cfg["name"], len(vehicles), len(lanes), len(runs), cfg["parallel"], cfg["server"]))
    print("\nLanes (place point = start - leadInM %.1f m):" % cfg["leadInM"])
    for l in lanes:
        px, pz = l.place_point(cfg["leadInM"])
        print("  %-14s place %8.2f %9.2f heading %6.1f  end '%s' (marker %s, wp %d at %.1f, %.1f)"
              % (l.name, px, pz, l.heading_deg, l.end_marker, end_index.get(l.name, "?"), l.end_wp,
                 l.end_x, l.end_z))
    print("\nVehicles and parking slots:")
    for i, v in enumerate(vehicles):
        sx, sz, sh = campaign.parking_slot(cfg["parking"], i)
        print("  %-16s id %s netId %s  %s%s  now at %.1f, %.1f  park %.1f, %.1f heading %.0f"
              % (v.label, v.id, v.netId, v.name, " + " + ", ".join(v.implements) if v.implements else "",
                 v.x, v.z, sx, sz, sh))
    print("\nRuns (vehicle-major):")
    for r in runs:
        print("  %3d  %-16s %-14s label %s" % (r.index, r.vehicle.label, r.lane.name, r.label))
    if armed:
        print("\nOther vehicles armed in the recorder: %s (they count against its 4-vehicle cap)"
              % ", ".join("%s (%s)" % (e.get("id"), e.get("label")) for e in armed))
    print("\nOptions: refill %s, settleTimeoutS %s, runTimeoutS %s, out %s"
          % (cfg["refill"], cfg["settleTimeoutS"], cfg["runTimeoutS"], cfg["out"]))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("campaign", nargs="?", help="campaign file (JSON)")
    ap.add_argument("--dry-run", action="store_true", help="print the plan, send no command")
    ap.add_argument("--step", action="store_true", help="run the first (vehicle, lane) pair only")
    ap.add_argument("--resume", metavar="FOLDER", help="continue a campaign folder, skipping finished runs")
    ap.add_argument("--cleanup", metavar="FOLDER", help="stop AD, disarm, return the vehicles of a campaign folder")
    ap.add_argument("--server", help="dashboard server URL (default: campaign file, else http://localhost:8091)")
    args = ap.parse_args(argv)
    folder = args.resume or args.cleanup
    if bool(args.campaign) == bool(folder):
        ap.error("give a campaign file, or --resume / --cleanup with a campaign folder")

    try:
        if folder:
            folder = os.path.abspath(os.path.expanduser(folder))
            cfg = dict(json.load(open(os.path.join(folder, "campaign.json"), encoding="utf-8")))
            campaign.validate(cfg)
        else:
            cfg = campaign.load_campaign(args.campaign)
        if args.server:
            cfg["server"] = args.server
        if args.step:
            cfg["parallel"] = 1
        server = runner.Server(cfg["server"])
        lanes, vehicles, end_index = resolve(cfg, server)
    except (campaign.CampaignError, OSError, ValueError) as e:
        print("campaign error: %s" % e, file=sys.stderr)
        return 2
    except urllib.error.URLError as e:
        print("server %s unreachable: %s" % (cfg["server"], e), file=sys.stderr)
        return 2

    runs = campaign.plan_runs(vehicles, lanes)
    if args.step:
        runs = runs[:1]

    if args.dry_run:
        status, _ = server.recorder()
        ours = {v.id for v in vehicles}
        armed = [e for e in status.get("vehicles") or [] if e.get("id") not in ours]
        print_plan(cfg, lanes, vehicles, end_index, runs, armed)
        print("\nDry run: no command sent.")
        return 0

    if args.cleanup:
        log = make_logger(folder)
        poses = json.load(open(os.path.join(folder, "vehicles_start.json"), encoding="utf-8"))
        poses = {p["label"]: p for p in poses}
        r = runner.Runner(cfg, server, folder, vehicles, end_index, log=log)
        r.refresh()
        log("cleanup of %s" % folder)
        r.drive([r.restore(v, poses[v.label]) for v in vehicles if v.label in poses])
        log("cleanup done")
        return 0

    if not folder:
        folder = os.path.join(cfg["out"], "%s_%s" % (time.strftime("%Y-%m-%d_%H%M%S"), cfg["name"]))
        os.makedirs(folder)
        write_json(folder, "campaign.json", cfg)
        write_json(folder, "lanes.json", [l.to_dict() for l in lanes])
        write_json(folder, "vehicles_start.json", [v.to_dict() for v in vehicles])
    log = make_logger(folder)
    log("campaign %s: %d runs, folder %s" % (cfg["name"], len(runs), folder))
    r = runner.Runner(cfg, server, folder, vehicles, end_index, log=log)
    try:
        rows = r.run(runs)
    except (runner.Aborted, KeyboardInterrupt) as e:
        log("campaign aborted: %s. Resume: run_campaign.py --resume %s ; put the vehicles back: "
            "run_campaign.py --cleanup %s" % (e or "interrupted", folder, folder))
        return 1
    counts = {}
    for row in rows:
        counts[row["outcome"]] = counts.get(row["outcome"], 0) + 1
    log("campaign done: %s. Results: %s" % (counts, os.path.join(folder, "results.csv")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
