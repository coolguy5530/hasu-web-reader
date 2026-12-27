using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// The M4 doors (docs/campus-roadmap.md M4; what leads where is composed, docs/data-not-from-the-dump.md; the user's
    /// door table, 2026-12-25): floor discs like the council room's old marker, coloured by where they lead, each a
    /// CampusHallway.Door so E, the prompt and the HUD's door names treat them as #54's doors. #54's routes come first:
    /// the school steps' glass doors lead to its 2F hallway and the dorm corridor; these add
    ///   - on the campus: the 1st and 2nd music halls (their version by CampusSeason), the club room (With×MEETS 03),
    ///     the story's gate and courtyard (by season), fishing and rafting at the lake (M10c, M10d);
    ///   - in the school's 2F hallway: the hall (ppadv141), the classroom (ppadv161), the rooftop (ppadv169);
    ///   - in the dorm corridor: the lounge (ppadv171 / 180, by season), the bath (ppadv111) and the boxes (M10b, BoxParty);
    ///   - in the club room: the lesson room (07), the studio (24), the story's club room (ppadv101) and lesson room (ppadv131),
    ///     and tea (M10a, TeaParty);
    ///   - in each of those places, a white disc back where it came from (PlaceDef.parent).
    /// </summary>
    public static class CampusDoors
    {
        public enum DoorKind { School, Dorm, MusicHall, Club, Outdoor, Exit }

        sealed class Spec
        {
            public string to;
            public string prompt;
            public DoorKind kind;
            /// <summary>Where: a fixed point in the place's space, or from where she starts (relative), or a set's own door leaf.</summary>
            public Vector3 at;
            public bool relative;
            public string leaf;
        }

        public sealed class DoorInstance
        {
            public CampusHallway.Door door;
            public string prompt;
            public GameObject marker;
            public Material material;

            public void Destroy()
            {
                if (material != null) UnityEngine.Object.Destroy(material);
                if (marker != null) UnityEngine.Object.Destroy(marker);
                material = null;
                marker = null;
            }
        }

        // Campus. The halls' and the club's discs stand on the lit campus's edge, towards each building, not out by the
        // buildings in the dark outfield (the user, 2026-12-25). Each is the open floor of stage 38's lit main ground
        // (Ground_main*) she can walk to from the gate, nearest the building, 1.5 m clear and flat all round, 5 m from the
        // members' anchors and meeting spots (CampusSchedule, make_campus_npcs.py; their talk range is 2.4) and 4 m from
        // the other discs: picked on a 0.5 m grid from Local/collision_38.bin (2026-12-25).
        public const string OngakudouDoor = "ongakudou", DainiDoor = "dainiongakudou", ClubDoor = "03",
            GateDoor = "story_gate", CourtyardDoor = "story_courtyard";

        static readonly Dictionary<string, Spec[]> Table = new Dictionary<string, Spec[]>
        {
            [CampusBootstrap.Campus] = new[]
            {
                // the 1st hall: x 79 to 114, z 53 to 90 (03_ongakudou)
                new Spec { to = OngakudouDoor, prompt = "Into the 1st music hall", kind = DoorKind.MusicHall, at = new Vector3(52.75f, -6.76f, 45.25f) },
                // the 2nd hall: x −200 to −101, z −24 to 43 (07_dainiongakudou)
                new Spec { to = DainiDoor, prompt = "Into the 2nd music hall", kind = DoorKind.MusicHall, at = new Vector3(-45.75f, -1.27f, -17.75f) },
                // the club building's grounds, x 147 to 190, z 100 to 132 (Ground_outfield_bukatutou: stage 38 has no club building)
                new Spec { to = ClubDoor, prompt = "Into the club room", kind = DoorKind.Club, at = new Vector3(38.75f, -6.87f, 90.25f) },
                // on the road in by the gate (正門前), and in the courtyard (中庭) clear of where members meet
                new Spec { to = GateDoor, prompt = "To the school gate (story)", kind = DoorKind.Outdoor, at = new Vector3(-3.5f, -1.2f, 50f) },
                new Spec { to = CourtyardDoor, prompt = "To the courtyard (story)", kind = DoorKind.Outdoor, at = new Vector3(39.25f, -4.49f, 31.25f) },
                // M10c: fishing (FishParty), past the outfield track's far end, towards the lake beyond it (composed: the
                // main ground's floor nearest the lake is under the gym's roof)
                new Spec { to = FishParty.PlaceId, prompt = "Go fishing", kind = DoorKind.Outdoor, at = new Vector3(164f, -16.6f, -34f) },
                // M10d: rafting (RaftParty), beside it, 4 m along the track's end (composed)
                new Spec { to = RaftParty.PlaceId, prompt = "Raft across the lake", kind = DoorKind.Outdoor, at = new Vector3(160f, -16.6f, -33f) },
            },
            // The school's 2F hallway (ppadv148, CampusHallway's space: the corridor runs along x from the stairs at −2 to
            // those at 24, between z −2 and 1.6; she comes up at x 0.25). The hall and the rooftop by the two stairs, down
            // and up; the classroom by a door of the south wall, west of the council room's (x 10.9).
            [CampusHallway.School] = new[]
            {
                new Spec { to = "school_hall", prompt = "Down to the hall", kind = DoorKind.School, at = new Vector3(1.6f, 0, -1.2f) },
                new Spec { to = "classroom", prompt = "Into the classroom", kind = DoorKind.School, at = new Vector3(5.2f, 0, 0.9f) },
                new Spec { to = "rooftop", prompt = "Up to the rooftop", kind = DoorKind.Outdoor, at = new Vector3(20.8f, 0, -1.2f) },
            },
            // The dorm corridor (ppadv190 at the story's 1.2, CampusHallway's space): the members' rooms take door11 to
            // door22. The lounge at the end of the side passage off the corridor (x −7.4 to −1.3, z ±1.2 in the set),
            // the bath at door09, the nearest free door to it.
            [CampusHallway.Dorm] = new[]
            {
                new Spec { to = "dorm_lounge", prompt = "To the lounge", kind = DoorKind.Dorm, at = new Vector3(-6.4f, 0, 0) * 1.2f },
                new Spec { to = "dorm_bath", prompt = "To the bath", kind = DoorKind.Dorm, leaf = "door09" },
                // M10b: boxes into Kaho's room (BoxParty), at the nearest free door after the bath's (composed)
                new Spec { to = BoxParty.PlaceId, prompt = "Help Kaho move in", kind = DoorKind.Dorm, leaf = "door10" },
            },
            // the club room (With×MEETS 03, the members' rooms' shell: the stream's camera at +z)
            ["03"] = new[]
            {
                new Spec { to = "07", prompt = "To the lesson room", kind = DoorKind.Club, at = new Vector3(-1.5f, 0, 1.2f) },
                new Spec { to = "24", prompt = "To the studio", kind = DoorKind.Club, at = new Vector3(-1.5f, 0, -0.8f) },
                new Spec { to = "story_clubroom", prompt = "To the club room (story)", kind = DoorKind.Club, at = new Vector3(0.6f, 0, -1.1f) },
                new Spec { to = "story_lessonroom", prompt = "To the lesson room (story)", kind = DoorKind.Club, at = new Vector3(0.4f, 0, 1.5f) },
                // M10a: tea (TeaParty), from the room's free floor on the right, away from the other discs (composed)
                new Spec { to = TeaParty.PlaceId, prompt = "Make tea", kind = DoorKind.Club, at = new Vector3(1.0f, 0, 0.2f) },
            },
        };

        /// <summary>Where a place's way out stands: by the With×MEETS rooms' own door, else 1.8 m behind where she starts.</summary>
        static Vector3 ExitAt(CampusPlaces.PlaceDef def, Vector3 spawn) =>
            def.kind == CampusPlaces.PlaceKind.StageScene && def.forCamera ? new Vector3(1.4f, 0, 0.5f)
            : def.kind == CampusPlaces.PlaceKind.StageScene ? new Vector3(0, 0, -3f)
            : spawn - Quaternion.Euler(0, def.spawnYaw, 0) * Vector3.forward * 1.8f;

        public static Color ColorFor(DoorKind kind)
        {
            switch (kind)
            {
                case DoorKind.Dorm: return new Color(1.00f, 0.31f, 0.63f); // the site's pink
                case DoorKind.School: return new Color(0.36f, 0.71f, 1.00f);
                case DoorKind.MusicHall: return new Color(1.00f, 0.72f, 0.30f);
                case DoorKind.Club: return new Color(0.32f, 0.85f, 0.61f);
                case DoorKind.Outdoor: return new Color(0.70f, 0.53f, 1.00f);
                default: return new Color(0.86f, 0.89f, 0.96f); // the way back
            }
        }

        /// <summary>
        /// The discs of the place just loaded (a logical place: "38", "school", "dorm", "03", "ongakudou", …): its doors from
        /// the table, and its way back unless it's the campus or one of #54's halls (they have their own: CampusHallway).
        /// Positions are snapped to open floor (openSpot) and kept for the campus, which doesn't change.
        /// </summary>
        public static List<DoorInstance> BuildForPlace(string logicalPlace, CampusPlaces.PlaceDef def, Transform hallRoot, Vector3 spawn,
            Func<Vector3, Vector3> openSpot, Func<GameObject, GameObject> keep)
        {
            var result = new List<DoorInstance>();
            if (def == null || def.isMemberRoom) return result; // (a member's room has its own door: CampusBootstrap.RoomDoor)
            if (def.kind == CampusPlaces.PlaceKind.Minigame) return result; // (a minigame is left with Esc, not a door)
            var specs = new List<Spec>();
            if (Table.TryGetValue(logicalPlace, out var table)) specs.AddRange(table);
            if (def.parent != null && def.kind != CampusPlaces.PlaceKind.StoryRoom)
                specs.Add(new Spec { to = def.parent, kind = DoorKind.Exit, at = ExitAt(def, spawn) });
            foreach (var spec in specs)
            {
                if (!CampusPlaces.CanVisit(spec.to)) continue;
                Vector3 pos;
                if (logicalPlace == CampusBootstrap.Campus && CampusResolved.TryGetValue(spec.to, out var kept)) pos = kept;
                else
                {
                    var at = spec.relative ? spawn + spec.at : spec.at;
                    if (spec.leaf != null && hallRoot != null)
                    {
                        var leaf = hallRoot.GetComponentsInChildren<MeshRenderer>().FirstOrDefault(r => r.name == spec.leaf);
                        if (leaf != null)
                        {
                            var foot = leaf.bounds.center;
                            at = new Vector3(foot.x - Mathf.Sign(foot.x) * 1.0f, 0, foot.z); // (a step out from the door into the corridor)
                        }
                    }
                    pos = openSpot(at);
                    if (logicalPlace == CampusBootstrap.Campus) CampusResolved[spec.to] = pos;
                    Debug.Log($"[campus] door {logicalPlace} → {spec.to} at {pos:F2}");
                }
                // (facing back into the place when she comes out of the door: towards where she starts)
                var toward = spawn - pos;
                float yaw = new Vector2(toward.x, toward.z).sqrMagnitude > 0.01f ? Quaternion.LookRotation(new Vector3(toward.x, 0, toward.z)).eulerAngles.y : def.spawnYaw;
                var marker = MakeMarker($"Door ({spec.to})", pos, ColorFor(spec.kind));
                keep?.Invoke(marker);
                result.Add(new DoorInstance
                {
                    door = new CampusHallway.Door(spec.to, pos, Vector3.zero, yaw),
                    prompt = spec.prompt,
                    marker = marker,
                    material = marker.GetComponent<Renderer>().sharedMaterial,
                });
            }
            return result;
        }

        static readonly Dictionary<string, Vector3> CampusResolved = new Dictionary<string, Vector3>();

        /// <summary>A flat disc on the floor, 0.9 m across, in a colour of its own.</summary>
        public static GameObject MakeMarker(string name, Vector3 at, Color color)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            go.name = name;
            var col = go.GetComponent<Collider>();
            col.enabled = false; // (the next marker searches for open ground this frame)
            UnityEngine.Object.Destroy(col);
            go.transform.position = at + Vector3.up * 0.01f;
            go.transform.localScale = new Vector3(0.9f, 0.01f, 0.9f);
            var mat = new Material(Shader.Find("Universal Render Pipeline/Unlit"));
            mat.SetColor("_BaseColor", color);
            go.GetComponent<Renderer>().sharedMaterial = mat;
            return go;
        }
    }
}
