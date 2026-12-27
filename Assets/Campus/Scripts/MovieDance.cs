using System;
using System.Collections;
using System.IO;
using System.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;
using static UnityEngine.Mathf;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>
    /// A movie song's dance, fitted offline from the supplied film (M18; HikariDance for any song): tools/movie/fit.py's
    /// HSD2 or HSD3 track (HSD2 and each member's limb lengths as the film draws them), one row of 34 channels per member and frame (x, z, yaw, 22 muscles, shown, both feet's x, z, lift and
    /// yaw) and four corrections for the performers' camera, played on the song's film-frame clock. The performers are
    /// drawn by their own camera over the set's (CameraStack), so each can match the film where it cheats their size
    /// against the set. Each member stands on the floor under her (the deck, a runway, the stairs or the gallery). The
    /// track stays local, as the film it comes from.
    /// </summary>
    sealed class MovieDance : IDisposable
    {
        public const int Layer = 27;
        const int Channels = 34;
        /// <summary>
        /// Camera values per frame. HSD2: right, up, log focal and forward, for the whole picture. HSD3: right, up and
        /// log focal for the whole picture (the fit's per-frame correction, so the members stay on the deck as the set
        /// shows it), then right, up and forward for the members' camera alone (where the film cheats their size).
        /// </summary>
        const int Hsd2Camera = 4, Hsd3Camera = 6;
        readonly int cameraChannels;
        /// <summary>HSD3's lengths per member: torso, upper arm, forearm, thigh and shin against her avatar's.</summary>
        const int Limbs = 5;
        /// <summary>A foot's floor may differ from her mark's by one stair rise (StageScenery: 0.18 m), and no more.</summary>
        const float Step = 0.2f;

        /// <summary>What a song's dance plays against.</summary>
        public sealed class Song
        {
            public string Name;
            /// <summary>Series costume ids (3d_costume_*) in the fit's cast order.</summary>
            public string[] Outfits;
            public int Frames;
            /// <summary>Song time (s) of song frame n, and whether frame n starts a take.</summary>
            public Func<int, float> Seconds;
            public Func<int, bool> IsCut;
            /// <summary>The floor's height under a point of the stage's space, and how far above it the set's camera keeps.</summary>
            public Func<Vector3, float> FloorUnder;
            public float Clearance = 0.12f;
        }

        public bool Ready { get; private set; }
        public int Count { get; private set; }
        readonly Song song;
        readonly Dancer[] cast;
        readonly float[] samples, limbs;
        readonly int stride;
        readonly Transform root;
        readonly Scene scene;
        bool disposed;
        // The performers' own camera, drawn over the set's (CameraStack): the set keeps the film-matched keys, and the
        // track's corrections move only this one.
        Camera castCamera, setCamera;
        public Camera CastCamera => castCamera;
        // FloorUnder raycasts every platform; the floors don't move, so heights are kept per centimetre (a stair's edge
        // stays within one).
        readonly System.Collections.Generic.Dictionary<(int, int), float> floors = new System.Collections.Generic.Dictionary<(int, int), float>();
        Light characterLight;
        int lightMask, lightLayer;

        public float End => song.Seconds(song.Frames - 1) + 1001f / 24000;

        public static MovieDance Open(Transform stage, string path, Song song)
        {
            if (!File.Exists(path)) return null;
            try
            {
                long size = new FileInfo(path).Length;
                var bytes = File.ReadAllBytes(path);
                string header = bytes.Length >= 4 ? System.Text.Encoding.ASCII.GetString(bytes, 0, 4) : "";
                bool scaled = header == "HSD3";
                int camera = scaled ? Hsd3Camera : Hsd2Camera;
                long frames = (long)song.Frames * (Channels * song.Outfits.Length + camera) * 4;
                long lengths = scaled ? song.Outfits.Length * Limbs * 4 : 0;
                if (bytes.Length != size || size != 4 + frames + lengths || (!scaled && header != "HSD2"))
                    throw new IOException("Bad track header or length");
                int count = (int)(frames / 4);
                var data = new float[count];
                Buffer.BlockCopy(bytes, 4, data, 0, count * 4);
                foreach (float x in data)
                    if (!(x >= -3600 && x <= 3600)) throw new IOException("Invalid pose");
                var limbs = new float[song.Outfits.Length * Limbs];
                for (int i = 0; i < limbs.Length; i++) limbs[i] = 1;
                if (scaled) Buffer.BlockCopy(bytes, 4 + (int)frames, limbs, 0, limbs.Length * 4);
                foreach (float x in limbs)
                    if (!(x >= 0.5f && x <= 1.5f)) throw new IOException("Invalid limb length");
                return new MovieDance(stage, data, limbs, scaled ? Hsd3Camera : Hsd2Camera, song);
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                Debug.LogWarning($"[campus] {song.Name} dance unavailable: " + e.Message);
                return null;
            }
        }

        MovieDance(Transform stage, float[] data, float[] limbs, int cameraChannels, Song song)
        {
            this.song = song;
            this.cameraChannels = cameraChannels;
            samples = data;
            this.limbs = limbs;
            stride = data.Length / song.Frames;
            cast = new Dancer[song.Outfits.Length];
            // Scene ownership balances partial bundle loads on Esc, including
            // shared dependencies with the player and the roaming members.
            scene = SceneManager.CreateScene(song.Name + " " + Guid.NewGuid().ToString("N"));
            root = new GameObject(song.Name + " cast").transform;
            SceneManager.MoveGameObjectToScene(root.gameObject, scene);
            root.SetPositionAndRotation(stage.position, stage.rotation);
            root.gameObject.SetActive(false);
        }

        public IEnumerator Load()
        {
            for (int i = 0; i < song.Outfits.Length; i++)
            {
                string id = "3d_costume_" + song.Outfits[i];
                AssetBundle costume = null;
                yield return BundleStore.LoadGroup(id, b => costume = b, scene);
                try
                {
                    var prefab = Prefab(costume);
                    if (!prefab) throw new IOException("Missing " + id);
                    cast[i] = new Dancer(id, Object.Instantiate(prefab, root, false), song.Name,
                        new ArraySegment<float>(limbs, i * Limbs, Limbs));
                    Count++;
                }
                catch (Exception e)
                {
                    Debug.LogWarning($"[campus] {song.Name} cast unavailable: " + e);
                    Dispose();
                    break;
                }
            }
            if (!disposed)
            {
                // ChLight normally illuminates just layer 21. The field camera
                // omits the campus, so include the performers explicitly.
                characterLight = Object.FindObjectsOfType<Light>()
                    .FirstOrDefault(l => l.type == LightType.Directional && l.name == "ChLight");
                if (characterLight)
                {
                    lightLayer = characterLight.gameObject.layer;
                    characterLight.gameObject.layer = Layer;
                    lightMask = characterLight.cullingMask;
                    characterLight.cullingMask |= 1 << Layer;
                }
            }
            Ready = true;
        }

        static GameObject Prefab(AssetBundle bundle) => !bundle ? null : bundle.GetAllAssetNames()
            .Select(path => bundle.LoadAsset<GameObject>(path)).FirstOrDefault(g => g);

        float Floor(Vector3 local)
        {
            var cell = (RoundToInt(local.x * 100), RoundToInt(local.z * 100));
            if (!floors.TryGetValue(cell, out float top)) floors[cell] = top = song.FloorUnder(new Vector3(cell.Item1 / 100f, 0, cell.Item2 / 100f));
            return top;
        }

        /// <summary>The song frame showing at this song time.</summary>
        public int FrameAt(float seconds)
        {
            int n = Clamp(FloorToInt((seconds - song.Seconds(0)) * (24000f / 1001)), 0, song.Frames - 1);
            while (n + 1 < song.Frames && seconds >= song.Seconds(n + 1)) n++;
            while (n > 0 && seconds < song.Seconds(n)) n--;
            return n;
        }

        public void Draw(float seconds, Camera camera)
        {
            if (!Ready || disposed) return;
            root.gameObject.SetActive(seconds < End);
            if (seconds >= End) return;
            int n = FrameAt(seconds);
            int next = Min(n + 1, song.Frames - 1);
            float u = next == n || song.IsCut(next) ? 0 : InverseLerp(song.Seconds(n), song.Seconds(next), seconds);
            if (!castCamera)
            {
                setCamera = camera;
                castCamera = CameraStack.AddOverlay(camera, song.Name + " cast camera", Layer);
                SceneManager.MoveGameObjectToScene(castCamera.gameObject, scene);
            }
            int last = stride - cameraChannels;
            float CameraValue(int i) => Lerp(samples[n * stride + last + i], samples[next * stride + last + i], u);
            // The whole picture's correction, on this frame's freshly sampled shot: the set and the members together.
            var whole = camera.transform.rotation *
                new Vector3(CameraValue(0), CameraValue(1), cameraChannels == Hsd2Camera ? CameraValue(3) : 0);
            var eye = root.InverseTransformPoint(camera.transform.position + whole);
            eye.y = Max(eye.y, Floor(eye) + song.Clearance);
            camera.transform.position = root.TransformPoint(eye);
            float focalRatio = Exp(Clamp(CameraValue(2), -0.7f, 0.7f));
            camera.fieldOfView = Min(100, 2 * Rad2Deg * Atan(Tan(camera.fieldOfView * Deg2Rad / 2) / focalRatio));
            // The members' camera: the same, moved where the film cheats their size against the set (HSD3).
            var cheat = cameraChannels == Hsd3Camera
                ? camera.transform.rotation * new Vector3(CameraValue(3), CameraValue(4), CameraValue(5)) : Vector3.zero;
            castCamera.transform.SetPositionAndRotation(camera.transform.position + cheat, camera.transform.rotation);
            castCamera.fieldOfView = camera.fieldOfView;
            castCamera.nearClipPlane = camera.nearClipPlane;
            castCamera.farClipPlane = camera.farClipPlane;
            for (int i = 0; i < cast.Length; i++)
                cast[i].Draw(samples, n * stride + i * Channels, next * stride + i * Channels, u, seconds, Floor);
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            if (characterLight)
            {
                characterLight.cullingMask = lightMask;
                characterLight.gameObject.layer = lightLayer;
            }
            if (castCamera) CameraStack.Remove(setCamera, castCamera, Layer);
            castCamera = null;
            foreach (var dancer in cast) dancer?.Dispose();
            Count = 0;
            if (root) root.gameObject.SetActive(false);
            if (scene.IsValid() && scene.isLoaded) SceneManager.UnloadSceneAsync(scene);
        }

        // A stance is authored in stage space. The body pose comes from
        // Unity first, then the two thigh/shin chains reach the ankle marks
        // using the lengths and bind rotations of this particular costume.
        sealed class Leg
        {
            readonly Transform thigh, knee, ankle;
            readonly Quaternion bind;
            readonly float upper, lower, height;
            Vector3 target, forward;
            Quaternion rotation;

            public Leg(Animator body, Transform model, bool left, float sole)
            {
                thigh = body.GetBoneTransform(left ? HumanBodyBones.LeftUpperLeg : HumanBodyBones.RightUpperLeg);
                knee = body.GetBoneTransform(left ? HumanBodyBones.LeftLowerLeg : HumanBodyBones.RightLowerLeg);
                ankle = body.GetBoneTransform(left ? HumanBodyBones.LeftFoot : HumanBodyBones.RightFoot);
                upper = Vector3.Distance(thigh.position, knee.position);
                lower = Vector3.Distance(knee.position, ankle.position);
                height = sole;
                bind = Quaternion.Inverse(model.rotation) * ankle.rotation;
            }

            public float Reach(Transform stage, float x, float z, float lift, float yaw, float floor)
            {
                target = stage.TransformPoint(x, floor + height + lift, z);
                var facing = stage.rotation * Quaternion.Euler(0, yaw, 0);
                rotation = facing * bind;
                forward = facing * Vector3.forward;
                var delta = thigh.position - target;
                float reach = upper + lower - 0.0005f;
                return Sqrt(Max(0, reach * reach - delta.x * delta.x - delta.z * delta.z)) - delta.y;
            }

            public void Plant()
            {
                var line = target - thigh.position;
                float length = Max(line.magnitude, 0.001f);
                var axis = line / length;
                float along = (upper * upper - lower * lower + length * length) / (2 * length);
                float bend = Sqrt(Max(0, upper * upper - along * along));
                // Bend where the posed knee already points (the fitted leg's own turn), else forward.
                var posed = Vector3.ProjectOnPlane(knee.position - thigh.position, axis);
                var pole = (posed.sqrMagnitude > 1e-6f ? posed : Vector3.ProjectOnPlane(forward, axis)).normalized;
                var toKnee = axis * along + pole * bend;
                thigh.rotation = Quaternion.FromToRotation(knee.position - thigh.position, toKnee) * thigh.rotation;
                knee.rotation = Quaternion.FromToRotation(ankle.position - knee.position, target - knee.position) * knee.rotation;
                ankle.rotation = rotation;
            }
        }

        sealed class Dancer : IDisposable
        {
            readonly Transform model, hips, footL, footR;
            readonly float sole;
            readonly Leg left, right;
            readonly HumanPoseHandler handler;
            HumanPose pose;
            readonly FaceBones faceBones;
            readonly SubBones helpers;
            readonly FaceRig face;
            readonly FaceRig.BlinkTiming? blink;
            readonly int normal, smile, cid;
            readonly float[] mouth = new float[6];
            readonly System.Collections.Generic.List<(Transform bone, Vector3 at)> lengthened =
                new System.Collections.Generic.List<(Transform, Vector3)>();

            public Dancer(string costume, GameObject go, string songName, ArraySegment<float> lengths)
            {
                cid = CampusBootstrap.CharacterOf(costume);
                model = go.transform;
                go.name = songName + " " + cid;
                var animators = go.GetComponentsInChildren<Animator>(true);
                var body = animators.First(a => a.avatar && a.avatar.isHuman);
                foreach (var a in animators) { a.fireEvents = false; a.enabled = false; }
                hips = body.GetBoneTransform(HumanBodyBones.Hips);
                footL = body.GetBoneTransform(HumanBodyBones.LeftFoot);
                footR = body.GetBoneTransform(HumanBodyBones.RightFoot);
                // (before lengthening: a longer shin doesn't raise the ankle over her sole; tools/movie/fit.py plants
                // the same height, MemberSpans's)
                sole = model.InverseTransformPoint(footL.position).y;
                Lengthen(body, lengths);
                left = new Leg(body, model, true, sole);
                right = new Leg(body, model, false, sole);
                helpers = SubBones.Create(go);
                faceBones = FaceBones.Create(go, body);
                face = FaceRig.Load(costume, go);
                blink = FaceRig.LoadBlinkTiming(cid);
                normal = face?.SlotOf(cid == 1043 ? "expression_normal-02" : "expression_normal") ?? 0;
                smile = face?.SlotOf(cid == 1052 ? "expression_smile-01" : "expression_smile") ?? 0;
                foreach (var r in go.GetComponentsInChildren<Renderer>(true))
                {
                    r.gameObject.layer = Layer;
                    if (r is SkinnedMeshRenderer skin) skin.updateWhenOffscreen = true;
                }
                handler = new HumanPoseHandler(body.avatar, body.transform);
                handler.GetHumanPose(ref pose);
                pose.bodyRotation = Quaternion.identity;
                pose.bodyPosition = Vector3.up;
            }

            /// <summary>
            /// Her limbs at the film's lengths (the user, 2026-12-26), for the song only: each bone's child moved along it.
            /// The torso's links from the hips up to the head and the upper arms scale together, so everything above
            /// the hips keeps its shape; the eyes stay in the head. Posing puts the avatar's own lengths back, so Draw
            /// restores these after each pose.
            /// </summary>
            void Lengthen(Animator body, ArraySegment<float> f)
            {
                void Scale(float by, params HumanBodyBones[] bones)
                {
                    foreach (var b in bones)
                    {
                        var t = body.GetBoneTransform(b);
                        if (!t || Mathf.Approximately(by, 1)) continue;
                        t.localPosition *= by;
                        lengthened.Add((t, t.localPosition));
                    }
                }
                Scale(f.Array[f.Offset], HumanBodyBones.Spine, HumanBodyBones.Chest, HumanBodyBones.UpperChest,
                    HumanBodyBones.Neck, HumanBodyBones.Head, HumanBodyBones.LeftShoulder, HumanBodyBones.RightShoulder,
                    HumanBodyBones.LeftUpperArm, HumanBodyBones.RightUpperArm);
                Scale(f.Array[f.Offset + 1], HumanBodyBones.LeftLowerArm, HumanBodyBones.RightLowerArm);
                Scale(f.Array[f.Offset + 2], HumanBodyBones.LeftHand, HumanBodyBones.RightHand);
                Scale(f.Array[f.Offset + 3], HumanBodyBones.LeftLowerLeg, HumanBodyBones.RightLowerLeg);
                Scale(f.Array[f.Offset + 4], HumanBodyBones.LeftFoot, HumanBodyBones.RightFoot);
            }

            public void Draw(float[] track, int p, int q, float u, float seconds, Func<Vector3, float> floorUnder)
            {
                bool visible = track[p + 25] > 0;
                model.gameObject.SetActive(visible);
                if (!visible) return;
                if (track[q + 25] == 0) u = 0;
                float Value(int i) => Lerp(track[p + i], track[q + i], u);
                model.localRotation = Quaternion.Euler(0, Value(2), 0);
                model.localPosition = Vector3.zero;
                var m = pose.muscles;
                // The same HumanTrait muscle groups used in the calibration.
                for (int side = 0; side < 2; side++)
                {
                    int arm = side == 0 ? 39 : 48;
                    int leg = side == 0 ? 21 : 29;
                    for (int k = 0; k < 4; k++)
                    {
                        m[arm + k] = Value(3 + side * 4 + k);
                        m[leg + k] = Value(11 + side * 4 + k);
                    }
                    m[arm - 2] = Max(0, m[arm] - 0.25f) * 0.43f;
                    m[arm - 1] = m[arm + 1] * 0.17f;
                    m[leg + 5] = (1 - m[leg + 3]) * -0.35f;
                }
                for (int k = 0; k < 3; k++)
                {
                    m[k] = m[k + 3] = Value(19 + k);
                    m[k + 6] = m[k] * 0.5f;
                    m[k + 12] = Value(22 + k);
                }
                // Both hands relaxed (Hikari's resting fingers): no microphone to hold.
                foreach (int j in new[] { 59, 63, 67, 71, 79, 83, 87, 91 })
                    m[j] = m[j + 2] = m[j + 3] = 0.68f;
                handler.SetHumanPose(ref pose);
                foreach (var (bone, at) in lengthened) bone.localPosition = at;
                var h = model.parent.InverseTransformPoint(hips.position);
                float lowest = Min(model.parent.InverseTransformPoint(footL.position).y,
                    model.parent.InverseTransformPoint(footR.position).y);
                float x = Value(0), z = Value(1), floor = floorUnder(new Vector3(x, 0, z));
                model.localPosition = new Vector3(x - h.x, sole - lowest + floor, z - h.z);
                // A foot stands on her floor, or on a stair step next to it: a mark by an edge doesn't drop a foot to
                // the field below. A straight leg cannot reach sideways at full extension: lower the pelvis only as
                // far as the more extended leg needs.
                float Foot(float fx, float fz)
                {
                    float under = floorUnder(new Vector3(fx, 0, fz));
                    return Abs(under - floor) <= Step ? under : floor;
                }
                float lx = Value(26), lz = Value(27), rx = Value(30), rz = Value(31);
                float a = left.Reach(model.parent, lx, lz, Value(28), Value(29), Foot(lx, lz));
                float b = right.Reach(model.parent, rx, rz, Value(32), Value(33), Foot(rx, rz));
                model.localPosition += Vector3.up * Min(0, Min(a, b));
                left.Plant();
                right.Plant();
                helpers?.Update();
                faceBones?.Copy();
                if (face == null) return;
                float close = blink.HasValue ? FaceRig.StoryBlinkAt(blink.Value, seconds + cid * 0.13) : 0;
                // No microphone to open the mouth by, and no timing for the vocals: Hikari's singing smile throughout,
                // the mouth closed.
                mouth[0] = 0;
                mouth[5] = 1;
                face.Apply(smile, normal, 0.74f, mouth, close);
            }

            public void Dispose() => handler.Dispose();
        }
    }
}
