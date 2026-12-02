"""Lane extraction from AutoDrive_config.xml (spec section 3, criterion 9)."""
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import lanes  # noqa: E402

FIXTURE = os.path.join(HERE, "fixtures", "AutoDrive_config.xml")

# Lane: start waypoint, x, z, end waypoint, end x, end z (savegame3, 2026-12-02).
EXPECTED = {
    "R5 dense": (1, 1548.5, -1179.0, 28, 1483.5, -1114.0),
    "R5 safe": (52, 1734.0, -1065.0, 69, 1669.0, -1000.0),
    "R10 dense": (93, 1602.0, -1065.0, 117, 1532.0, -995.0),
    "R10 safe": (142, 1465.0, -1065.0, 157, 1395.0, -995.0),
    "R20 dense": (182, 1734.0, -946.0, 204, 1654.0, -866.0),
    "R20 safe": (229, 1587.0, -946.0, 245, 1507.0, -866.0),
    "R50 dense": (270, 1734.0, -817.0, 290, 1624.0, -707.0),
    "R50 safe": (318, 1557.0, -817.0, 335, 1447.0, -707.0),
    "S-curve dense": (363, 1734.0, -658.0, 396, 1704.0, -508.0),
    "S-curve safe": (432, 1631.0, -658.0, 452, 1601.0, -508.0),
    "Hairpin dense": (488, 1528.0, -638.0, 523, 1512.0, -638.0),
    "Hairpin safe": (547, 1439.0, -638.0, 565, 1423.0, -638.0),
    "Brake sparse": (589, 1734.0, -441.0, 623, 1664.0, -131.0),
    "Brake dense": (668, 1597.0, -441.0, 977, 1527.0, -131.0),
}


class LaneExtractionTest(unittest.TestCase):
    def setUp(self):
        self.lanes = lanes.load_lanes(FIXTURE)

    def test_fourteen_lanes_and_no_other_markers(self):
        self.assertEqual(sorted(self.lanes), sorted(EXPECTED))

    def test_positions_and_headings(self):
        for name, (start, x, z, end, ex, ez) in EXPECTED.items():
            lane = self.lanes[name]
            self.assertEqual(lane.start_wp, start, name)
            self.assertAlmostEqual(lane.x, x, places=3, msg=name)
            self.assertAlmostEqual(lane.z, z, places=3, msg=name)
            self.assertEqual(lane.end_wp, end, name)
            self.assertAlmostEqual(lane.end_x, ex, places=3, msg=name)
            self.assertAlmostEqual(lane.end_z, ez, places=3, msg=name)
            self.assertAlmostEqual(lane.heading_deg, 0.0, places=3, msg=name)
            self.assertEqual(lane.start_marker, "TT %s start" % name)
            self.assertEqual(lane.end_marker, "TT %s end" % name)
            self.assertEqual(lane.next_wp, start + 1, name)

    def test_lane_path_follows_first_outgoing_waypoints_to_the_end(self):
        self.assertEqual(self.lanes["R5 dense"].path, list(range(1, 29)))
        for name, lane in self.lanes.items():
            self.assertEqual(lane.path[0], lane.start_wp, name)
            self.assertEqual(lane.path[1], lane.next_wp, name)
            self.assertEqual(lane.path[-1], lane.end_wp, name)
        self.assertEqual(len(self.lanes["Brake dense"].path), 310)

    def test_path_is_empty_when_the_end_is_not_reached(self):
        xml = _config([(1, 0, 0, "2"), (2, 0, 10, "-1"), (3, 5, 5, "-1")],
                      [(1, "TT A start"), (3, "TT A end")])
        self.assertEqual(lanes.parse_lanes(xml)["A"].path, [])
        self.assertEqual(lanes.parse_lanes(xml)["A"].path_xz, [])

    def test_path_xz_gives_the_coordinates_of_every_path_waypoint(self):
        for name, lane in self.lanes.items():
            self.assertEqual(len(lane.path_xz), len(lane.path), name)
            self.assertEqual(lane.path_xz[0], [lane.x, lane.z], name)
            self.assertEqual(lane.path_xz[-1], [lane.end_x, lane.end_z], name)
        self.assertEqual(self.lanes["R5 dense"].path_xz[1], [1548.5, -1167.438])

    def test_heading_is_atan2_dx_dz(self):
        xml = _config([(1, 0, 0, "2"), (2, 10, 0, "-1"), (3, 5, 5, "-1")],
                      [(1, "TT East start"), (3, "TT East end")])
        lane = lanes.parse_lanes(xml)["East"]
        self.assertAlmostEqual(lane.heading_deg, 90.0)
        xml = _config([(1, 0, 0, "2,3"), (2, 0, -10, "-1"), (3, 5, 5, "-1")],
                      [(1, "TT South start"), (3, "TT South end")])
        self.assertAlmostEqual(lanes.parse_lanes(xml)["South"].heading_deg, 180.0)

    def test_start_without_end_or_successor_is_skipped(self):
        xml = _config([(1, 0, 0, "-1"), (2, 0, 10, "-1")],
                      [(1, "TT A start"), (2, "TT A end"), (2, "TT B start")])
        self.assertEqual(lanes.parse_lanes(xml), {})

    def test_place_point_moves_back_along_heading(self):
        lane = self.lanes["R5 dense"]
        x, z = lane.place_point(5)
        self.assertAlmostEqual(x, 1548.5)
        self.assertAlmostEqual(z, -1184.0)
        self.assertEqual(lane.place_point(0), (lane.x, lane.z))


def _config(waypoints, markers):
    ids = ",".join(str(w[0]) for w in waypoints)
    xs = ",".join("%.3f" % w[1] for w in waypoints)
    zs = ",".join("%.3f" % w[2] for w in waypoints)
    outs = ";".join(w[3] for w in waypoints)
    mm = "".join("<mm%d><id>%d.000000</id><name>%s</name><group>All</group></mm%d>" % (i, wid, name, i)
                 for i, (wid, name) in enumerate(markers, 1))
    return ("<AutoDrive><waypoints><id>%s</id><x>%s</x><z>%s</z><out>%s</out></waypoints>"
            "<mapmarker>%s</mapmarker></AutoDrive>" % (ids, xs, zs, outs, mm))


if __name__ == "__main__":
    unittest.main()
