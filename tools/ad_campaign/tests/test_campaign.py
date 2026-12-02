"""Campaign file, vehicle resolution, labels and scheduling (criteria 10, 12)."""
import json
import os
import random
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import campaign  # noqa: E402
import lanes  # noqa: E402

LANES = lanes.load_lanes(os.path.join(HERE, "fixtures", "AutoDrive_config.xml"))


def veh(vid, net, name, root=None, ad=1, x=0.0, z=0.0, rot=0.0):
    return {"id": vid, "netId": net, "name": name, "rootId": root or vid, "adMode": ad,
            "x": x, "z": z, "rot": rot}


FLEET = [
    veh("251008", "98", "VNX 300"),
    veh("248273", "97", "Profi Liner", root="251008", ad=None),
    veh("235799", "87", "1050 Vario"),
    veh("234629", "84", "1050 Vario"),
    veh("231936", "82", "PW 100 - 12", root="235799", ad=None),
    veh("232995", "83", "Superchisel CP2050", ad=None),
    {"id": "player_1", "name": "geriwald"},
]


class LabelTest(unittest.TestCase):
    def test_sanitised_and_cut(self):
        self.assertEqual(campaign.sanitize_label("VNX300+trailer-S-curve dense"), "VNX300_trailer-S-curve_dense")
        self.assertEqual(len(campaign.sanitize_label("x" * 60)), 40)
        self.assertEqual(campaign.run_label("1050 Vario", "Hairpin dense"), "1050_Vario-Hairpin_dense")


class LoadCampaignTest(unittest.TestCase):
    def write(self, data):
        f = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        json.dump(data, f)
        f.close()
        self.addCleanup(os.unlink, f.name)
        return f.name

    def test_defaults(self):
        cfg = campaign.load_campaign(self.write({"name": "t", "vehicles": [{"label": "a", "id": "1"}]}))
        self.assertEqual(cfg["server"], "http://localhost:8091")
        self.assertEqual(cfg["parallel"], 4)
        self.assertEqual(cfg["lanes"], "*")
        self.assertTrue(cfg["refill"])
        self.assertEqual(cfg["parking"]["slots"], 8)
        self.assertFalse(cfg["out"].startswith("~"))
        self.assertFalse(cfg["adConfig"].startswith("~"))

    def test_rejections(self):
        bad = [
            {"vehicles": [{"label": "a", "id": "1"}]},                                    # no name
            {"name": "t", "vehicles": []},                                               # no vehicle
            {"name": "t", "vehicles": [{"label": "a", "id": "1"}], "parallel": 5},       # > recorder cap
            {"name": "t", "vehicles": [{"label": "a", "id": "1"}, {"label": "a", "id": "2"}]},  # duplicate label
            {"name": "t", "vehicles": [{"label": "a"}]},                                 # no reference
            {"name": "t", "vehicles": [{"label": "a", "store": "data/x.xml"}]},          # lot 2
            {"name": "t", "vehicles": [{"label": "a", "id": "1"}], "parking": {"slots": 0}},
        ]
        for data in bad:
            with self.assertRaises(campaign.CampaignError, msg=json.dumps(data)):
                campaign.load_campaign(self.write(data))


class ResolveVehiclesTest(unittest.TestCase):
    def test_by_id_netid_and_name(self):
        specs = [{"label": "truck", "id": "251008", "netId": "98"},
                 {"label": "v2", "owned": {"name": "1050 Vario", "nth": 2}},
                 {"label": "v1", "netId": "84"}]
        got = campaign.resolve_vehicles(specs, FLEET)
        self.assertEqual([v.id for v in got], ["251008", "235799", "234629"])
        self.assertEqual(got[0].name, "VNX 300")
        self.assertEqual(got[0].implements, ["Profi Liner"])
        self.assertEqual(got[1].label, "v2")

    def test_errors_are_collected(self):
        specs = [{"label": "a", "id": "251008", "netId": "1"},      # stale netId
                 {"label": "b", "id": "248273"},                    # an implement, not a root
                 {"label": "c", "id": "232995"},                    # no AutoDrive
                 {"label": "d", "owned": {"name": "1050 Vario", "nth": 3}},
                 {"label": "e", "id": "999"}]
        with self.assertRaises(campaign.CampaignError) as cm:
            campaign.resolve_vehicles(specs, FLEET)
        msg = str(cm.exception)
        for label in "abcde":
            self.assertIn("'%s'" % label, msg)


