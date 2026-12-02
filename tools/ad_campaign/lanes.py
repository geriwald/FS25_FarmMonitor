"""Test-track lanes from AutoDrive's AutoDrive_config.xml.

A lane <L> is the marker pair "TT <L> start" / "TT <L> end". Its start is the
start marker's waypoint, its heading points to the first outgoing waypoint of
that node (yaw = atan2(dx, dz), 0 = +Z), its end is the end marker's waypoint.
Its path follows the first outgoing waypoint from the start to the end;
path_xz holds the coordinates of those waypoints.
Spec: docs/specs/2026-12-02-ad-test-campaign-design.md, section 3.
"""
import math
import xml.etree.ElementTree as ET
from dataclasses import asdict, dataclass, field

PREFIX = "TT "


@dataclass
class Lane:
    name: str
    start_marker: str
    end_marker: str
    start_wp: int
    next_wp: int
    end_wp: int
    x: float
    z: float
    heading_deg: float
    end_x: float
    end_z: float
    path: list = field(default_factory=list)  # waypoint ids from start to end, [] if not found
    path_xz: list = field(default_factory=list)  # [x, z] of each path waypoint

    def place_point(self, lead_in_m):
        """The placement point, lead_in_m metres behind the start along the heading."""
        if not lead_in_m:
            return self.x, self.z
        h = math.radians(self.heading_deg)
        return self.x - lead_in_m * math.sin(h), self.z - lead_in_m * math.cos(h)

    def to_dict(self):
        return asdict(self)


def _floats(text):
    return [float(v) for v in (text or "").split(",") if v.strip()]


def parse_lanes(xml_text):
    """{lane name: Lane} from the text of an AutoDrive_config.xml."""
    root = ET.fromstring(xml_text.lstrip("﻿"))
    wp = root.find("waypoints")
    ids = [int(v) for v in wp.findtext("id").split(",")]
    xs, zs = _floats(wp.findtext("x")), _floats(wp.findtext("z"))
    outs = [[int(o) for o in part.split(",") if o.strip() and o.strip() != "-1"]
            for part in wp.findtext("out").split(";")]
    pos = {wid: (xs[k], zs[k], outs[k]) for k, wid in enumerate(ids)}

    markers = {}
    for mm in root.find("mapmarker"):
        markers[mm.findtext("name")] = int(float(mm.findtext("id")))

    lanes = {}
    for name, wid in markers.items():
        if not (name.startswith(PREFIX) and name.endswith(" start")):
            continue
        lane = name[len(PREFIX):-len(" start")]
        end_name = PREFIX + lane + " end"
        if end_name not in markers or wid not in pos or not pos[wid][2]:
            continue
        x, z, out = pos[wid]
        nxt = out[0]
        if nxt not in pos or markers[end_name] not in pos:
            continue
        nx, nz, _ = pos[nxt]
        ex, ez, _ = pos[markers[end_name]]
        heading = math.degrees(math.atan2(nx - x, nz - z)) % 360.0
        path, cur = [wid], wid
        while cur != markers[end_name] and cur in pos and pos[cur][2] and len(path) <= len(ids):
            cur = pos[cur][2][0]
            path.append(cur)
        if cur != markers[end_name]:
            path = []
        lanes[lane] = Lane(name=lane, start_marker=name, end_marker=end_name,
                           start_wp=wid, next_wp=nxt, end_wp=markers[end_name],
                           x=x, z=z, heading_deg=heading, end_x=ex, end_z=ez, path=path,
                           path_xz=[[pos[w][0], pos[w][1]] for w in path])
    return lanes


def load_lanes(path):
    with open(path, encoding="utf-8-sig") as f:
        return parse_lanes(f.read())
