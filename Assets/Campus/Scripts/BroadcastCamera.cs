using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// The broadcast's camera (M17c, #66): which camera the stream's switcher had on air, and where it was, from the
    /// recording's camera.json (hasu-web-reader's alst_export.py --items; Unity world space, on the show's clock) and its
    /// index.json `cameras` (the director cameras the stream created), as the browser's src/live/broadcastCamera.ts reads
    /// them. SwitcherPacket.ProgramPassCameraType (5.1.0 dump.cs CameraType): 1 FixedCamera (matched by its Index; its
    /// viewSize the vertical field of view, FixedCamera.ConvertPhysicalCameraParamsIfNeeded), 3 VirtualCamera (its moving
    /// camera, 30 Hz samples, interpolated between samples under 0.2 s apart; its fov a byte in degrees, else 40), 4 CameraMan
    /// (MoveHandyCameraPacket: position, rotation, fov), 10 Timeline (the song timeline's own camera: SongCamera). The others
    /// aren't ported here: 2 Target (the idol camera following a member, which the browser plays with idolCamera.ts's
    /// BroadcastTargetCamera), 11 LookAt ...; while one is on air the view holds the pose it drew last, as the browser's
    /// does for the types it lacks. Of the local recordings only Bloom Garden Party's has a
    /// camera.json, and during its songs the switcher shows only the song cameras and fixed cameras (a few seconds at each
    /// song's start and end).
    /// </summary>
    public sealed class BroadcastCamera
    {
        public const int Fixed = 1, Virtual = 3, Cameraman = 4, Timeline = 10;

        public struct Pose
        {
            public Vector3 position;
            public Quaternion rotation;
            /// <summary>Vertical, degrees.</summary>
            public float fov;
        }

        readonly List<(double t, int type, int id)> switches = new List<(double, int, int)>();
        readonly List<(double t, Pose pose)> cameraman = new List<(double, Pose)>();
        readonly List<(double t, Vector3 p, Quaternion q)> moving = new List<(double, Vector3, Quaternion)>();
        readonly List<(double t, float fov)> movingFov = new List<(double, float)>();
        readonly Dictionary<int, (string name, Pose pose)> fixedCameras = new Dictionary<int, (string, Pose)>();

        public int Switches => switches.Count;
        public int FixedCameras => fixedCameras.Count;

        /// <summary>A recording's broadcast camera from the local store, or null where it has no camera.json.</summary>
        public static BroadcastCamera Load(LiveRecording recording)
        {
            var file = Path.Combine(recording.Directory, "camera.json");
            if (!File.Exists(file)) return null;
            var b = new BroadcastCamera();
            var json = JObject.Parse(File.ReadAllText(file));
            foreach (var r in json["switch"] ?? new JArray()) b.switches.Add(((double)r[0], (int)r[1], (int)r[2]));
            foreach (var r in json["cameraman"] ?? new JArray())
                b.cameraman.Add(((double)r[0], new Pose
                {
                    position = new Vector3((float)r[1], (float)r[2], (float)r[3]),
                    rotation = new Quaternion((float)r[4], (float)r[5], (float)r[6], (float)r[7]), fov = (float)r[8],
                }));
            foreach (var r in json["virtual"] ?? new JArray())
                b.moving.Add(((double)r[0], new Vector3((float)r[1], (float)r[2], (float)r[3]), new Quaternion((float)r[4], (float)r[5], (float)r[6], (float)r[7])));
            foreach (var r in json["virtualFov"] ?? new JArray()) b.movingFov.Add(((double)r[0], (float)r[1]));
            var index = JObject.Parse(File.ReadAllText(Path.Combine(recording.Directory, "index.json")));
            foreach (var c in index["cameras"] ?? new JArray())
            {
                var p = c["position"];
                var e = c["euler"];
                b.fixedCameras[(int)c["index"]] = ((string)c["name"], new Pose
                {
                    position = new Vector3((float)p[0], (float)p[1], (float)p[2]),
                    rotation = Quaternion.Euler((float)e[0], (float)e[1], (float)e[2]), fov = (float)c["fov"],
                });
            }
            return b;
        }

        /// <summary>Index of the last row at or before t (rows sorted by time), or -1.</summary>
        static int RowAt<T>(List<T> rows, System.Func<T, double> time, double t)
        {
            int lo = 0, hi = rows.Count - 1, found = -1;
            while (lo <= hi)
            {
                int mid = (lo + hi) >> 1;
                if (time(rows[mid]) <= t) { found = mid; lo = mid + 1; }
                else hi = mid - 1;
            }
            return found;
        }

        /// <summary>The switcher's program camera at show time t (its CameraType and id), or null before its first state.</summary>
        public (int type, int id)? Program(double t)
        {
            int s = RowAt(switches, r => r.t, t);
            return s < 0 ? ((int, int)?)null : (switches[s].type, switches[s].id);
        }

        /// <summary>The name of a fixed camera by its Index, or null.</summary>
        public string FixedName(int index) => fixedCameras.TryGetValue(index, out var c) ? c.name : null;

        /// <summary>The program camera's pose at t, or null while it's the song's own (Timeline) or a type not ported.</summary>
        public Pose? PoseAt(double t)
        {
            var program = Program(t);
            if (program == null) return null;
            var (type, id) = program.Value;
            if (type == Fixed) return fixedCameras.TryGetValue(id, out var f) ? f.pose : (Pose?)null;
            if (type == Cameraman)
            {
                int i = RowAt(cameraman, r => r.t, t);
                return i < 0 ? (Pose?)null : cameraman[i].pose;
            }
            if (type == Virtual)
            {
                int i = RowAt(moving, r => r.t, t);
                if (i < 0) return null;
                var a = moving[i];
                var b = i + 1 < moving.Count ? moving[i + 1] : a;
                float k = i + 1 < moving.Count && b.t - a.t < 0.2 ? (float)((t - a.t) / (b.t - a.t)) : 0;
                int fi = RowAt(movingFov, r => r.t, t);
                return new Pose { position = Vector3.LerpUnclamped(a.p, b.p, k), rotation = Quaternion.SlerpUnclamped(a.q, b.q, k), fov = fi >= 0 ? movingFov[fi].fov : 40 };
            }
            return null;
        }
    }
}
