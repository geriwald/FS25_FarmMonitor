"""Campaign file, vehicle resolution, run plan and scheduling.

Spec: docs/specs/2026-12-02-ad-test-campaign-design.md, sections 6.2 and 6.3.
Lot 1 drives owned vehicles only; store vehicles ("store") come with lot 2.
"""
import json
import math
import os
import re
from dataclasses import dataclass, field

RECORDER_MAX_VEHICLES = 4

DEFAULTS = {
    "server": "http://localhost:8091",
    "adConfig": "~/FS25/savegame3/AutoDrive_config.xml",
    "lanes": "*",
    "parallel": 4,
    "leadInM": 0,
    "refill": True,
    "settleTimeoutS": 20,
    "runTimeoutS": 300,
    "parking": {"origin": [1700, -1300], "headingDeg": 0, "spacingM": 15, "slots": 8},
    "out": "~/autodrive-archive/campaigns",
}


class CampaignError(Exception):
    pass


@dataclass
class Vehicle:
    label: str
    id: str
    netId: str
    name: str
    x: float = 0.0
    z: float = 0.0
    rot: float = 0.0
    implements: list = field(default_factory=list)

    def to_dict(self):
        return {"label": self.label, "id": self.id, "netId": self.netId, "name": self.name,
                "x": self.x, "z": self.z, "rot": self.rot, "implements": self.implements}


@dataclass
class Run:
    index: int
    vehicle: Vehicle
    lane: object
    label: str

    @property
    def key(self):
        return (self.vehicle.label, self.lane.name)


def sanitize_label(s):
    return re.sub(r"[^A-Za-z0-9_-]", "_", str(s))[:40]


def run_label(vehicle_label, lane_name):
    return sanitize_label("%s-%s" % (vehicle_label, lane_name))


def heading_from_rot(rot):
    """Heading in degrees (0 = +Z) from vehicles.json's rot (= -yaw + pi)."""
    return math.degrees(math.pi - rot) % 360.0


