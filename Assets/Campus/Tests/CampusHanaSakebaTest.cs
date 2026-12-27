using System;
using System.Collections;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>
/// M18: Hana Sakeba Yume Kakeru on the field stage. Started from the field in front of the runways, its camera follows
/// the film's takes on a fixed clock (batch Unity draws faster or slower than real time), its curtain closes and opens
/// on the film's cues, and leaving gives the walk its set back. With HANASAKEBA_FILM=1 it draws every film frame of the
/// song into out/clips/hanasakeba-film/ for comparing with the movie (privately: the film stays out of the project).
/// </summary>
public class CampusHanaSakebaTest : CampusPlayModeTest
{
    sealed class Clock : IPerformanceTrack
    {
        public float seconds;
        public (float position, float length) Read() => (seconds, HanaSakebaCamera.Length);
        public void Dispose() { }
    }

    static float Song(double movie) => HanaSakebaCamera.Song(movie);

    [UnityTest, Timeout(1800000)]
    public IEnumerator StartWatchAndLeave()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        var stage = boot.Stage;
        var show = boot.HanaSakeba;
        Assert.IsNotNull(stage, "Run uv run tools/make_manifest.py for the field stage");
        Assert.IsNotNull(show);
        // PR 1's camera as the film's keys have it: the dance's camera corrections are Dance's.
        show.DancePath = null;
        Vector3 At(float x, float y, float z) => stage.transform.TransformPoint(new Vector3(x, y, z));

        // The audience's ground and the decks' reach don't meet: E works the curtain on the decks.
        const float field = -FieldStage.DeckHeight;
        Assert.IsTrue(stage.InAudience(At(0, field, 22)));
        Assert.IsFalse(stage.InAudience(At(0, field, 17)), "by the middle runway's round end");
        Assert.IsFalse(stage.InAudience(At(5.8f, field, 19.6f)), "where CampusFieldStageTest starts");
        Assert.IsFalse(stage.InAudience(At(0, 0, 22)), "in the air");
        for (float z = 14; z <= 28; z += 0.5f)
        for (float x = -16; x <= 16; x += 0.5f)
        {
            var p = At(x, field, z);
            Assert.IsFalse(stage.InAudience(p) && stage.InReach(p), $"both at ({x}, {z})");
        }

        Assert.IsTrue(Physics.Raycast(At(0, 2, 22), Vector3.down, out var hit, 6), "no field in front of the stage");
        boot.Follow.yaw = stage.transform.eulerAngles.y + 180;
        boot.Player.PlaceAt(hit.point, boot.Follow.yaw);
        for (int i = 0; i < 10; i++) yield return null;
        Assert.AreEqual("Start performance", boot.Hud.PromptText);
        var walkSet = stage.Current;

        var clock = new Clock();
        show.OpenTrack = _ => clock;
        var clip = ClipRecorder.Begin("hanasakeba", cam);
        for (int i = 0; i < 20; i++) yield return null;
        boot.KeyDown = k => k == KeyCode.E;
        yield return null;
        boot.KeyDown = _ => false;
        Assert.IsTrue(boot.Performing);
        Assert.IsTrue(show.Active);
        // The film's day: the school yard set's own dome over the field (the clock waits for it).
        yield return Until(() => show.Yard != null, 1800, "the school yard (run uv run tools/make_manifest.py)");

        IEnumerator Watch(double movie, int frames)
        {
            float from = Song(movie);
            for (int i = 0; i < frames; i++)
            {
                clock.seconds = from + i / 30f;
                yield return null;
            }
        }
        float Range() => Vector3.Distance(cam.transform.position, At(0, 3, 0));

