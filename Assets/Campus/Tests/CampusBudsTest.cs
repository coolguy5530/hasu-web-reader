using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using HasuCampus;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;
using Object = UnityEngine.Object;

/// <summary>
/// The Buds after Snowmelt at stage 38 (M17a, #64) through the real walk, from the local live store and audio:
/// - `OtomeAnthologyOnStage`: the venue on the gate road's front block, the six songs in the picker, Otome Anthology on a
///   fixed clock; Kaho's and Ginko's hips and head at the song's five fixed times against the browser's LiveStage
///   (out/live-reference, tools/live_reference.mjs: within 2 cm), faces and lips moving, the microphones in hand, the
///   crowd's penlights and triggers; the game's Arena and Stand cameras, a drag that stays, walking in the crowd and back;
///   Esc giving back her spot, outfit and schedule. Pictures out/unity_buds_*.png (before: the Arena camera's view
///   of the stage without the show) and the `buds-otome` clip.
/// - `AudioOnTheShowsClock`: the song's own Ogg (tools/make_live_audio.py) decoded by Unity against the show's audio
///   decoded by ffmpeg (within one motion frame, 67 ms), the session's clock on the audio's samples, then a failure
///   mid-song, missing audio refusing to start, and Leave, each giving the walk back.
///   [CAMPUS_HUD_SHOTS=1] node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusBudsTest \
///     -testResults "$PWD/out/buds.xml" -logFile "$PWD/out/buds.log"
/// </summary>
public class CampusBudsTest : CampusPlayModeTest
{
    const float MotionFrame = 1 / 15f;

    sealed class Clock : IPerformanceTrack
    {
        public float seconds, length = 222.8f;
        public Exception fail;
        public bool disposed;
        public (float position, float length) Read() => fail != null ? throw fail : (seconds, length);
        public void Dispose() => disposed = true;
    }

    static JObject Reference()
    {
        var file = Path.Combine(BundleStore.OutDir, "live-reference", BudsShow.LiveId + ".json");
        if (!File.Exists(file)) Assert.Inconclusive($"No reference at {file}: run node --experimental-transform-types tools/live_reference.mjs");
        return JObject.Parse(File.ReadAllText(file));
    }

    static IEnumerator Boot(Action<CampusBootstrap> done, bool members = true)
    {
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = members;
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        if (boot.Buds == null) Assert.Inconclusive("No Buds concert: the local live store, the crowd layout or stageCameras.json is missing");
        done(boot);
    }

    /// <summary>She stands on the front block of the crowd, facing the stage.</summary>
    static Vector3 FrontBlock(CampusBootstrap boot)
    {
        Assert.IsTrue(Physics.Raycast(new Vector3(1.5f, 3, 9.5f), Vector3.down, out var hit, 8, ~0, QueryTriggerInteraction.Ignore), "the gate road's floor");
        return hit.point;
    }

    static IEnumerator Frames(int n)
    {
        for (int i = 0; i < n; i++) yield return null;
    }

    /// <summary>How much of a picture is the error shader's magenta, and whether one colour covers nearly all of it.</summary>
    static void CheckPicture(Texture2D image, string name)
    {
        var px = image.GetPixels32();
        int magenta = px.Count(p => p.r > 240 && p.b > 240 && p.g < 20);
        var top = px.GroupBy(p => (p.r >> 3, p.g >> 3, p.b >> 3)).Max(g => g.Count());
        Assert.Less(magenta, px.Length / 500, $"{name}: the error shader (a cold Metal cache: node tools/warm_metal.mjs from Terminal.app)");
        Assert.Less(top, px.Length * 0.95f, $"{name}: nothing drawn");
    }

