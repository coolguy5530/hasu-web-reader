using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// The campus's school-day clock and composed 4-slot schedule for The Buds' eight members (docs/data-not-from-the-dump.md,
    /// approved 2026-12-24: a 4-slot school day and an accelerated cycle with a manual override; slots long enough that
    /// every trip ends with as long again to stay, the user's pick the same day). Where they go: the members' own spots
    /// in data/campus/npcs.json (mirrored into Unity space), stage 38's 05_syokudo for Lunch's cafeteria front, and the
    /// school's dorm door on its steps (CampusHallway.Entrance, the way to the dorm) for Night. Who meets whom where: two members who have exchanges in
    /// the story at that campus place (npcs-&lt;cid&gt;.json "meet", tools/make_campus_npcs.py), so a meeting plays one of them.
    /// </summary>
    public sealed class CampusSchedule
    {
        public enum DaySlot { Morning, Lunch, AfterSchool, Night }

        public struct Spot
        {
            public Vector3 position;
            public float yaw;
            /// <summary>The campus place (make_campus_npcs.py PLACES: gate, front, courtyard, hall2, gym, cafeteria).</summary>
            public string zone;
        }

        /// <summary>
        /// One slot in real seconds. The longest trip between two slots' spots on the NavMesh is LongestTripMetres at the
        /// walk's 0.58 m/s (CampusLiving.VirtualWalkSpeed); a slot is at least twice that, so she has as long again
        /// there as the walk took, rounded up to whole minutes. CampusLivingTest measures the trips and checks it.
        /// </summary>
        public const float SlotSeconds = 720f;
        /// <summary>The longest trip between two slots' spots on the NavMesh (m), measured by CampusLivingTest (2026-12-25).</summary>
        public const float LongestTripMetres = 196f;
        /// <summary>A full school day in real seconds: four slots.</summary>
        public const float DaySeconds = 4 * SlotSeconds;
        /// <summary>The day's length in whole minutes, for the picker.</summary>
        public static int DayMinutes => Mathf.RoundToInt(DaySeconds / 60f);

        /// <summary>Verified Stage 38 Unity coordinates from data/campus/npcs.json (-x, y, z).</summary>
        public static readonly Vector3 GateWest = new Vector3(-6.0f, -1.20f, 46.0f);
        public static readonly Vector3 GateEast = new Vector3(6.0f, -1.20f, 42.0f);
        public static readonly Vector3 FrontWest = new Vector3(-14.0f, -1.06f, 12.0f);
        public static readonly Vector3 FrontEast = new Vector3(14.0f, -2.41f, 12.0f);
        public static readonly Vector3 CourtyardCenter = new Vector3(36.0f, -4.49f, 26.5f);
        public static readonly Vector3 CourtyardSouth = new Vector3(37.0f, -4.49f, 25.0f);
        public static readonly Vector3 CourtyardNorth = new Vector3(35.0f, -4.49f, 28.0f);
        public static readonly Vector3 Hall2Spot = new Vector3(-112.0f, 1.05f, 20.0f);
        public static readonly Vector3 Hall2North = new Vector3(-112.0f, 1.05f, 24.0f);
        public static readonly Vector3 GymSpot = new Vector3(90.0f, -10.33f, 10.0f);
        static readonly Vector3 CafeteriaFallback = new Vector3(31.0f, -4.49f, 22.0f);
        /// <summary>How near one of a place's points two members must be to count as there (m).</summary>
        public const float PlaceReach = 12f;

        Vector3 dormAnchor;
        Vector3 cafeteriaAnchor;

        /// <summary>Progress through the 4-slot school day in [0, 1): 0 = Morning, 0.25 = Lunch, 0.5 = AfterSchool, 0.75 = Night.</summary>
        public float NormalizedTime { get; private set; }

        /// <summary>When set, holds the campus in this time slot until cleared with SetPinned(null).</summary>
        public DaySlot? PinnedSlot { get; private set; }

        /// <summary>When true, pauses automatic clock progression without changing the current slot.</summary>
        public bool Paused { get; set; }

        /// <summary>The active slot (pinned override if set, otherwise derived from NormalizedTime).</summary>
        public DaySlot Slot => PinnedSlot ?? SlotOf(NormalizedTime);

        /// <summary>Human-readable name of the current time slot.</summary>
        public string Label => LabelOf(Slot);

        /// <summary>School-day clock display formatted as HH:mm (e.g. "08:15", "12:30").</summary>
        public string DisplayTime
        {
            get
            {
                var slot = Slot;
                float frac = PinnedSlot.HasValue ? 0f : Mathf.Clamp01((NormalizedTime - StartOf(slot)) * 4f);
                int startMin, spanMin;
                switch (slot)
                {
                    case DaySlot.Morning: startMin = 8 * 60; spanMin = 60; break;        // 08:00 – 09:00
                    case DaySlot.Lunch: startMin = 12 * 60; spanMin = 60; break;         // 12:00 – 13:00
                    case DaySlot.AfterSchool: startMin = 15 * 60 + 30; spanMin = 180; break; // 15:30 – 18:30
                    default: startMin = 19 * 60 + 30; spanMin = 150; break;              // 19:30 – 22:00
                }
                int total = startMin + Mathf.FloorToInt(frac * spanMin);
                int hh = (total / 60) % 24;
                int mm = total % 60;
                return $"{hh:00}:{mm:00}";
            }
        }

        /// <summary>Compact HUD label for the clock chip.</summary>
        public string ChipText
        {
            get
            {
                string tag = PinnedSlot.HasValue ? " · Pinned" : Paused ? " · Paused" : "";
                return $"{Label}  {DisplayTime}{tag}";
            }
        }

        /// <summary>The resolved cafeteria-front anchor (from stage 38's 05_syokudo, or courtyard fallback).</summary>
        public Vector3 CafeteriaAnchor => cafeteriaAnchor;

        /// <summary>Where Night gathers: outside the school's dorm door.</summary>
        public Vector3 DormAnchor => dormAnchor;

        public CampusSchedule(Vector3 dormDoor, Vector3? cafeteriaFront = null)
        {
            dormAnchor = dormDoor;
            cafeteriaAnchor = cafeteriaFront ?? CafeteriaFallback;
            NormalizedTime = 0f; // Morning (08:00)
        }

        /// <summary>Update the cafeteria anchor after reloading stage 38.</summary>
        public void RefreshCafeteria(Vector3? cafeteriaFront)
        {
            if (cafeteriaFront.HasValue) cafeteriaAnchor = cafeteriaFront.Value;
        }

        /// <summary>Advance the school-day clock by dt real seconds (no-op while paused or pinned).</summary>
        public void Advance(float dt)
        {
            if (Paused || PinnedSlot.HasValue || dt <= 0f) return;
            NormalizedTime = (NormalizedTime + dt / DaySeconds) % 1f;
            if (NormalizedTime < 0f) NormalizedTime += 1f;
        }

        /// <summary>Pin the schedule to a specific slot, or pass null to return to the automatic cycle.</summary>
        public void SetPinned(DaySlot? slot)
        {
            PinnedSlot = slot;
            if (slot.HasValue) NormalizedTime = StartOf(slot.Value);
        }

        /// <summary>Jump the clock to the start of a slot (updating the pin too if currently pinned).</summary>
        public void SetSlot(DaySlot slot)
        {
            NormalizedTime = StartOf(slot);
            if (PinnedSlot.HasValue) PinnedSlot = slot;
        }

        public static DaySlot SlotOf(float normalizedTime)
        {
            float t = normalizedTime % 1f;
            if (t < 0f) t += 1f;
            if (t < 0.25f) return DaySlot.Morning;
            if (t < 0.50f) return DaySlot.Lunch;
            if (t < 0.75f) return DaySlot.AfterSchool;
            return DaySlot.Night;
        }

        public static float StartOf(DaySlot slot)
        {
            switch (slot)
            {
                case DaySlot.Morning: return 0.00f;
                case DaySlot.Lunch: return 0.25f;
                case DaySlot.AfterSchool: return 0.50f;
                default: return 0.75f;
            }
        }

        public static string LabelOf(DaySlot slot)
        {
            switch (slot)
            {
                case DaySlot.Morning: return "Morning";
                case DaySlot.Lunch: return "Lunch";
                case DaySlot.AfterSchool: return "After school";
                default: return "Night";
            }
        }

        /// <summary>
        /// The pairs of each slot: the campus place, the point they stand round, and each one's offset from it (m). Every
        /// pair has exchanges in the story at its place (make_campus_npcs.py prints them: "meet A + B: gate 2, …").
        /// </summary>
        (string zone, System.Func<CampusSchedule, Vector3> at, int a, Vector3 offA, int b, Vector3 offB)[] PairsOf(DaySlot slot)
        {
            var west = new Vector3(-1.1f, 0f, 0f);
            var east = new Vector3(1.1f, 0f, 0f);
            switch (slot)
            {
                case DaySlot.Morning: // the main gate and the school front
                    return new (string, System.Func<CampusSchedule, Vector3>, int, Vector3, int, Vector3)[]
                    {
                        ("gate", _ => GateWest, 1031, Vector3.zero, 1032, new Vector3(2.2f, 0f, -1.0f)),       // Kaho, Sayaka
                        ("gate", _ => GateEast, 1041, Vector3.zero, 1051, new Vector3(-2.2f, 0f, -0.8f)),      // Ginko, Izumi
                        ("front", _ => FrontWest, 1042, Vector3.zero, 1052, new Vector3(2.0f, 0f, 1.3f)),      // Kosuzu, Ceras
                        ("front", _ => FrontEast, 1033, Vector3.zero, 1043, new Vector3(2.0f, 0f, 1.2f)),      // Rurino, Hime
                    };
                case DaySlot.Lunch: // outside the cafeteria and the courtyard
                    return new (string, System.Func<CampusSchedule, Vector3>, int, Vector3, int, Vector3)[]
                    {
                        ("cafeteria", c => c.cafeteriaAnchor, 1031, new Vector3(-1.2f, 0f, -0.8f), 1032, new Vector3(0.9f, 0f, -0.5f)), // Kaho, Sayaka
                        ("cafeteria", c => c.cafeteriaAnchor, 1033, new Vector3(-0.9f, 0f, 2.2f), 1043, new Vector3(1.2f, 0f, 2.0f)),   // Rurino, Hime
                        ("courtyard", _ => CourtyardSouth, 1041, Vector3.zero, 1052, new Vector3(-1.9f, 0f, 0.9f)),                     // Ginko, Ceras
                        ("courtyard", _ => CourtyardNorth, 1042, Vector3.zero, 1051, new Vector3(-1.9f, 0f, 1.0f)),                     // Kosuzu, Izumi
                    };
                case DaySlot.AfterSchool: // the units: the school front, the 2nd music hall, the gym
                    return new (string, System.Func<CampusSchedule, Vector3>, int, Vector3, int, Vector3)[]
                    {
                        ("front", _ => FrontWest, 1031, new Vector3(-1.5f, 0f, 1.5f), 1041, new Vector3(0.6f, 0f, 0.4f)), // Cerise Bouquet
                        ("hall2", _ => Hall2Spot, 1032, new Vector3(0f, 0f, -1.0f), 1042, new Vector3(2.0f, 0f, -0.4f)),  // DOLLCHESTRA
                        ("hall2", _ => Hall2North, 1033, new Vector3(0f, 0f, 1.0f), 1043, new Vector3(2.0f, 0f, 1.6f)),   // Mira-Cra Park!
                        ("gym", _ => GymSpot, 1051, Vector3.zero, 1052, new Vector3(-2.0f, 0f, 1.1f)),                     // Edel Note
                    };
                default: // Night: outside the dorm door on the school's steps (either side of the doors' way), the gate, the courtyard
                    return new (string, System.Func<CampusSchedule, Vector3>, int, Vector3, int, Vector3)[]
                    {
                        ("front", c => c.dormAnchor, 1031, new Vector3(-5.5f, 0f, 3.5f), 1032, new Vector3(-3.5f, 0f, 4.0f)), // Kaho, Sayaka
                        ("front", c => c.dormAnchor, 1051, new Vector3(2.5f, 0f, 4.0f), 1052, new Vector3(4.5f, 0f, 3.5f)),   // Izumi, Ceras
                        ("gate", _ => GateEast, 1041, Vector3.zero, 1042, new Vector3(-2.1f, 0f, 0.6f)),                       // Ginko, Kosuzu
                        ("courtyard", _ => CourtyardNorth, 1033, Vector3.zero, 1043, new Vector3(1.8f, 0f, -1.2f)),            // Rurino, Hime
                    };
            }
        }

        /// <summary>Where member `cid` goes in `slot`, facing her partner there.</summary>
        public Spot TargetFor(int cid, DaySlot slot)
        {
            foreach (var p in PairsOf(slot))
            {
                if (cid != p.a && cid != p.b) continue;
                var at = p.at(this);
                var mine = at + (cid == p.a ? p.offA : p.offB);
                var hers = at + (cid == p.a ? p.offB : p.offA);
                var d = hers - mine;
                return new Spot { position = mine, yaw = Mathf.Atan2(d.x, d.z) * Mathf.Rad2Deg, zone = p.zone };
            }
            // Fallback for any unexpected character id: main gate west.
            return new Spot { position = GateWest, yaw = -180f, zone = "gate" };
        }

        /// <summary>The partner `cid` is scheduled to meet in `slot` (0 if none).</summary>
        public int PartnerOf(int cid, DaySlot slot)
        {
            foreach (var p in PairsOf(slot))
            {
                if (cid == p.a) return p.b;
                if (cid == p.b) return p.a;
            }
            return 0;
        }

        /// <summary>
        /// The campus place a point is at (make_campus_npcs.py PLACES): the nearest of the places' points within
        /// PlaceReach, or null. The school's steps by the dorm door count as the school front (校舎前).
        /// </summary>
        public string PlaceAt(Vector3 p)
        {
            string best = null;
            float bestD = PlaceReach;
            void Try(string zone, Vector3 q)
            {
                float d = Vector2.Distance(new Vector2(p.x, p.z), new Vector2(q.x, q.z));
                if (d < bestD) { bestD = d; best = zone; }
            }
            Try("gate", GateWest); Try("gate", GateEast);
            Try("front", FrontWest); Try("front", FrontEast); Try("front", dormAnchor);
            Try("courtyard", CourtyardCenter); Try("courtyard", CourtyardSouth); Try("courtyard", CourtyardNorth);
            Try("hall2", Hall2Spot); Try("hall2", Hall2North);
            Try("gym", GymSpot);
            Try("cafeteria", cafeteriaAnchor);
            return best;
        }

        /// <summary>Every member's spot in each slot, in order (for measuring the trips between them).</summary>
        public static readonly int[] Members = { 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052 };
    }
}