        // Over the crowd, the whole set.
        // (the song starts 0.2 s before the wide shot's cut to Cerise: one frame in its middle)
        yield return Watch(650.92, 1);
        // (solved from the set's landmarks as the film frames it: tools/movie/solve.py, 20.7 m)
        Assert.Greater(Range(), 18, "the opening view from the crowd");
        Assert.Greater(cam.transform.position.y, At(0, field, 0).y, "above the field");
        Shot(cam, "hanasakeba_crowd", 1280, 720);
        // Megumi, then up over the middle runway.
        yield return Watch(664.6, 36);
        Assert.Less(cam.transform.forward.y, -0.8f, "overhead above the runway");
        // Feet on the middle runway, low: no drag takes the eye into the runway.
        yield return Watch(703.8, 6);
        show.MoveView(0, -30, 30);
        for (int i = 0; i < 3; i++) yield return null;
        var low = stage.transform.InverseTransformPoint(cam.transform.position);
        Assert.GreaterOrEqual(low.y, stage.FloorUnder(low) + 0.1f, "above the runway");
        Assert.AreEqual(0, stage.FloorUnder(new Vector3(0, 0, 10)), 0.01f, "the middle runway's deck");
        Assert.AreEqual(field, stage.FloorUnder(new Vector3(5, 0, 10)), 0.01f, "the field beside it");
        // Kosuzu facing the field: the camera looks out at the gym.
        yield return Watch(705.7, 6);
        Assert.Greater(Vector3.Dot(cam.transform.forward, stage.transform.forward), 0.5f, "facing the field");
        // The nine in front of the floral panel.
        yield return Watch(740.9, 60);
        Shot(cam, "hanasakeba_nine", 1280, 720);
        // The curtain closes over the panel and parts on the staircase.
        yield return Watch(764.95, 18);
        Assert.AreEqual(FieldStage.Set.Closed, stage.ShowSet, "closed over the panel");
        yield return Watch(766.5, 60);
        yield return Watch(768.5, 60);
        Assert.AreEqual(FieldStage.Set.Open, stage.ShowSet);
        Assert.IsFalse(stage.PanelShown, "the floral panel gone with the curtain open");
        Shot(cam, "hanasakeba_stairs", 1280, 720);
        // Behind the pair on the landing, out over the field.
        yield return Watch(777.3, 30);
        Assert.Greater(Vector3.Dot(cam.transform.forward, stage.transform.forward), 0.5f, "from the landing to the field");
        // The audience may drag the view; it eases back.
        var eye = cam.transform.position;
        show.MoveView(12, 2, 0);
        yield return null;
        Assert.Greater(Vector3.Distance(eye, cam.transform.position), 0.3f);
        yield return Watch(822.6, 60);
        Shot(cam, "hanasakeba_all", 1280, 720);
        yield return Watch(851.7, 45);
        Assert.Greater(Vector3.Dot(cam.transform.forward, stage.transform.forward), 0.5f, "from behind the stage to the field");