    static float BlendShapeSum(LivePerformer p)
    {
        float sum = 0;
        foreach (var r in p.Model.GetComponentsInChildren<SkinnedMeshRenderer>())
            if (r.sharedMesh != null)
                for (int i = 0; i < r.sharedMesh.blendShapeCount; i++) sum += r.GetBlendShapeWeight(i) * (i + 1);
        return sum;
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator OtomeAnthologyOnStage()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var reference = Reference();
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        CampusBootstrap boot = null;
        yield return Boot(b => boot = b);
        var ui = CampusPictures.HudShots ? new RenderTexture(1280, 720, 24) : null;
        if (ui) boot.Hud.Panel.targetTexture = ui;
        try
        {
            var buds = boot.Buds;
            var songs = buds.Songs;
            Assert.AreEqual(6, songs.Count, "the six songs");
            var otome = songs[1];
            Assert.AreEqual("Otome Anthology", otome.Title);
            Assert.AreEqual((float)reference["song"]["start"], otome.Start, 1e-3f);
            CollectionAssert.AreEquivalent(new[] { 1031, 1033, 1041, 1043 }, otome.Performers, "Kaho and Ginko, Rurino and Hime coming on for Vital Sign");
            Assert.AreEqual(8, songs[0].Performers.Length, "the Overture's eight");
            bool lit = BundleStore.Has(otome.Segment.timeline) && DmxConsole.LoadForms(out _);
            Assert.AreEqual(lit ? null : BudsShow.LightingNote, otome.Note, "no chip where the song's own lighting plays (M17b)");

            // Out of reach at the gate and on the stage; in reach on the front block.
            Assert.IsFalse(buds.InReach(new Vector3(-4, -1.22f, 30)), "where she starts, by the gate");
            Assert.IsFalse(buds.InReach(new Vector3(0, 0, 0)), "on the stage");
            var stand = FrontBlock(boot);
            Assert.IsTrue(buds.InReach(stand), $"the front block {stand}");
            boot.Player.PlaceAt(stand, 180);
            boot.Follow.yaw = 180;
            yield return Frames(20);
            Assert.AreEqual("buds", boot.Performances.VenueHere?.Id);
            if (boot.Near == null) Assert.AreEqual("Start performance", boot.Hud.PromptText);
            var at = boot.Player.transform.position;
            float yaw = boot.Player.transform.eulerAngles.y;
            string outfit = boot.playerCostume;
            var slot = boot.Schedule?.Slot;
            float lens = cam.fieldOfView;
            var camAt = cam.transform.position;

            // Before: the Arena camera's view of the stage, nothing on it.
            var arena = buds.Cameras[0];
            Assert.AreEqual("Arena", arena.name);
            var still = new GameObject("Arena (before)").AddComponent<Camera>();
            still.CopyFrom(cam);
            still.transform.SetPositionAndRotation(arena.position, Quaternion.Euler(arena.euler));
            still.fieldOfView = arena.fov;
            still.enabled = false;
            Shot(still, "unity_buds_before", 1280, 720, t => CheckPicture(t, "before"));
            Object.Destroy(still.gameObject);
            // the venue as it is (M17b: each song's timeline puts it back bit for bit on End)
            var venueBefore = VenueState.Capture(boot.PlaceScene);
            yield return Frames(20);
            venueBefore.DropUnsteady(VenueState.Capture(boot.PlaceScene));
            CampusPictures.Shot(cam, "unity_buds_walk_before", 1280, 720, ui);

            var clock = new Clock { length = otome.Length };
            // (each song's own length, as its Ogg gives it)
            buds.OpenTrack = (c, s) => { clock.length = s.Length; return clock; };
            // (frames while the performers load are left out: the clock waits meanwhile)
            var clip = ClipRecorder.Begin("buds-otome", cam, ui, () => buds.Preparing);
            yield return Frames(20);
            boot.KeyDown = k => k == KeyCode.E;
            yield return null;
            boot.KeyDown = _ => false;
            Assert.IsTrue(boot.Menu.Open, "the song picker");
            Assert.AreEqual(6, boot.Menu.Count);
            yield return Frames(20);
            boot.Menu.Pick(1);
            Assert.IsTrue(boot.Performing);
            Assert.AreSame(buds, boot.Performances.Show);
            Assert.IsTrue(boot.Player.held);
            CollectionAssert.AreEquivalent(otome.Performers, boot.HiddenMembers, "the performers' walking copies hidden");
            // (the user, 2026-12-25: she's Kaho, and stays in the crowd as herself while her recorded self sings)
            Assert.AreEqual(1031, boot.PlayerCid, "playing as Kaho");
            Assert.IsFalse(boot.Player.GetComponentsInChildren<Renderer>().Any(r => r.forceRenderingOff), "Kaho watches as herself, in the crowd");
            Assert.IsFalse(boot.HiddenMembers.Contains(boot.PlayerCid) && boot.Slots.Any(x => x.data.cid == boot.PlayerCid), "she isn't one of the walking copies"); 
            if (boot.Crowd != null) Assert.IsTrue(boot.Crowd.PerformanceActive, "the crowd's hook");

            // The performers load (the clock waits), then the song plays from its start.
            for (float waited = 0; buds.Preparing && waited < 180; waited += Time.unscaledDeltaTime) yield return null;
            Assert.IsFalse(buds.Preparing, "the performers loaded");
            yield return Frames(2);
            Assert.AreEqual("Otome Anthology", boot.Hud.ConcertTitle);
            Assert.AreEqual(otome.Note, boot.Hud.ConcertNote);
            if (lit)
            {
                // the song's own camera on air (M17b), then V to the game's Arena camera
                Assert.IsNotNull(buds.SongLighting, "Otome Anthology's own timeline on the venue");
                Assert.AreEqual("Song camera", boot.Hud.ConcertView);
                clock.seconds = 30;
                yield return Frames(2);
                Assert.IsTrue(buds.SongLighting.CameraPose.HasValue, "a song camera on air at 30 s");
                Assert.Less(Vector3.Distance(cam.transform.position, buds.SongLighting.CameraPose.Value.position), 1e-3f, "the song camera");
                Assert.AreEqual(buds.SongLighting.CameraPose.Value.fov, cam.fieldOfView, 1e-3f);
                Shot(cam, "unity_buds_songcam_030", 1280, 720, t => CheckPicture(t, "song camera"));
                boot.Performances.NextView();
                clock.seconds = 0;
                yield return Frames(2);
            }
            Assert.AreEqual("Arena", boot.Hud.ConcertView);
            Assert.AreEqual("Walk in the crowd", boot.Hud.ConcertWalk);
            Assert.AreEqual(4, buds.Performers.Count);
            Assert.Less(Vector3.Distance(cam.transform.position, arena.position), 1e-3f, "the Arena camera");
            Assert.AreEqual(arena.fov, cam.fieldOfView, 1e-3f);

            // The five fixed times: hips and head against the browser's (the same chunks, its solver and placement).
            var errors = new List<string>();
            float worst = 0;
            foreach (var t in reference["fixed"].Select(x => (float)x))
            {
                clock.seconds = t - otome.Start;
                yield return null;
                Assert.AreEqual(t, buds.ShowTime, 1e-3f);
                foreach (var m in ((JObject)reference["members"]).Properties())
                {
                    var pose = m.Value["poses"].First(p => Mathf.Abs((float)p["t"] - t) < 1e-3f);
                    var performer = buds.PerformerOf(int.Parse(m.Name));
                    Assert.AreEqual((bool)pose["visible"], performer.Shown, $"{m.Value["name"]} on stage at {t:F2}");
                    if (!(bool)pose["visible"]) continue;
                    var hips = performer.Bone(HumanBodyBones.Hips);
                    var head = performer.Bone(HumanBodyBones.Head);
                    Vector3 V(JToken a) => new Vector3((float)a[0], (float)a[1], (float)a[2]);
                    float dh = Vector3.Distance(V(pose["hips"]), hips), dd = Vector3.Distance(V(pose["head"]), head);
                    worst = Mathf.Max(worst, dh, dd);
                    Debug.Log($"CAMPUS buds pose {m.Value["name"]} at {t:F3} (song {t - otome.Start:F1} s): hips {hips:F4} vs {V(pose["hips"]):F4} ({dh * 100:F2} cm), " +
                              $"head {head:F4} vs {V(pose["head"]):F4} ({dd * 100:F2} cm)");
                    if (dh > 0.02f || dd > 0.02f) errors.Add($"{m.Value["name"]} {t:F2}: hips {dh * 100:F2} cm, head {dd * 100:F2} cm");
                }
            }
            Debug.Log($"CAMPUS buds pose worst {worst * 100:F2} cm against the browser's LiveStage");
            Assert.IsEmpty(errors, "hips and head within 2 cm of the browser's");

            if (lit)
            {
                // M17b: the song's camera at the five fixed times (with its lights, the members' key light, the gobos, the
                // projection and the snow), each played up to from a second before
                while (boot.Performances.ViewIndex != 0) boot.Performances.NextView();
                foreach (var t in reference["fixed"].Select(x => (float)x - otome.Start))
                {
                    for (int i = 30; i >= 0; i--) { clock.seconds = t - i / 30f; yield return null; }
                    Debug.Log($"CAMPUS buds song camera at {t:F0} s: {buds.SongLighting.CameraPose?.camera}, {buds.SongLighting.Lights.BeamsOn} beams, " +
                              $"{buds.SongLighting.Lights.PoolsOn} pools, {buds.SongLighting.Lights.ColorsOn} Densyoku lights");
                    Shot(cam, $"unity_buds_songcam_{t:000}", 1280, 720, p => CheckPicture(p, $"song camera {t:F0}"));
                    // and the Arena camera's view, beside the browser's at the same time (its view=arena)
                    var arenaShot = new GameObject("Close").AddComponent<Camera>();
                    arenaShot.CopyFrom(cam);
                    arenaShot.enabled = false;
                    arenaShot.transform.SetPositionAndRotation(arena.position, Quaternion.Euler(arena.euler));
                    arenaShot.fieldOfView = arena.fov;
                    Shot(arenaShot, $"unity_buds_arena_{t:000}", 1280, 720, p => CheckPicture(p, $"arena {t:F0}"));
                    Object.Destroy(arenaShot.gameObject);
                }
                // a follow spot on Kaho and Ginko (Spot_13, 189–211.6 s: their hips' mean at floor height)
                for (int i = 0; i <= 60; i++) { clock.seconds = 194 + i / 30f; yield return null; }
                var spot = GameObject.Find("Fixtures/Spot/Spot_13_13");
                Assert.IsNotNull(spot, "Spot_13");
                var setter = spot.GetComponent<Inspix.Dmx.BasePropertySetter>();
                var beamDir = -(setter is Inspix.Dmx.CompoundFixturePropertySetter c
                    ? c.Setters.OfType<Inspix.Dmx.FixturePropertySetter>().First().BeamTransform.up
                    : ((Inspix.Dmx.FixturePropertySetter)setter).BeamTransform.up);
                var aimAt = (buds.PerformerOf(1031).Bone(HumanBodyBones.Hips) + buds.PerformerOf(1041).Bone(HumanBodyBones.Hips)) / 2;
                aimAt.y = 0;
                float off = Vector3.Angle(beamDir, aimAt - setter.transform.position);
                Debug.Log($"CAMPUS buds follow spot Spot_13 {off:F2}° off Kaho and Ginko");
                Assert.Less(off, 3, "the follow spot on Kaho and Ginko");
                while (boot.Performances.ViewIndex != 1) boot.Performances.NextView();
            }

            // Play from 24 s: faces and lips move, microphones in hand, feet on the stage, the crowd's tracks.
            var kaho = buds.PerformerOf(1031);
            var ginko = buds.PerformerOf(1041);
            var faces = new List<float>();
            float lowestFoot = float.MaxValue, highestFoot = float.MinValue;
            for (int i = 0; i < 300; i++)
            {
                clock.seconds = 24 + i / 30f;
                yield return null;
                if (i % 15 == 0) faces.Add(BlendShapeSum(kaho));
                foreach (var p in new[] { kaho, ginko })
                {
                    float foot = Mathf.Min(p.Bone(HumanBodyBones.LeftFoot).y, p.Bone(HumanBodyBones.RightFoot).y);
                    lowestFoot = Mathf.Min(lowestFoot, foot);
                    highestFoot = Mathf.Max(highestFoot, foot);
                }
                if (i == 150) Shot(cam, "unity_buds_arena", 1280, 720, t => CheckPicture(t, "arena"));
            }
            Assert.IsTrue(kaho.Shown && ginko.Shown);
            Assert.AreEqual(1, kaho.PropsShown, "Kaho's microphone");
            Assert.AreEqual(1, ginko.PropsShown, "Ginko's microphone");
            Assert.IsTrue(kaho.RecordedHelpers, "the stream's helper bones");
            Assert.IsNotNull(kaho.Face, "her face rig");
            Assert.Greater(faces.Distinct().Count(), 5, "her face and lips move");
            Debug.Log($"CAMPUS buds feet between {lowestFoot:F3} and {highestFoot:F3} m; face states {faces.Distinct().Count()} of {faces.Count}");
            Assert.That(lowestFoot, Is.InRange(-0.05f, 0.2f), "feet on the stage");
            if (boot.Crowd != null && boot.Crowd.Available)
            {
                Assert.IsTrue(boot.Crowd.Visible, "the crowd shows during the song");
                Assert.AreEqual(2, buds.Audience.PenlightColorCount, "Otome Anthology's penlights: Kaho's and Ginko's colours");
                Assert.Greater(buds.Audience.TriggersFired, 0, "the crowd's triggers");
            }

            // A close look at the two (a camera of the test's), then the Stand camera with V.
            var close = new GameObject("Close").AddComponent<Camera>();
            close.CopyFrom(cam);
            close.enabled = false;
            var mid = (kaho.Bone(HumanBodyBones.Head) + ginko.Bone(HumanBodyBones.Head)) / 2;
            close.transform.position = mid + new Vector3(0, -0.25f, 2.6f);
            close.transform.LookAt(mid - new Vector3(0, 0.35f, 0));
            close.fieldOfView = 35;
            Shot(close, "unity_buds_close", 1280, 720, t => CheckPicture(t, "close"));
            // (her face's way: across from her left eye to her right, crossed with up)
            var face = (kaho.Bone(HumanBodyBones.LeftEye) + kaho.Bone(HumanBodyBones.RightEye)) / 2;
            var facing = Vector3.Cross(kaho.Bone(HumanBodyBones.RightEye) - kaho.Bone(HumanBodyBones.LeftEye), Vector3.up).normalized;
            close.transform.position = face + facing * 0.75f;
            close.transform.LookAt(face - Vector3.up * 0.03f);
            close.fieldOfView = 20;
            Shot(close, "unity_buds_face", 960, 720);
            Object.Destroy(close.gameObject);

            boot.KeyDown = k => k == KeyCode.V;
            yield return null;
            boot.KeyDown = _ => false;
            for (int i = 0; i < 90; i++) { clock.seconds = 34 + i / 30f; yield return null; }
            Assert.AreEqual("Stand", boot.Performances.ViewName);
            Assert.Less(Vector3.Distance(cam.transform.position, buds.Cameras[1].position), 1e-3f, "the Stand camera");
            // both Kahos: the recorded one on stage, and her, playing as Kaho, in the crowd in front of the Stand camera
            Assert.IsTrue(kaho.Shown, "the recorded Kaho on stage");
            Assert.IsFalse(boot.Player.GetComponentsInChildren<Renderer>().Any(r => r.forceRenderingOff), "Kaho in the crowd");
            var seen = cam.WorldToViewportPoint(boot.Player.transform.position + Vector3.up * 1.4f);
            Assert.IsTrue(seen.z > 0 && seen.x > 0 && seen.x < 1 && seen.y > 0 && seen.y < 1, $"Kaho in the crowd in view ({seen})");
            Shot(cam, "unity_buds_stand", 1280, 720, t => CheckPicture(t, "stand"));
            // a drag turns it, and it stays turned (the game's fixed camera keeps the angle)
            boot.Performances.MoveView(-20, 6, 0);
            for (int i = 0; i < 120; i++) { clock.seconds = 37 + i / 30f; yield return null; }
            Assert.AreEqual(180 - 20, cam.transform.eulerAngles.y, 0.5f, "turned and kept");

            // Walking in the crowd: the follow camera and her steps (hidden: she's Kaho), then back to the view.
            boot.KeyDown = k => k == KeyCode.G;
            yield return null;
            boot.KeyDown = _ => false;
            Assert.IsTrue(boot.Performances.Walking);
            Assert.IsTrue(boot.Follow.enabled);
            Assert.IsFalse(boot.Player.held);
            Assert.IsFalse(boot.Player.GetComponentsInChildren<Renderer>().Any(r => r.forceRenderingOff), "she walks in the crowd as herself");
            boot.Follow.yaw = 180;
            boot.Follow.pitch = 6;
            CampusBootstrap.VirtualStick = new Vector2(0.4f, 1);
            CampusBootstrap.VirtualRun = false;
            for (int i = 0; i < 120; i++) { clock.seconds = 41 + i / 30f; yield return null; }
            CampusBootstrap.VirtualStick = Vector2.zero;
            for (int i = 0; i < 30; i++) { clock.seconds = 45 + i / 30f; yield return null; }
            Assert.Greater(Vector3.Distance(at, boot.Player.transform.position), 0.5f, "she walked");
            Shot(cam, "unity_buds_crowd", 1280, 720, t => CheckPicture(t, "in the crowd"));
            boot.KeyDown = k => k == KeyCode.G;
            yield return null;
            boot.KeyDown = _ => false;
            Assert.IsFalse(boot.Performances.Walking);
            Assert.IsTrue(boot.Player.held);
            for (int i = 0; i < 60; i++) { clock.seconds = 46 + i / 30f; yield return null; }

            // Next song with N: Vital Sign (Rurino and Hime), the others hidden.
            boot.KeyDown = k => k == KeyCode.N;
            yield return null;
            boot.KeyDown = _ => false;
            Assert.AreEqual("Vital Sign", boot.Performances.Title);
            for (float waited = 0; buds.Preparing && waited < 60; waited += Time.unscaledDeltaTime) yield return null;
            for (int i = 0; i < 90; i++) { clock.seconds = 60 + i / 30f; yield return null; }
            Assert.IsFalse(kaho.Shown, "Kaho isn't in Vital Sign");
            Assert.IsTrue(buds.PerformerOf(1033).Shown && buds.PerformerOf(1043).Shown, "Rurino and Hime");
            Shot(cam, "unity_buds_vital_sign", 1280, 720, t => CheckPicture(t, "vital sign"));
            clip.End();

            // The other songs, a minute in each (N on to the finale; the Overture from the venue after Leave): each one's
            // singers on stage, from the recording, in the song's own camera (M17b).
            void CheckWalkBack(string when)
            {
                Assert.IsFalse(boot.Performing, when);
                Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.05f, $"{when}: her spot");
                Assert.AreEqual(yaw, boot.Player.transform.eulerAngles.y, 1f, $"{when}: her facing");
                Assert.AreEqual(outfit, boot.playerCostume, $"{when}: her outfit");
                Assert.IsTrue(boot.Follow.enabled, when);
                Assert.IsFalse(boot.Player.held, when);
                Assert.AreEqual(lens, cam.fieldOfView, 0.01f, $"{when}: the lens");
                Assert.IsEmpty(boot.HiddenMembers, when);
                Assert.IsFalse(boot.Player.GetComponentsInChildren<Renderer>().Any(r => r.forceRenderingOff), $"{when}: she's shown");
                if (slot != null) Assert.AreEqual(slot, boot.Schedule.Slot, $"{when}: the schedule");
                if (boot.Crowd != null) Assert.IsFalse(boot.Crowd.PerformanceActive, when);
                Assert.AreEqual(0, buds.Performers.Count, $"{when}: the performers unloaded");
            }
            var tour = ClipRecorder.Begin("buds-songs", cam, ui, () => buds.Preparing);
            IEnumerator Sing(string title, int[] singers, float at0)
            {
                for (float waited = 0; buds.Preparing && waited < 120; waited += Time.unscaledDeltaTime) yield return null;
                Assert.AreEqual(title, boot.Performances.Title);
                // each song in its own camera (M17b)
                while (boot.Performances.ViewIndex != 0) boot.Performances.NextView();
                float began = Time.realtimeSinceStartup;
                for (int i = 0; i < 75; i++) { clock.seconds = at0 + i / 30f; yield return null; }
                Debug.Log($"CAMPUS buds frame {(Time.realtimeSinceStartup - began) * 1000 / 75:F1} ms with {buds.Performers.Count(p => p.Shown)} " +
                          $"performers drawn in {title} (batch mode, a clip recording)");
                foreach (int cid in singers) Assert.IsTrue(buds.PerformerOf(cid).Shown, $"{title}: {cid} on stage");
                Shot(cam, "unity_buds_song_" + title.Split(' ')[0].ToLowerInvariant(), 1280, 720, t => CheckPicture(t, title));
            }
            Assert.IsTrue(boot.Performances.NextSong());
            yield return Sing("Garando Flash", new[] { 1032, 1042 }, 60);
            Assert.IsTrue(boot.Performances.NextSong());
            yield return Sing("Theater Ikizama", new[] { 1051, 1052 }, 60);
            Assert.IsTrue(boot.Performances.NextSong());
            yield return Sing("Yuki Mau Sora to Nibyou no Eien", new[] { 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052 }, 60);
            Assert.IsFalse(boot.Performances.HasNextSong, "the finale is the last");

            // Leave (the bar's button): the walk back.
            boot.Performances.Leave();
            yield return null;
            CheckWalkBack("Leave");
            yield return null;
            var venueDiff = venueBefore.Diff(VenueState.Capture(boot.PlaceScene));
            Assert.IsEmpty(venueDiff, "the venue bit for bit after Leave\n" + string.Join("\n", venueDiff));

            // The Overture, then Esc.
            Assert.IsTrue(boot.Performances.Begin(boot.Performances.VenueHere, buds, 0));
            yield return Sing("Overture", new[] { 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052 }, 60);
            boot.KeyDown = k => k == KeyCode.Escape;
            yield return null;
            boot.KeyDown = _ => false;
            Assert.IsTrue(clock.disposed);
            CheckWalkBack("Esc");
            yield return null;
            venueDiff = venueBefore.Diff(VenueState.Capture(boot.PlaceScene));
            Assert.IsEmpty(venueDiff, "the venue bit for bit after Esc\n" + string.Join("\n", venueDiff));
            yield return Frames(45);
            tour.End();
            CampusPictures.Shot(cam, "unity_buds_walk_after", 1280, 720, ui);
            Assert.Less(Vector3.Distance(camAt, cam.transform.position), 0.3f, "the walk's camera back");
        }
        finally
        {
            if (ui)
            {
                boot.Hud.Panel.targetTexture = null;
                ui.Release();
                Object.Destroy(ui);
            }
        }
    }

    /// <summary>How far b lags a (samples), by cross-correlation within ±window samples (positive: b is late).</summary>
    static int Lag(float[] a, float[] b, int window)
    {
        int best = 0;
        double bestValue = double.MinValue;
        int n = Mathf.Min(a.Length, b.Length) - 2 * window;
        for (int lag = -window; lag <= window; lag++)
        {
            double sum = 0;
            for (int i = window; i < window + n; i++) sum += a[i] * b[i + lag];
            if (sum > bestValue) { bestValue = sum; best = lag; }
        }
        return best;
    }

    static float[] Mono(float[] data, int channels, int from, int count, int step)
    {
        var o = new float[count / step];
        for (int i = 0; i < o.Length; i++)
        {
            float s = 0;
            for (int k = 0; k < step; k++)
                for (int c = 0; c < channels; c++) s += data[(from + i * step + k) * channels + c];
            o[i] = s / (step * channels);
        }
        return o;
    }

    [UnityTest, Timeout(1200000)]
    public IEnumerator AudioOnTheShowsClock()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        CampusBootstrap boot = null;
        yield return Boot(b => boot = b, members: false);
        var buds = boot.Buds;
        var otome = buds.Songs[1];
        if (!File.Exists(otome.AudioPath)) Assert.Inconclusive($"No {otome.AudioPath}: run uv run --with numpy python -I tools/make_live_audio.py");
        var refFile = Path.ChangeExtension(otome.AudioPath, ".ref.f32");
        var stand = FrontBlock(boot);
        boot.Player.PlaceAt(stand, 180);
        yield return Frames(10);
        var at = boot.Player.transform.position;
        var camAt = cam.transform.position;

        // The song's own Ogg, as the show opens it: Unity's decode against the show's audio (audio.m4a by ffmpeg).
        Assert.IsTrue(boot.Performances.Begin(boot.Performances.VenueHere, buds, 1));
        AudioSource source = null;
        for (float waited = 0; (source == null || !source.isPlaying || buds.Preparing) && waited < 120; waited += Time.unscaledDeltaTime)
        {
            yield return null;
            if (!source) source = cam.GetComponent<AudioSource>(); // (not ??=: a missing component is Unity's fake null)
        }
        Assert.IsNotNull(source, "the song's audio");
        source.mute = true;
        var clipData = source.clip;
        Assert.AreEqual(48000, clipData.frequency);
        Assert.AreEqual(otome.Length, clipData.length, 0.05f, "the cut is the song's length");
        if (File.Exists(refFile))
        {
            var bytes = File.ReadAllBytes(refFile);
            var reference = new float[bytes.Length / 4];
            Buffer.BlockCopy(bytes, 0, reference, 0, bytes.Length);
            int from = 4 * 48000, count = 8 * 48000;
            var data = new float[(from + count) * clipData.channels];
            Assert.IsTrue(clipData.GetData(data, 0), "the decoded samples");
            // coarse at 12 kHz over ±100 ms, then each sample at 48 kHz round it
            var a4 = Mono(reference, 1, from, count, 4);
            var b4 = Mono(data, clipData.channels, from, count, 4);
            int coarse = Lag(a4, b4, 1200) * 4;
            var a1 = Mono(reference, 1, from, count, 1);
            var b1 = Mono(data, clipData.channels, from, count, 1);
            int fine = coarse;
            double best = double.MinValue;
            for (int lag = coarse - 8; lag <= coarse + 8; lag++)
            {
                double sum = 0;
                for (int i = 8000; i < a1.Length - 8000; i++) sum += a1[i] * b1[i + lag];
                if (sum > best) { best = sum; fine = lag; }
            }
            float ms = fine * 1000f / 48000;
            Debug.Log($"CAMPUS buds audio: Unity's decode of {Path.GetFileName(otome.AudioPath)} lags the show's audio by {ms:F2} ms ({fine} samples)");
            Assert.Less(Mathf.Abs(ms), MotionFrame * 1000, "the audio within one motion frame of the show's clock");
        }
        else Debug.LogWarning($"CAMPUS buds audio: no {refFile}; the decode isn't checked against the show's audio");

        // The session's clock is the audio's own samples, and the motion is drawn at the song's start plus it.
        for (int i = 0; i < 90; i++)
        {
            yield return null;
            if (i < 30) continue;
            float audio = (float)source.timeSamples / clipData.frequency;
            Assert.AreEqual(audio, boot.Performances.Seconds, MotionFrame, "the clock on the audio");
            Assert.AreEqual(otome.Start + boot.Performances.Seconds, buds.ShowTime, 1e-3f, "the motion on the clock");
        }
        Debug.Log($"CAMPUS buds clock {boot.Performances.Seconds:F3} s, audio {(float)source.timeSamples / clipData.frequency:F3} s");

        // Leave: the walk back.
        boot.Performances.Leave();
        yield return null;
        Assert.IsFalse(boot.Performing);
        Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.05f);
        Assert.Less(Vector3.Distance(camAt, cam.transform.position), 0.3f);
        Assert.IsNull(cam.GetComponent<AudioSource>(), "the audio gone");

        // A failure mid-song: the error, the walk back.
        var clock = new Clock();
        buds.OpenTrack = (c, s) => clock;
        Assert.IsTrue(boot.Performances.Begin(boot.Performances.VenueHere, buds, 1));
        for (float waited = 0; buds.Preparing && waited < 120; waited += Time.unscaledDeltaTime) yield return null;
        clock.seconds = 5;
        yield return Frames(3);
        clock.fail = new IOException("Playback stalled");
        yield return Frames(2);
        Assert.IsFalse(boot.Performing);
        StringAssert.Contains("Couldn’t play The Buds", boot.Performances.Error);
        Assert.Less(Vector3.Distance(at, boot.Player.transform.position), 0.05f);
        Assert.IsTrue(boot.Follow.enabled);
        Assert.IsFalse(boot.Player.held);

        // Missing audio refuses to start: nothing of the walk changes.
        buds.OpenTrack = (c, s) => new PerformanceAudio(c, Path.Combine(BundleStore.OutDir, "no-such-song.ogg"));
        Assert.IsFalse(boot.Performances.Begin(boot.Performances.VenueHere, buds, 1));
        Assert.AreEqual("Music missing. Run tools/make_live_audio.py.", boot.Performances.Error);
        Assert.IsFalse(boot.Performing);
        Assert.IsTrue(boot.Follow.enabled);
        Assert.IsFalse(boot.Player.held);
        Assert.IsEmpty(boot.HiddenMembers);
        yield return Frames(2);
        Assert.AreEqual("Music missing. Run tools/make_live_audio.py.", boot.Hud.LoadingText);
    }
}
