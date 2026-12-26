using System.Collections;
using System.Globalization;
using System.IO;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

public class CampusDanceTest : CampusPlayModeTest
{
    static readonly string Work = Path.GetFullPath(Path.Combine("Local", "hikari-fit"));

    // The data is specific to this avatar. Export only on request and always
    // under Local/. Use the same HumanPose channels as HikariDance.Dancer.
    [UnityTest, Timeout(180000)]
    public IEnumerator Calibration()
    {
        LogAssert.ignoreFailingMessages = true;
        const string costume = "3d_costume_3033103110";
        AssetBundle bundle = null;
        yield return BundleStore.LoadGroup(costume, b => bundle = b);
        Assert.IsNotNull(bundle);
        var prefab = bundle.GetAllAssetNames().Select(n => bundle.LoadAsset<GameObject>(n)).First(g => g);
        var instance = Object.Instantiate(prefab);
        var animators = instance.GetComponentsInChildren<Animator>(true);
        foreach (var a in animators) { a.fireEvents = false; a.enabled = false; }
        var body = animators.First(a => a.avatar && a.avatar.isHuman);
        using (var handler = new HumanPoseHandler(body.avatar, body.transform))
        {
            var pose = new HumanPose();
            handler.GetHumanPose(ref pose);
            Assert.AreEqual(HumanTrait.MuscleCount, pose.muscles.Length);
            Assert.AreEqual("Left Arm Down-Up", HumanTrait.MuscleName[39]);
            var hand = body.GetBoneTransform(HumanBodyBones.LeftHand);
            float y = hand.position.y;
            pose.muscles[39] = 1;
            handler.SetHumanPose(ref pose);
            Assert.Greater(hand.position.y - y, 0.25f);
            if (System.Environment.GetEnvironmentVariable("HIKARI_CALIBRATE") == "1")
            {
                Directory.CreateDirectory(Work);
                SampleRig(body, handler, pose);
                SampleCamera();
            }
        }
        Object.Destroy(instance);
        yield return null;
        BundleStore.Release(costume);
    }

    static void SampleRig(Animator body, HumanPoseHandler handler, HumanPose pose)
    {
        var bones = new[] {
            HumanBodyBones.Hips, HumanBodyBones.LeftUpperLeg, HumanBodyBones.LeftLowerLeg, HumanBodyBones.LeftFoot,
            HumanBodyBones.Spine, HumanBodyBones.UpperChest, HumanBodyBones.Neck, HumanBodyBones.Head,
            HumanBodyBones.LeftShoulder, HumanBodyBones.LeftUpperArm, HumanBodyBones.LeftLowerArm,
            HumanBodyBones.LeftHand, HumanBodyBones.LeftIndexProximal, HumanBodyBones.LeftEye,
            HumanBodyBones.LeftToes, HumanBodyBones.RightEye
        }.Select(body.GetBoneTransform).ToArray();
        pose.bodyRotation = Quaternion.identity;
        pose.bodyPosition = Vector3.up;
        var m = pose.muscles;
        System.Array.Clear(m, 0, 55);
        var ranges = new (int index, float lo, float hi)[] {
            (39,-1,1), (40,-0.28f,1), (41,-1,1), (42,-0.85f,1), (43,-0.8f,0.8f),
            (21,0.19f,0.92f), (22,-0.18f,0.78f), (23,-0.5f,0.5f), (24,-0.23f,1),
            (0,-0.6f,0.6f), (1,-0.6f,0.6f), (2,-0.6f,0.6f),
            (12,-0.8f,0.8f), (13,-0.8f,0.8f), (14,-0.8f,0.8f)
        };
        var rng = new System.Random(38);
        using var output = new BinaryWriter(File.Create(Path.Combine(Work, "calibration.bin")));
        for (int i = 0; i < 33000; i++)
        {
            foreach (var (j, lo, hi) in ranges)
            {
                m[j] = Mathf.Lerp(lo, hi, (float)rng.NextDouble());
                output.Write(m[j]);
            }
            m[37] = Mathf.Max(0, m[39] - 0.25f) * 0.43f;
            m[38] = m[40] * 0.17f;
            for (int j = 0; j < 3; j++)
            {
                m[j + 3] = m[j];
                m[j + 6] = m[j] * 0.5f;
            }
            handler.SetHumanPose(ref pose);
            foreach (var bone in bones)
            {
                var pos = bone ? bone.position : Vector3.zero;
                output.Write(pos.x);
                output.Write(pos.y);
                output.Write(pos.z);
            }
        }
    }

