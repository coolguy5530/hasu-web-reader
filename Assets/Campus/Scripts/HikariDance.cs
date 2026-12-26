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
    /// <summary>A local reconstruction of the on-stage section of Hikari. Sample
    /// the humanoid channels on the same clock as HikariCamera. No movie player.</summary>
    sealed class HikariDance : IDisposable
    {
        public const int Layer = 27;
        const int Frames = 2772, LegacyChannels = 26, Channels = 34, CameraChannels = 4;
        readonly int channels, stride;
        public static readonly float End = HikariCamera.Seconds(Frames);
        // Kaho, Sayaka, Rurino, Ginko, Kosuzu, Hime, Izumi and Ceras.
        static readonly string[] Outfits =
        {
            "3033103110", "3033103211", "3033103310", "3033104104",
            "3033104203", "3033104303", "3033105103", "3033105204"
        };

        public bool Ready { get; private set; }
        public int Count { get; private set; }
        readonly Dancer[] cast = new Dancer[Outfits.Length];
        readonly float[] samples;
        readonly Transform root;
        readonly Scene scene;
        bool disposed;
        Light characterLight;
        int lightMask, lightLayer;

        public static HikariDance Open(Transform stage, string path)
        {
            if (!File.Exists(path)) return null;
            try
            {
                long size = new FileInfo(path).Length;
                bool fitted = size == 4 + Frames * (Channels * Outfits.Length + CameraChannels) * 4;
                if (!fitted && size != 4 + Frames * LegacyChannels * Outfits.Length * 4)
                    throw new IOException("Unexpected track length");
                var bytes = File.ReadAllBytes(path);
                if (bytes.Length != size || System.Text.Encoding.ASCII.GetString(bytes, 0, 4) != (fitted ? "HSD2" : "HSD1"))
                    throw new IOException("Bad track header");
                int count = (bytes.Length - 4) / 4;
                var data = new float[count];
                Buffer.BlockCopy(bytes, 4, data, 0, count * 4);
                foreach (float x in data)
                    if (!(x >= -3600 && x <= 3600)) throw new IOException("Invalid pose");
                return new HikariDance(stage, data, fitted);
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                Debug.LogWarning("[campus] Hikari dance unavailable: " + e.Message);
                return null;
            }
        }

        HikariDance(Transform stage, float[] data, bool fitted)
        {
            samples = data;
            channels = fitted ? Channels : LegacyChannels;
            stride = data.Length / Frames;
            // Scene ownership balances partial bundle loads on Esc, including
            // shared dependencies with the player and the roaming members.
            scene = SceneManager.CreateScene("Hikari " + Guid.NewGuid().ToString("N"));
            root = new GameObject("Hikari cast").transform;
            SceneManager.MoveGameObjectToScene(root.gameObject, scene);
            root.SetPositionAndRotation(stage.position, stage.rotation);
            root.gameObject.SetActive(false);
        }

        public IEnumerator Load()
        {
            for (int i = 0; i < Outfits.Length; i++)
            {
                string id = "3d_costume_" + Outfits[i];
                string mic = $"3d_item_00117{CampusBootstrap.CharacterOf(id)}";
                AssetBundle costume = null, item = null;
                yield return BundleStore.LoadGroup(id, b => costume = b, scene);
                if (BundleStore.Has(mic)) yield return BundleStore.LoadGroup(mic, b => item = b, scene);
                try
                {
                    var prefab = Prefab(costume);
                    if (!prefab) throw new IOException("Missing " + id);
                    cast[i] = new Dancer(id, Object.Instantiate(prefab, root, false), Prefab(item));
                    Count++;
                }
                catch (Exception e)
                {
                    Debug.LogWarning("[campus] Hikari cast unavailable: " + e);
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

        public void Draw(float seconds, Camera camera)
        {
            if (!Ready || disposed) return;
            root.gameObject.SetActive(seconds < End);
            if (seconds >= End) return;
            float at = Max(0, (seconds - 0.0026875f) * (24000f / 1001));
            int n = Min(Frames - 1, FloorToInt(at));
            if (n + 1 < Frames && seconds >= HikariCamera.Seconds(n + 1)) n++;
            if (n > 0 && seconds < HikariCamera.Seconds(n)) n--;
            float u = HikariCamera.IsCut(n + 1) ? 0
                : InverseLerp(HikariCamera.Seconds(n), HikariCamera.Seconds(n + 1), seconds);
            int next = Min(n + 1, Frames - 1);
            if (channels == Channels)
            {
                // One correction for the whole image, including the scenery.
                // Apply it to this frame's freshly sampled shot before the dissolve.
                int last = stride - CameraChannels;
                float CameraValue(int i) => Lerp(samples[n * stride + last + i], samples[next * stride + last + i], u);
                var shift = camera.transform.rotation * new Vector3(CameraValue(0), CameraValue(1), CameraValue(3));
                var eye = root.InverseTransformPoint(camera.transform.position + shift);
                eye.y = Max(eye.y, 0.12f);
                camera.transform.position = root.TransformPoint(eye);
                float focalRatio = Exp(Clamp(CameraValue(2), -0.7f, 0.7f));
                camera.fieldOfView = Min(100, 2 * Rad2Deg * Atan(Tan(camera.fieldOfView * Deg2Rad / 2) / focalRatio));
            }
            for (int i = 0; i < cast.Length; i++)
                cast[i].Draw(samples, n * stride + i * channels, next * stride + i * channels, u, seconds, channels == Channels);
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

            public Leg(Animator body, Transform model, bool left)
            {
                thigh = body.GetBoneTransform(left ? HumanBodyBones.LeftUpperLeg : HumanBodyBones.RightUpperLeg);
                knee = body.GetBoneTransform(left ? HumanBodyBones.LeftLowerLeg : HumanBodyBones.RightLowerLeg);
                ankle = body.GetBoneTransform(left ? HumanBodyBones.LeftFoot : HumanBodyBones.RightFoot);
                upper = Vector3.Distance(thigh.position, knee.position);
                lower = Vector3.Distance(knee.position, ankle.position);
                height = model.InverseTransformPoint(ankle.position).y;
                bind = Quaternion.Inverse(model.rotation) * ankle.rotation;
            }

            public float Reach(Transform stage, float x, float z, float lift, float yaw)
            {
                target = stage.TransformPoint(x, height + lift, z);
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
                var pole = Vector3.ProjectOnPlane(forward, axis).normalized;
                var toKnee = axis * along + pole * bend;
                thigh.rotation = Quaternion.FromToRotation(knee.position - thigh.position, toKnee) * thigh.rotation;
                knee.rotation = Quaternion.FromToRotation(ankle.position - knee.position, target - knee.position) * knee.rotation;
                ankle.rotation = rotation;
            }
        }

        sealed class Dancer : IDisposable
        {
            readonly Transform model, hips, footL, footR, hand;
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
            readonly GameObject mic;
            readonly Transform grip;

            public Dancer(string costume, GameObject go, GameObject microphone)
            {
                cid = CampusBootstrap.CharacterOf(costume);
                model = go.transform;
                go.name = "Hikari " + cid;
                var animators = go.GetComponentsInChildren<Animator>(true);
                var body = animators.First(a => a.avatar && a.avatar.isHuman);
                foreach (var a in animators) { a.fireEvents = false; a.enabled = false; }
                hips = body.GetBoneTransform(HumanBodyBones.Hips);
                footL = body.GetBoneTransform(HumanBodyBones.LeftFoot);
                footR = body.GetBoneTransform(HumanBodyBones.RightFoot);
                hand = body.GetBoneTransform(HumanBodyBones.LeftHand);
                sole = model.InverseTransformPoint(footL.position).y;
                left = new Leg(body, model, true);
                right = new Leg(body, model, false);
                helpers = SubBones.Create(go);
                faceBones = FaceBones.Create(go, body);
                face = FaceRig.Load(costume, go);
                blink = FaceRig.LoadBlinkTiming(cid);
                normal = face?.SlotOf(cid == 1043 ? "expression_normal-02" : "expression_normal") ?? 0;
                smile = face?.SlotOf(cid == 1052 ? "expression_smile-01" : "expression_smile") ?? 0;
                if (microphone)
                {
                    grip = new GameObject("LiveMic").transform;
                    grip.SetParent(model, false);
                    mic = Object.Instantiate(microphone, grip, false);
                }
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

            public void Draw(float[] track, int p, int q, float u, float seconds, bool plant)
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
                bool singing = seconds >= 26;
                for (int j = 59; j < 75; j += 4)
                    m[j] = m[j + 2] = m[j + 3] = singing ? -0.14f : 0.68f;
                handler.SetHumanPose(ref pose);
                var h = model.parent.InverseTransformPoint(hips.position);
                float floor = Min(model.parent.InverseTransformPoint(footL.position).y,
                    model.parent.InverseTransformPoint(footR.position).y);
                model.localPosition = new Vector3(Value(0) - h.x, sole - floor, Value(1) - h.z);
                if (plant)
                {
                    // A straight leg cannot reach sideways at full extension.
                    // Lower the pelvis only as far as the more extended leg needs.
                    float a = left.Reach(model.parent, Value(26), Value(27), Value(28), Value(29));
                    float b = right.Reach(model.parent, Value(30), Value(31), Value(32), Value(33));
                    model.localPosition += Vector3.up * Min(0, Min(a, b));
                    left.Plant();
                    right.Plant();
                }
                if (mic)
                {
                    mic.SetActive(singing);
                    grip.SetPositionAndRotation(hand.position, hand.rotation);
                }
                helpers?.Update();
                faceBones?.Copy();
                if (face == null) return;
                float close = blink.HasValue ? FaceRig.StoryBlinkAt(blink.Value, seconds + cid * 0.13) : 0;
                // Open the singing expression as the microphone rises.
                float open = singing ? 0.52f * SmoothStep(0, 1, (hand.position.y - hips.position.y - 0.15f) / 0.22f) : 0;
                mouth[0] = open;
                mouth[5] = 1 - open;
                face.Apply(smile, normal, singing ? 0.74f : 0.42f, mouth, close);
            }

            public void Dispose() => handler.Dispose();
        }
    }
}