        show.Leave();
        for (int i = 0; i < 10; i++) yield return null;
        clip.End();
        Assert.IsFalse(boot.Performing);
        Assert.IsNull(show.Yard, "the school yard gone with the song");
        Assert.AreEqual(walkSet, stage.Current, "the walk's set back");
        Assert.AreEqual(walkSet == FieldStage.Set.Opening, stage.PanelShown);
    }

    /// <summary>The supplied song, if it's here: it loads, its clock runs, and it's as long as the film's song.</summary>
    [UnityTest, Timeout(60000)]
    public IEnumerator SongFile()
    {
        string path = HanaSakebaPerformance.MusicPath;
        if (!System.IO.File.Exists(path))
        {
            Assert.Ignore($"No {path}: the song is the user's local file");
            yield break;
        }
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        using (var music = new PerformanceAudio(cam, path))
        {
            var sample = music.Read();
            while (sample.length == 0)
            {
                yield return null;
                sample = music.Read();
            }
            cam.GetComponent<AudioSource>().mute = true;
            Assert.AreEqual(HanaSakebaCamera.Length, sample.length, 0.05f, "the film's song");
            // It ends inside the last take (from 851.601), before the film's next cut (855.605): no take runs out.
            double end = HanaSakebaCamera.SongStart + sample.length;
            Assert.That(end, Is.InRange(851.601, 855.605), "the song's end in the film");
            while (sample.position < 0.25f)
            {
                yield return null;
                sample = music.Read();
            }
            Debug.Log($"CAMPUS hanasakeba.ogg {sample.position:F3}/{sample.length:F3}s");
        }
    }

    /// <summary>
    /// Each member's own forward kinematics for tools/movie/calibrate.py (HANASAKEBA_CALIBRATE=1): 33,000 random arm,
    /// leg, torso and head poses on her series 3033 avatar and where 16 bones land, as CampusDanceTest.Calibration samples
    /// Kaho's for Hikari, written to Local/hanasakeba-fit/calibration-<outfit>.bin. Without it the fit scales Kaho's.
    /// </summary>
    [UnityTest, Timeout(3600000)]
    public IEnumerator Calibration()
    {
        if (Environment.GetEnvironmentVariable("HANASAKEBA_CALIBRATE") != "1")
        {
            Assert.Ignore("HANASAKEBA_CALIBRATE=1 samples the eleven avatars for the dance fit");
            yield break;
        }
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        string work = System.IO.Path.GetFullPath(System.IO.Path.Combine("Local", "hanasakeba-fit"));
        System.IO.Directory.CreateDirectory(work);
        foreach (string outfit in HanaSakebaPerformance.Outfits)
        {
            string group = "3d_costume_" + outfit;
            AssetBundle bundle = null;
            yield return BundleStore.LoadGroup(group, b => bundle = b);
            Assert.IsNotNull(bundle, group);
            var prefab = bundle.GetAllAssetNames().Select(n => bundle.LoadAsset<GameObject>(n)).First(g => g);
            var instance = UnityEngine.Object.Instantiate(prefab);
            var animators = instance.GetComponentsInChildren<Animator>(true);
            foreach (var a in animators) { a.fireEvents = false; a.enabled = false; }
            var body = animators.First(a => a.avatar && a.avatar.isHuman);
            using (var handler = new HumanPoseHandler(body.avatar, body.transform))
            {
                var pose = new HumanPose();
                handler.GetHumanPose(ref pose);
                SampleRig(body, handler, pose, System.IO.Path.Combine(work, $"calibration-{outfit}.bin"));
            }
            UnityEngine.Object.Destroy(instance);
            yield return null;
            BundleStore.Release(group);
        }
    }

    // CampusDanceTest.SampleRig's sampling (the same channels, ranges, seed and bones), for any avatar.
    static void SampleRig(Animator body, HumanPoseHandler handler, HumanPose pose, string path)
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
        Array.Clear(m, 0, 55);
        var ranges = new (int index, float lo, float hi)[] {
            (39,-1,1), (40,-0.28f,1), (41,-1,1), (42,-0.85f,1), (43,-0.8f,0.8f),
            (21,0.19f,0.92f), (22,-0.18f,0.78f), (23,-0.5f,0.5f), (24,-0.23f,1),
            (0,-0.6f,0.6f), (1,-0.6f,0.6f), (2,-0.6f,0.6f),
            (12,-0.8f,0.8f), (13,-0.8f,0.8f), (14,-0.8f,0.8f)
        };
        var rng = new System.Random(38);
        using var output = new System.IO.BinaryWriter(System.IO.File.Create(path));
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

    // For tools/movie/refine.py and check_alignment.py: what the real rigs did after planting their feet, every song
    // frame, in the fit's cast order (tools/movie/measured.py).
    static IEnumerator Measure(Camera cam, HanaSakebaPerformance show, Transform stage, Clock clock)
    {
        cam.aspect = 16f / 9;
        CameraStack.Last(cam).aspect = 16f / 9;
        string work = System.IO.Path.GetFullPath(System.IO.Path.Combine("Local", "hanasakeba-fit"));
        System.IO.Directory.CreateDirectory(work);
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
        var castCamera = CameraStack.Last(cam);
        var bones = GameObject.Find("Hana Sakeba cast").GetComponentsInChildren<Animator>(true)
            .Where(a => a.avatar && a.avatar.isHuman).OrderBy(a => a.transform.GetSiblingIndex())
            .SelectMany(a => ids.Select(a.GetBoneTransform)).ToArray();
        Assert.AreEqual(ids.Length * HanaSakebaPerformance.Outfits.Length, bones.Length);
        using (var output = new System.IO.BinaryWriter(System.IO.File.Create(System.IO.Path.Combine(work, "bones.bin"))))
        using (var lens = new System.IO.BinaryWriter(System.IO.File.Create(System.IO.Path.Combine(work, "cast-camera.bin"))))
            for (int frame = 0; frame < HanaSakebaCamera.Frames; frame++)
            {
                clock.seconds = HanaSakebaCamera.FrameSeconds(frame) + 0.001f;
                yield return null;
                Assert.IsTrue(show.Active);
                // The performers' camera in the stage's space: position, rotation and vertical field of view.
                var eye = stage.InverseTransformPoint(castCamera.transform.position);
                var turn = Quaternion.Inverse(stage.rotation) * castCamera.transform.rotation;
                foreach (float v in new[] { eye.x, eye.y, eye.z, turn.x, turn.y, turn.z, turn.w, castCamera.fieldOfView })
                    lens.Write(v);
                foreach (var bone in bones)
                {
                    bool visible = bone && bone.gameObject.activeInHierarchy;
                    var pos = visible ? stage.InverseTransformPoint(bone.position) : Vector3.zero;
                    var screen = visible ? castCamera.WorldToViewportPoint(bone.position) : Vector3.zero;
                    output.Write(pos.x);
                    output.Write(pos.y);
                    output.Write(pos.z);
                    output.Write(screen.x * 768);
                    output.Write((1 - screen.y) * 432);
                }
            }
        System.IO.File.Copy(show.DancePath, System.IO.Path.Combine(work, "measured-track.bin"), true);
    }

    // A dance track for the player's checks: the eleven held on their marks (Ceras up on the gallery, Izumi out), arms
    // low, every frame the camera one metre forward along its axis.
    static string Fixture()
    {
        int members = HanaSakebaPerformance.Outfits.Length, stride = members * 34 + 6;
        var data = new float[HanaSakebaCamera.Frames * stride];
        for (int i = 0; i < HanaSakebaCamera.Frames; i++)
        {
            for (int j = 0; j < members; j++)
            {
                int p = i * stride + j * 34;
                float x = j == 10 ? 0 : (j - 5) * 0.8f, z = j == 10 ? -7.5f : 3;
                data[p] = x;
                data[p + 1] = z;
                float[] arm = { -0.31f, 0.21f, 0.08f, 0.92f }, leg = { 0.6f, 0.125f, -0.12f, 0.95f };
                for (int k = 0; k < 4; k++)
                {
                    data[p + 3 + k] = data[p + 7 + k] = arm[k];
                    data[p + 11 + k] = data[p + 15 + k] = leg[k];
                }
                data[p + 25] = j == 9 ? 0 : 1;
                data[p + 26] = x - 0.12f;
                data[p + 27] = z;
                data[p + 29] = -8;
                data[p + 30] = x + 0.12f;
                data[p + 31] = z;
                data[p + 33] = 8;
            }
            // (HSD3's camera: the whole picture's right, up and log focal, then the members' right, up and forward)
            data[i * stride + members * 34 + 5] = 1;
        }
        string path = System.IO.Path.Combine(BundleStore.OutDir, "hanasakeba-dance-test.bin");
        using var stream = new System.IO.BinaryWriter(System.IO.File.Create(path));
        stream.Write("HSD3".ToCharArray());
        foreach (float v in data) stream.Write(v);
        return path;
    }

    /// <summary>
    /// The eleven's dance (MovieDance): on the song's clock, each on the floor under her (the gallery's too), one hidden
    /// where the track says, the camera moved by the track's correction, and everything gone with Leave. With
    /// HANASAKEBA_DANCE=1 it plays the local fitted track (tools/movie/fit.py) and records out/clips/hanasakeba-dance/.
    /// </summary>
    [UnityTest, Timeout(1800000)]
    public IEnumerator Dance()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        int cuts = 0;
        for (int n = 0; n < HanaSakebaCamera.Frames; n++) if (HanaSakebaCamera.IsCut(n)) cuts++;
        Assert.AreEqual(109, cuts, "tools/movie/song.py's cuts");
        Assert.AreEqual(0, HanaSakebaCamera.FrameSeconds(0), 0.042f, "song frame 0 at the song's start");
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        var stage = boot.Stage;
        var show = boot.HanaSakeba;
        Assert.IsNotNull(stage, "Run uv run tools/make_manifest.py for the field stage");
        Assert.IsTrue(Physics.Raycast(stage.transform.TransformPoint(new Vector3(0, 2, 22)), Vector3.down, out var hit, 6));
        boot.Follow.yaw = stage.transform.eulerAngles.y + 180;
        boot.Player.PlaceAt(hit.point, boot.Follow.yaw);
        for (int i = 0; i < 10; i++) yield return null;
        var clock = new Clock();
        show.OpenTrack = _ => clock;

        if (Environment.GetEnvironmentVariable("HANASAKEBA_DANCE") == "1")
        {
            Assert.IsTrue(System.IO.File.Exists(show.DancePath), $"No {show.DancePath}: run tools/movie/fit.py");
            Assert.IsTrue(boot.Interact());
            yield return Until(() => !show.Preparing, 9000, "the yard and the dancers");
            Assert.AreEqual(11, show.PerformerCount);
            // (one frame drawn: the cast's root stays inactive, and unfound, until the dance first draws)
            clock.seconds = 0;
            yield return null;
            if (Environment.GetEnvironmentVariable("HANASAKEBA_MEASURE") == "1")
                yield return Measure(cam, show, stage.transform, clock);
            yield return Passages("hanasakeba-dance");
            show.Leave();
            for (int i = 0; i < 10; i++) yield return null;
            if (Environment.GetEnvironmentVariable("HANASAKEBA_BEFORE") == "1")
            {
                // The same passages as main has them, before the dance: the stage empty, the film's keyed camera.
                string path = show.DancePath;
                show.DancePath = null;
                Assert.IsTrue(boot.Interact());
                yield return Until(() => !show.Preparing, 9000, "the yard");
                yield return Passages("hanasakeba-before");
                show.Leave();
                for (int i = 0; i < 10; i++) yield return null;
                show.DancePath = path;
            }
        }

        // The opening takes; the eleven in front of the floral panel; Edel Note on the gallery and down; the finale.
        IEnumerator Passages(string name)
        {
            var clip = ClipRecorder.Begin(name, cam);
            foreach (var (from, to) in new[] { (0f, 12f), (100f, 106f), (114f, 128f), (176f, 186f) })
                for (float t = from; t < to; t += 1 / 30f)
                {
                    clock.seconds = t;
                    yield return null;
                }
            clip.End();
        }

        // Once without a dance, so the school yard's bundles (the campus's scene keeps them) are counted before.
        show.DancePath = null;
        Assert.IsTrue(boot.Interact());
        yield return Until(() => !show.Preparing, 9000, "the yard");
        show.Leave();
        for (int i = 0; i < 10; i++) yield return null;
        show.DancePath = Fixture();
        int before = BundleStore.LoadedCount;
        Assert.IsTrue(boot.Interact());
        yield return Until(() => !show.Preparing, 9000, "the yard and the dancers");
        Assert.AreEqual(11, show.PerformerCount);
        // Over the crowd, the whole set: a metre forward of the film's key along the camera's axis.
        clock.seconds = Song(650.92);
        yield return null;
        var keyed = new GameObject("keyed").AddComponent<Camera>();
        keyed.enabled = false;
        HanaSakebaCamera.Sample(clock.seconds).Apply(keyed, stage.transform, 0, 0, 0, e => stage.FloorUnder(e) + 0.12f);
        Assert.Less(Vector3.Distance(keyed.transform.position, cam.transform.position), 0.02f, "the set's camera on its key");
        var castCamera = CameraStack.Last(cam);
        Assert.AreNotEqual(cam, castCamera, "the performers' own camera, stacked over the set's");
        Assert.AreEqual(0, cam.cullingMask & (1 << MovieDanceLayer), "the set's camera leaves the performers out");
        Assert.Less(Vector3.Distance(keyed.transform.position + keyed.transform.forward, castCamera.transform.position), 0.02f,
            "the track's correction moves the performers' camera");
        UnityEngine.Object.Destroy(keyed.gameObject);
        clock.seconds = Song(740.9);
        yield return null;
        var cast = GameObject.Find("Hana Sakeba cast");
        Assert.IsNotNull(cast);
        var bodies = cast.GetComponentsInChildren<Animator>(true).Where(a => a.avatar && a.avatar.isHuman)
            .OrderBy(a => a.transform.GetSiblingIndex()).ToArray();
        Assert.AreEqual(11, bodies.Length);
        Assert.IsFalse(bodies[9].gameObject.activeInHierarchy, "Izumi out where the track hides her");
        Vector3 Local(Animator a, HumanBodyBones b) => stage.transform.InverseTransformPoint(a.GetBoneTransform(b).position);
        for (int j = 0; j < 11; j++)
        {
            if (j == 9) continue;
            float floor = j == 10 ? stage.FloorUnder(new Vector3(0, 0, -7.5f)) : 0;
            Assert.That(Local(bodies[j], HumanBodyBones.LeftFoot).y - floor, Is.InRange(0.02f, 0.2f), $"member {j}'s foot on her floor");
            Assert.That(Local(bodies[j], HumanBodyBones.Hips).y - floor, Is.InRange(0.4f, 1.15f), $"member {j}'s hips");
        }
        Assert.Greater(stage.FloorUnder(new Vector3(0, 0, -7.5f)), 3, "Ceras on the gallery");
        // Kaho's upper arm as her avatar has it after the pose (the members keep their own proportions; the user,
        // 2026-12-27): a fresh copy of her outfit for the avatar's.
        float Arm(Animator a) => Vector3.Distance(a.GetBoneTransform(HumanBodyBones.LeftUpperArm).position,
            a.GetBoneTransform(HumanBodyBones.LeftLowerArm).position);
        AssetBundle kaho = null;
        yield return BundleStore.LoadGroup("3d_costume_" + HanaSakebaPerformance.Outfits[0], b => kaho = b);
        var fresh = UnityEngine.Object.Instantiate(kaho.GetAllAssetNames().Select(n => kaho.LoadAsset<GameObject>(n)).First(g => g));
        var freshBody = fresh.GetComponentsInChildren<Animator>(true).First(a => a.avatar && a.avatar.isHuman);
        Assert.AreEqual(1, Arm(bodies[0]) / Arm(freshBody), 0.02f, "her own upper arm length");
        UnityEngine.Object.Destroy(fresh);
        BundleStore.Release("3d_costume_" + HanaSakebaPerformance.Outfits[0]);
        var planted = Local(bodies[0], HumanBodyBones.RightFoot);
        clock.seconds += 0.5f;
        yield return null;
        Assert.Less(Vector3.Distance(planted, Local(bodies[0], HumanBodyBones.RightFoot)), 0.002f, "a held foot stays");
        Shot(cam, "hanasakeba_dance_fixture", 1280, 720);
        show.Leave();
        for (int i = 0; i < 10; i++) yield return null;
        Assert.IsTrue(cast == null, "the cast gone with Leave");
        Assert.AreEqual(0, show.PerformerCount);
        Assert.AreEqual(before, BundleStore.LoadedCount, "all performer bundles released");
        Assert.AreEqual(cam, CameraStack.Last(cam), "the performers' camera gone with them");
        Assert.AreNotEqual(0, cam.cullingMask & (1 << MovieDanceLayer), "the layer given back");
    }

    const int MovieDanceLayer = 27;

    /// <summary>
    /// Each member's size for the offline dance fit (tools/movie/stage.py), as tools/hikari/place.py's SPANS: her
    /// avatar's humanScale, eye to ankle in the rest pose (legs straight: at zero muscles the knees bend), eye to hip and
    /// shoulder to hip with every muscle at zero, the eyes' spacing and the ankle's height standing. With
    /// HANASAKEBA_SPANS=1 it writes them to
    /// Local/hanasakeba-fit/spans.txt.
    /// </summary>
    [UnityTest, Timeout(300000)]
    public IEnumerator MemberSpans()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        var lines = new System.Collections.Generic.List<string>();
        foreach (string outfit in HanaSakebaPerformance.Outfits)
        {
            string group = "3d_costume_" + outfit;
            AssetBundle bundle = null;
            yield return BundleStore.LoadGroup(group, b => bundle = b);
            Assert.IsNotNull(bundle, $"{group}: run uv run tools/make_manifest.py");
            var prefab = bundle.GetAllAssetNames().Select(n => bundle.LoadAsset<GameObject>(n)).First(g => g);
            var instance = UnityEngine.Object.Instantiate(prefab);
            var animators = instance.GetComponentsInChildren<Animator>(true);
            foreach (var a in animators) { a.fireEvents = false; a.enabled = false; }
            var body = animators.First(a => a.avatar && a.avatar.isHuman);
            Vector3 Mid(HumanBodyBones l, HumanBodyBones r) =>
                (body.GetBoneTransform(l).position + body.GetBoneTransform(r).position) / 2;
            float eyeAnkle = Vector3.Distance(Mid(HumanBodyBones.LeftEye, HumanBodyBones.RightEye),
                Mid(HumanBodyBones.LeftFoot, HumanBodyBones.RightFoot));
            // The ankle's height over the ground standing (her model's origin is at her soles), as MovieDance plants it.
            float sole = instance.transform.InverseTransformPoint(body.GetBoneTransform(HumanBodyBones.LeftFoot).position).y;
            using (var handler = new HumanPoseHandler(body.avatar, body.transform))
            {
                var pose = new HumanPose();
                handler.GetHumanPose(ref pose);
                pose.bodyRotation = Quaternion.identity;
                pose.bodyPosition = Vector3.up;
                Array.Clear(pose.muscles, 0, pose.muscles.Length);
                handler.SetHumanPose(ref pose);
            }
            var eyes = Mid(HumanBodyBones.LeftEye, HumanBodyBones.RightEye);
            var hips = Mid(HumanBodyBones.LeftUpperLeg, HumanBodyBones.RightUpperLeg);
            var shoulders = Mid(HumanBodyBones.LeftUpperArm, HumanBodyBones.RightUpperArm);
            float eyeHip = Vector3.Distance(eyes, hips);
            float shoulderHip = Vector3.Distance(shoulders, hips);
            float eyeSpacing = Vector3.Distance(body.GetBoneTransform(HumanBodyBones.LeftEye).position,
                body.GetBoneTransform(HumanBodyBones.RightEye).position);
            Assert.That(body.humanScale, Is.InRange(0.75f, 1.1f), outfit);
            Assert.That(eyeAnkle, Is.InRange(0.9f, 1.7f), outfit);
            Assert.That(eyeHip / eyeAnkle, Is.InRange(0.35f, 0.55f), outfit);
            Assert.That(eyeSpacing, Is.InRange(0.05f, 0.12f), outfit);
            Assert.That(sole, Is.InRange(0.03f, 0.2f), outfit);
            lines.Add(string.Format(System.Globalization.CultureInfo.InvariantCulture, "{0} {1:F5} {2:F3} {3:F3} {4:F3} {5:F4} {6:F4}",
                outfit, body.humanScale, eyeAnkle, eyeHip, shoulderHip, eyeSpacing, sole));
            UnityEngine.Object.Destroy(instance);
            yield return null;
            BundleStore.Release(group);
        }
        Debug.Log("CAMPUS member spans\n" + string.Join("\n", lines));
        if (Environment.GetEnvironmentVariable("HANASAKEBA_SPANS") == "1")
        {
            string work = System.IO.Path.GetFullPath(System.IO.Path.Combine("Local", "hanasakeba-fit"));
            System.IO.Directory.CreateDirectory(work);
            System.IO.File.WriteAllLines(System.IO.Path.Combine(work, "spans.txt"), lines);
        }
    }

    /// <summary>Every film frame of the song, drawn for comparing with the movie (HANASAKEBA_FILM=1).</summary>
    [UnityTest, Timeout(7200000)]
    public IEnumerator FilmFrames()
    {
        if (Environment.GetEnvironmentVariable("HANASAKEBA_FILM") != "1")
        {
            Assert.Ignore("Set HANASAKEBA_FILM=1 to draw the song's film frames");
            yield break;
        }
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        var stage = boot.Stage;
        var show = boot.HanaSakeba;
        Assert.IsNotNull(show);
        Assert.IsTrue(Physics.Raycast(stage.transform.TransformPoint(new Vector3(0, 2, 22)), Vector3.down, out var hit, 6));
        boot.Player.PlaceAt(hit.point, stage.transform.eulerAngles.y + 180);
        for (int i = 0; i < 10; i++) yield return null;
        var clock = new Clock();
        show.OpenTrack = _ => clock;
        boot.KeyDown = k => k == KeyCode.E;
        yield return null;
        boot.KeyDown = _ => false;
        Assert.IsTrue(show.Active);
        yield return Until(() => show.Yard != null, 1800, "the school yard");
        // (and the dancers: while the show prepares it doesn't draw, and the first 33 s came out frozen on the opening)
        yield return Until(() => !show.Preparing, 9000, "the dancers");
        // (the first frame at or after the song's start; then every frame to its end)
        int first = (int)Math.Ceiling(HanaSakebaCamera.SongStart * 24000 / 1001);
        clock.seconds = Song(MovieTakes.MovieSeconds(first));
        for (int i = 0; i < 5; i++) yield return null;
        // Drawn into a folder of its own and moved over the last complete render only when every frame is in, so a run
        // that fails half-way (a cold Metal cache) leaves the last good one.
        var clip = ClipRecorder.Begin("hanasakeba-film-new", cam);
        int drawn = 0;
        for (int k = first; Song(MovieTakes.MovieSeconds(k)) < HanaSakebaCamera.Length; k++, drawn++)
        {
            clock.seconds = Song(MovieTakes.MovieSeconds(k));
            yield return null;
        }
        string fresh = clip.End(), done = System.IO.Path.Combine(System.IO.Path.GetDirectoryName(fresh), "hanasakeba-film");
        Assert.AreEqual(drawn, System.IO.Directory.GetFiles(fresh, "*.jpg").Length, "every film frame drawn");
        if (System.IO.Directory.Exists(done)) System.IO.Directory.Delete(done, true);
        System.IO.Directory.Move(fresh, done);
        show.Leave();
        Debug.Log($"CAMPUS film frames from {first}");
    }
}