    static void SampleCamera()
    {
        var origin = new GameObject("Hikari calibration origin");
        var camera = new GameObject("Hikari calibration camera").AddComponent<Camera>();
        camera.enabled = false;
        camera.aspect = 16f / 9;
        using var output = new StreamWriter(Path.Combine(Work, "camera.txt"));
        for (int i = 0; i < 2772; i++)
        {
            float time = HikariCamera.Seconds(i);
            HikariCamera.Sample(time, false).Apply(camera, origin.transform, 0, 0, 0);
            var p = camera.transform.position;
            var r = camera.transform.eulerAngles;
            output.WriteLine(string.Format(CultureInfo.InvariantCulture, "{0} {1} {2} {3} {4} {5} {6} {7} {8}",
                i, time, p.x, p.y, p.z, r.x, r.y, r.z, camera.fieldOfView));
        }
        Object.Destroy(camera.gameObject);
        Object.Destroy(origin);
    }

    sealed class Song : IPerformanceTrack
    {
        public float time;
        public (float position, float length) Read() => (time, 288.146667f);
        public void Dispose() { }
    }

    // A pan across eight held marks. The bodies shift their weight and
    // raise an arm; the right ankle then lifts, travels and lands.
    static string Fixture()
    {
        const int stride = 8 * 34 + 4;
        var data = new float[2772 * stride];
        for (int i = 0; i < 2772; i++)
        for (int j = 0; j < 8; j++)
        {
            int p = i * stride + j * 34;
            data[p] = (j % 4 - 1.5f) * 1.3f;
            data[p + 1] = j / 4 - 0.5f;
            data[p + 2] = 180;
            data[p + 3] = data[p + 7] = i < 370 ? -0.7f : 0.7f;
            data[p + 4] = data[p + 8] = 0.25f;
            data[p + 6] = data[p + 10] = data[p + 14] = data[p + 18] = 1;
            data[p + 11] = data[p + 15] = 0.6f;
            data[p + 25] = 1;
            float move = Mathf.InverseLerp(365, 390, i);
            float step = Mathf.InverseLerp(390, 396, i);
            data[p + 26] = data[p] + 0.16f;
            data[p + 27] = data[p + 1];
            data[p + 29] = 172;
            data[p + 30] = data[p] - 0.16f - 0.10f * step;
            data[p + 31] = data[p + 1];
            data[p + 32] = 0.09f * Mathf.Sin(Mathf.PI * step);
            data[p + 33] = 188;
            data[p] += 0.035f * Mathf.Sin(Mathf.PI * move);
            data[i * stride + 8 * 34] = 0.4f * move;
        }
        string path = Path.Combine(BundleStore.OutDir, "dance-test.bin");
        using var stream = new BinaryWriter(File.Create(path));
        stream.Write("HSD2".ToCharArray());
        foreach (float v in data) stream.Write(v);
        return path;
    }

    // Optional second pass for tools/hikari/refine.py. Export what the
    // real rigs did after leg placement, in the same order as the fit.
    static IEnumerator Measure(Camera cam, HikariPerformance show, Transform stage, Song clock)
    {
        cam.aspect = 16f / 9;
        Directory.CreateDirectory(Work);
        var ids = new[] {
            HumanBodyBones.Head, HumanBodyBones.LeftEye, HumanBodyBones.RightEye,
            HumanBodyBones.LeftUpperArm, HumanBodyBones.RightUpperArm,
            HumanBodyBones.LeftLowerArm, HumanBodyBones.RightLowerArm,
            HumanBodyBones.LeftHand, HumanBodyBones.RightHand,
            HumanBodyBones.LeftUpperLeg, HumanBodyBones.RightUpperLeg,
            HumanBodyBones.LeftLowerLeg, HumanBodyBones.RightLowerLeg,
            HumanBodyBones.LeftFoot, HumanBodyBones.RightFoot,
            HumanBodyBones.LeftToes, HumanBodyBones.RightToes, HumanBodyBones.Hips
        };
        var bones = GameObject.Find("Hikari cast").GetComponentsInChildren<Animator>(true)
            .Where(a => a.avatar && a.avatar.isHuman).OrderBy(a => a.transform.parent.name)
            .SelectMany(a => ids.Select(a.GetBoneTransform)).ToArray();
        Assert.AreEqual(ids.Length * 8, bones.Length);
        using var output = new BinaryWriter(File.Create(Path.Combine(Work, "bones.bin")));
        for (int frame = 0; frame < 2772; frame++)
        {
            clock.time = HikariCamera.Seconds(frame);
            yield return null;
            Assert.IsTrue(show.Active);
            foreach (var bone in bones)
            {
                bool visible = bone && bone.gameObject.activeInHierarchy;
                var pos = visible ? stage.InverseTransformPoint(bone.position) : Vector3.zero;
                var screen = visible ? cam.WorldToViewportPoint(bone.position) : Vector3.zero;
                output.Write(pos.x);
                output.Write(pos.y);
                output.Write(pos.z);
                output.Write(screen.x * 768);
                output.Write((1 - screen.y) * 432);
            }
        }
        File.Copy(show.DancePath, Path.Combine(Work, "measured-track.bin"), true);
    }