class PlanAndScheduleTest(unittest.TestCase):
    def test_select_lanes(self):
        self.assertEqual([l.name for l in campaign.select_lanes(LANES, "*")][:2], ["R5 dense", "R5 safe"])
        self.assertEqual([l.name for l in campaign.select_lanes(LANES, ["R10 dense", "R5 dense"])],
                         ["R10 dense", "R5 dense"])
        with self.assertRaises(campaign.CampaignError):
            campaign.select_lanes(LANES, ["R7 dense"])

    def test_plan_is_vehicle_major(self):
        vs = campaign.resolve_vehicles([{"label": "a", "id": "251008"}, {"label": "b", "id": "235799"}], FLEET)
        ls = campaign.select_lanes(LANES, ["R5 dense", "R10 dense"])
        runs = campaign.plan_runs(vs, ls)
        self.assertEqual([(r.vehicle.label, r.lane.name) for r in runs],
                         [("a", "R5 dense"), ("a", "R10 dense"), ("b", "R5 dense"), ("b", "R10 dense")])
        self.assertEqual([r.index for r in runs], [1, 2, 3, 4])
        self.assertEqual(runs[1].label, "a-R10_dense")
        self.assertEqual(runs[1].key, ("a", "R10 dense"))

    def test_pick_respects_lane_vehicle_and_capacity(self):
        rng = random.Random(7)
        fleet = [veh(str(100 + i), str(i), "V%d" % i) for i in range(6)]
        vs = campaign.resolve_vehicles([{"label": "v%d" % i, "id": str(100 + i)} for i in range(6)], fleet)
        ls = campaign.select_lanes(LANES, "*")[:5]
        for parallel in (1, 2, 3, 4):
            pending = campaign.plan_runs(vs, ls)
            active, done = [], 0
            while pending or active:
                for r in campaign.pick_runs(pending, {a.vehicle.label for a in active},
                                            {a.lane.name for a in active}, parallel - len(active)):
                    pending.remove(r)
                    active.append(r)
                self.assertLessEqual(len(active), parallel)
                self.assertEqual(len({a.lane.name for a in active}), len(active), "lane shared")
                self.assertEqual(len({a.vehicle.label for a in active}), len(active), "vehicle twice")
                self.assertTrue(active, "deadlock")
                finished = rng.choice(active)
                active.remove(finished)
                done += 1
            self.assertEqual(done, 30)

    def test_pick_takes_first_free(self):
        vs = campaign.resolve_vehicles([{"label": "a", "id": "251008"}, {"label": "b", "id": "235799"}], FLEET)
        ls = campaign.select_lanes(LANES, ["R5 dense", "R10 dense"])
        runs = campaign.plan_runs(vs, ls)
        got = campaign.pick_runs(runs, set(), set(), 4)
        self.assertEqual([(r.vehicle.label, r.lane.name) for r in got], [("a", "R5 dense"), ("b", "R10 dense")])

    def test_parking_slots(self):
        p = {"origin": [1700, -1300], "headingDeg": 0, "spacingM": 15, "slots": 8}
        self.assertEqual(campaign.parking_slot(p, 0), (1700.0, -1300.0, 0.0))
        x, z, h = campaign.parking_slot(p, 2)
        self.assertAlmostEqual(x, 1730.0)
        self.assertAlmostEqual(z, -1300.0)
        x, z, _ = campaign.parking_slot(dict(p, headingDeg=90), 1)
        self.assertAlmostEqual(x, 1700.0)
        self.assertAlmostEqual(z, -1315.0)

    def test_end_marker_indices(self):
        markers = [{"id": 2, "name": "TT R5 dense end"}, {"id": 1, "name": "TT R5 dense start"}]
        ls = campaign.select_lanes(LANES, ["R5 dense"])
        self.assertEqual(campaign.end_marker_indices(ls, markers), {"R5 dense": 2})
        with self.assertRaises(campaign.CampaignError):
            campaign.end_marker_indices(campaign.select_lanes(LANES, ["R10 dense"]), markers)


class OriginalPoseTest(unittest.TestCase):
    def test_heading_from_exported_rot(self):
        # vehicles.json: rot = -yaw + pi, so yaw = pi - rot.
        self.assertAlmostEqual(campaign.heading_from_rot(3.141592653589793), 0.0)
        self.assertAlmostEqual(campaign.heading_from_rot(3.141592653589793 / 2), 90.0)
        self.assertAlmostEqual(campaign.heading_from_rot(0.0), 180.0)


if __name__ == "__main__":
    unittest.main()