def load_campaign(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    cfg = dict(DEFAULTS)
    cfg.update(data)
    cfg["parking"] = dict(DEFAULTS["parking"], **data.get("parking", {}))
    cfg["out"] = os.path.expanduser(cfg["out"])
    cfg["adConfig"] = os.path.expanduser(cfg["adConfig"])
    validate(cfg)
    return cfg


def validate(cfg):
    errors = []
    if not cfg.get("name") or sanitize_label(cfg["name"]) != cfg["name"]:
        errors.append("name is required and may only hold A-Z a-z 0-9 _ -")
    vehicles = cfg.get("vehicles") or []
    if not vehicles:
        errors.append("vehicles is empty")
    if not isinstance(cfg["parallel"], int) or not 1 <= cfg["parallel"] <= RECORDER_MAX_VEHICLES:
        errors.append("parallel must be 1 to %d (the recorder arms at most %d vehicles)"
                      % (RECORDER_MAX_VEHICLES, RECORDER_MAX_VEHICLES))
    if cfg["parking"].get("slots", 0) < 1:
        errors.append("parking.slots must be at least 1")
    labels = set()
    for spec in vehicles:
        label = spec.get("label")
        if not label:
            errors.append("a vehicle has no label: %s" % json.dumps(spec))
            continue
        if label in labels:
            errors.append("duplicate vehicle label '%s'" % label)
        labels.add(label)
        if "store" in spec:
            errors.append("vehicle '%s': store vehicles come with lot 2 (vehicle.buy)" % label)
        elif not (spec.get("id") or spec.get("netId") or spec.get("owned")):
            errors.append("vehicle '%s' needs id, netId or owned {name, nth}" % label)
    if len(vehicles) > cfg["parking"].get("slots", 0):
        errors.append("more vehicles (%d) than parking slots (%d)" % (len(vehicles), cfg["parking"].get("slots", 0)))
    if errors:
        raise CampaignError("; ".join(errors))


def resolve_vehicles(specs, fleet):
    """Vehicles of the campaign file matched against vehicles.json (root vehicles with AD)."""
    rows = [v for v in fleet if str(v.get("id", "")).isdigit()]
    by_id = {v["id"]: v for v in rows}
    out, errors = [], []
    for spec in specs:
        label = spec["label"]
        v, why = None, None
        if spec.get("id"):
            v = by_id.get(str(spec["id"]))
            if v is None:
                why = "id %s not in vehicles.json (ids change when the game restarts)" % spec["id"]
            elif spec.get("netId") and str(v.get("netId")) != str(spec["netId"]):
                why = "id %s has netId %s, not %s (stale ids?)" % (spec["id"], v.get("netId"), spec["netId"])
                v = None
        elif spec.get("netId"):
            v = next((r for r in rows if str(r.get("netId")) == str(spec["netId"])), None)
            why = None if v else "netId %s not in vehicles.json" % spec["netId"]
        else:
            owned = spec["owned"]
            same = sorted((r for r in rows if r.get("name") == owned.get("name") and r.get("rootId") == r["id"]),
                          key=lambda r: int(r["id"]))
            nth = int(owned.get("nth", 1))
            v = same[nth - 1] if 0 < nth <= len(same) else None
            why = None if v else "no root vehicle #%d named '%s' (%d found)" % (nth, owned.get("name"), len(same))
        if v is not None and v.get("rootId") not in (None, v["id"]):
            why, v = "%s (%s) is attached to %s; use the root vehicle" % (v["id"], v.get("name"), v.get("rootId")), None
        if v is not None and v.get("adMode") is None:
            why, v = "%s (%s) has no AutoDrive" % (v["id"], v.get("name")), None
        if v is None:
            errors.append("vehicle '%s': %s" % (label, why))
            continue
        impls = [r.get("name") for r in rows if r.get("rootId") == v["id"] and r["id"] != v["id"]]
        out.append(Vehicle(label=label, id=v["id"], netId=str(v.get("netId") or ""), name=v.get("name", ""),
                           x=v.get("x") or 0.0, z=v.get("z") or 0.0, rot=v.get("rot") or 0.0, implements=impls))
    if errors:
        raise CampaignError("; ".join(errors))
    return out


def select_lanes(all_lanes, wanted):
    if wanted == "*" or wanted == ["*"]:
        return sorted(all_lanes.values(), key=lambda l: l.start_wp)
    missing = [w for w in wanted if w not in all_lanes]
    if missing:
        raise CampaignError("unknown lanes %s; known: %s" % (missing, sorted(all_lanes)))
    return [all_lanes[w] for w in wanted]


def end_marker_indices(lanes, markers):
    """{lane name: AD marker index of its end} from the live autoDriveMarkers export."""
    by_name = {m.get("name"): m.get("id") for m in markers or []}
    out, missing = {}, []
    for lane in lanes:
        for name in (lane.start_marker, lane.end_marker):
            if name not in by_name:
                missing.append(name)
        if lane.end_marker in by_name:
            out[lane.name] = int(by_name[lane.end_marker])
    if missing:
        raise CampaignError("markers missing from the live autoDriveMarkers export: %s" % missing)
    return out


def plan_runs(vehicles, lanes):
    runs = []
    for v in vehicles:
        for lane in lanes:
            runs.append(Run(index=len(runs) + 1, vehicle=v, lane=lane, label=run_label(v.label, lane.name)))
    return runs


def pick_runs(pending, busy_vehicles, busy_lanes, free):
    """The first pending runs whose vehicle and lane are both free, at most `free` of them."""
    chosen, vehicles, lanes = [], set(busy_vehicles), set(busy_lanes)
    for r in pending:
        if len(chosen) >= free:
            break
        if r.vehicle.label in vehicles or r.lane.name in lanes:
            continue
        chosen.append(r)
        vehicles.add(r.vehicle.label)
        lanes.add(r.lane.name)
    return chosen


def parking_slot(parking, i):
    """Slot i of the parking row: slots side by side, to the right of the heading."""
    h = math.radians(parking["headingDeg"])
    ox, oz = parking["origin"]
    d = i * parking["spacingM"]
    return ox + d * math.cos(h), oz - d * math.sin(h), float(parking["headingDeg"])