    [UnityTest, Timeout(600000)]
    public IEnumerator StartAndStop()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        while (boot.state == CampusBootstrap.State.Loading) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        var show = boot.Performance;
        var stage = boot.Hikari.transform;
        boot.Player.PlaceAt(stage.position, stage.eulerAngles.y);
        for (int i = 0; i < 8; i++) yield return null;
        var track = new Song();
        show.OpenTrack = _ => track;
        show.CreditDirectory = null;
        if (System.Environment.GetEnvironmentVariable("HIKARI_MEASURE") == "1")
        {
            Assert.IsTrue(File.Exists(show.DancePath));
            Assert.IsTrue(boot.Interact());
            while (show.Preparing) yield return null;
            Assert.AreEqual(8, show.PerformerCount);
            yield return null;
            yield return Measure(cam, show, stage, track);
            show.Leave();
            for (int i = 0; i < 8; i++) yield return null;
            track.time = 0;
        }
        show.DancePath = Fixture();
        var light = GameObject.Find("ChLight").GetComponent<Light>();
        int originalMask = light.cullingMask, originalLayer = light.gameObject.layer;
        int before = BundleStore.LoadedCount;
        Assert.IsTrue(boot.Interact());
        Assert.IsTrue(show.Preparing);
        show.Leave();
        for (int i = 0; i < 8; i++) yield return null;
        Assert.IsFalse(boot.Busy);
        Assert.AreEqual(before, BundleStore.LoadedCount, "cancel while preparing");
        Assert.IsTrue(boot.Interact());
        while (show.Preparing) yield return null;
        Assert.AreEqual(8, show.PerformerCount);
        track.time = HikariCamera.Seconds(365);
        yield return null;
        var cast = GameObject.Find("Hikari cast");
        Assert.IsNotNull(cast);
        var bodies = cast.GetComponentsInChildren<Animator>()
            .Where(a => a.avatar && a.avatar.isHuman).ToArray();
        Assert.AreEqual(8, bodies.Length);
        var hand = bodies[0].GetBoneTransform(HumanBodyBones.RightHand);
        var at = hand.position;
        var feet = bodies.SelectMany(a => new[] { a.GetBoneTransform(HumanBodyBones.LeftFoot),
            a.GetBoneTransform(HumanBodyBones.RightFoot) }).ToArray();
        var planted = feet.Select(t => t.position).ToArray();
        float imageX = cam.WorldToViewportPoint(planted[0]).x;
        for (int i = 366; i <= 390; i++)
        {
            track.time = HikariCamera.Seconds(i);
            yield return null;
            for (int j = 0; j < feet.Length; j++)
                Assert.Less(Vector3.Distance(planted[j], feet[j].position), 0.001f, $"foot {j} slid at {i}");
        }
        Assert.Greater(Mathf.Abs(cam.WorldToViewportPoint(planted[0]).x - imageX), 0.02f, "camera must pan");
        Assert.Greater(Vector3.Distance(at, hand.position), 0.04f, "the wrist should move");
        foreach (var a in bodies)
        {
            var hip = stage.InverseTransformPoint(a.GetBoneTransform(HumanBodyBones.Hips).position);
            Assert.That(hip.y, Is.InRange(0.4f, 1.15f));
            Assert.Less(new Vector2(hip.x, hip.z).magnitude, 4.5f);
        }
        var liftedHand = hand.position;
        track.time = HikariCamera.Seconds(365);
        yield return null;
        Assert.Greater(Vector3.Distance(liftedHand, hand.position), 0.04f);
        // Jump straight to mid-swing and back. Contacts are sampled by
        // time, so they must not depend on what frame was viewed last.
        track.time = HikariCamera.Seconds(393);
        yield return null;
        Assert.Less(Vector3.Distance(planted[0], feet[0].position), 0.001f);
        Assert.That(feet[1].position.y - planted[1].y, Is.InRange(0.088f, 0.092f));
        track.time = HikariCamera.Seconds(396);
        yield return null;
        Assert.That(Vector3.Distance(planted[1], feet[1].position), Is.InRange(0.098f, 0.102f));
        track.time = HikariCamera.Seconds(378);
        yield return null;
        Assert.Less(Vector3.Distance(planted[1], feet[1].position), 0.001f);
        track.time = 104;
        yield return null;
        var renderer = hand.GetComponentInParent<Animator>().GetComponentInChildren<SkinnedMeshRenderer>();
        Assert.IsNotNull(renderer);
        Assert.AreNotEqual(0, cam.cullingMask & (1 << renderer.gameObject.layer));
        Assert.AreNotEqual(0, light.cullingMask & cam.cullingMask, "character light excluded in the field");
        Shot(cam, "hikari_dancers", 1280, 720);
        track.time = 120;
        yield return null;
        Assert.IsFalse(cast.activeSelf);
        show.Leave();
        for (int i = 0; i < 10; i++) yield return null;
        Assert.IsTrue(cast == null);
        Assert.AreEqual(originalMask, light.cullingMask, "restore campus lighting");
        Assert.AreEqual(originalLayer, light.gameObject.layer);
        Assert.AreEqual(before, BundleStore.LoadedCount, "all performer bundles released");
        Assert.IsTrue(boot.Follow.enabled);
    }
}
