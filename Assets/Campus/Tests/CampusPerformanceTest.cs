using System.Collections;
using System.IO;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

public class CampusPerformanceTest : CampusPlayModeTest
{
    // Exercise the real loader, DSP start and sample cursor even on checkouts without
    // a private song. In that case use one second of silent PCM in the test output.
    [UnityTest, Timeout(60000)]
    public IEnumerator AudioClock()
    {
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        string path = PerformanceAudio.HikariPath;
        if (!File.Exists(path))
        {
            Directory.CreateDirectory(BundleStore.OutDir);
            path = Path.Combine(BundleStore.OutDir, "clock.wav");
            using var wave = new BinaryWriter(File.Create(path));
            wave.Write("RIFF".ToCharArray());
            wave.Write(16036);
            wave.Write("WAVEfmt ".ToCharArray());
            wave.Write(16);
            wave.Write((short)1);
            wave.Write((short)1);
            wave.Write(8000);
            wave.Write(16000);
            wave.Write((short)2);
            wave.Write((short)16);
            wave.Write("data".ToCharArray());
            wave.Write(16000);
            wave.Write(new byte[16000]);
        }
        using (var music = new PerformanceAudio(cam, path))
        {
            var first = music.Read();
            while (first.length == 0)
            {
                yield return null;
                first = music.Read();
            }
            var source = cam.GetComponent<AudioSource>();
            source.mute = true;
            Assert.AreEqual(1, Object.FindObjectsOfType<AudioListener>().Length);
            var sample = first;
            while (sample.position < 0.25f)
            {
                yield return null;
                sample = music.Read();
            }
            Assert.Greater(source.timeSamples, 0);
            Assert.AreEqual((float)source.timeSamples / source.clip.frequency, sample.position, 1f / 30);
            Debug.Log($"CAMPUS audio {Path.GetFileName(path)} {sample.position:F3}/{sample.length:F3}s");
        }
        yield return null;
        Assert.IsNull(cam.GetComponent<AudioSource>());
        Assert.IsNull(cam.GetComponent<AudioListener>());
    }

    sealed class Clock : IPerformanceTrack
    {
        public float seconds;
        public bool disposed;
        public float length = 288.1467f;
        public (float position, float length) Read() => (seconds, length);
        public void Dispose() => disposed = true;
    }

    static void Picture(Camera cam, string name, bool blue, bool gold)
    {
        Shot(cam, "hikari_" + name, 1280, 720, image =>
        {
            int cool = 0, warm = 0, error = 0;
            // During the wave only the far rings are blue. Once gold fills the field
            // exclude the upper half, where a floating screen may itself show blue.
            var pixels = image.GetPixels32();
            int count = blue ? pixels.Length : pixels.Length / 2;
            for (int n = 0; n < count; n++)
            {
                var p = pixels[n];
                if (p.b > 150 && p.b > p.r + 75 && p.g > 75) cool++;
                if (p.r > 185 && p.r > p.b + 100 && p.g > 110) warm++;
                if (p.r > 240 && p.b > 240 && p.g < 20) error++;
            }
            int threshold = image.width * image.height / 100;
            Assert.AreEqual(blue, cool > threshold, $"{name} blue lighting");
            Assert.AreEqual(gold, warm > threshold, $"{name} gold lighting");
            Assert.Less(error, 100, $"{name} error shader");
        });
    }

    [UnityTest, Timeout(600000)]
    public IEnumerator StartWatchAndLeave()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        var stage = boot.Hikari;
        var show = boot.Performance;
        Assert.IsNotNull(show, "Run uv run tools/make_manifest.py to include the flower material");
        // Local film lettering is private. All the views here come from Unity.
        show.CreditDirectory = null;
        show.DancePath = null; // This test checks the floor, sky and gallery without occlusion.
        var open = show.OpenTrack;
        Assert.IsFalse(boot.Interact(), "started away from the stage");
        Vector3 At(float x, float y, float z) => stage.transform.TransformPoint(new Vector3(x, y, z));
        Assert.IsFalse(stage.InReach(At(0, 0, 7.1f)), "behind the wall");
        Assert.IsFalse(stage.InReach(At(0, 0.9f, -7)), "wrong height");
        Assert.IsTrue(stage.InReach(At(0, 0, 0)));
        Assert.IsTrue(stage.InReach(At(0, -0.19f, -4.6f)));
        Assert.IsTrue(Physics.Raycast(At(0, 2, -8), Vector3.down, out var hit, 3));
        boot.Follow.yaw = stage.transform.eulerAngles.y;
        boot.Player.PlaceAt(hit.point, boot.Follow.yaw);
        var player = boot.Player;
        for (int i = 0; i < 10; i++) yield return null;
        var feet = player.transform.position;
        var before = cam.transform.position;
        var mask = cam.cullingMask;
        float lens = cam.fieldOfView;
        Assert.AreEqual("Start performance", boot.Hud.PromptText);
        boot.Hud.ToggleMenu();
        Assert.IsFalse(boot.Interact());
        boot.Hud.ToggleMenu();
        boot.Hud.ToggleMap();
        Assert.IsFalse(boot.Interact());
        boot.Hud.ToggleMap();

        var clock = new Clock();
        show.OpenTrack = _ => clock;
        var ui = CampusPictures.HudShots ? new RenderTexture(1280, 720, 24) : null;
        if (ui) boot.Hud.Panel.targetTexture = ui;
        try
        {
            var clip = ClipRecorder.Begin("hikari-performance", cam, ui);
            for (int i = 0; i < 30; i++) yield return null;
            boot.KeyDown = k => k == KeyCode.E;
            yield return null;
            boot.KeyDown = _ => false;
            Assert.IsTrue(boot.Performing);
            Assert.IsTrue(boot.Player.held);
            Assert.IsFalse(boot.Follow.enabled);
            Assert.IsFalse(boot.Interact(), "double start");
            yield return boot.GoTo("06");
            Assert.AreEqual(CampusBootstrap.Campus, boot.Place);
            CampusBootstrap.VirtualStick = Vector2.up;
            IEnumerator Watch(float from, int frames)
            {
                for (int i = 0; i < frames; i++)
                {
                    clock.seconds = from + i / 30f;
                    yield return null;
                }
            }
            MeshRenderer[] Screens() => stage.GetComponentsInChildren<MeshRenderer>()
                .Where(r => r.name == "Floating screen").ToArray();
            yield return Watch(0, 42);
            Shot(cam, "hikari_warm", 1280, 720);
            Assert.Greater(Vector3.Distance(cam.transform.position, stage.transform.position), 15);
            yield return Watch(1.4f, 90);
            Assert.Less(cam.transform.forward.y, -0.99f, "overhead cut");
            yield return Watch(4.4f, 72);
            Assert.Greater(cam.transform.forward.y, 0, "low angle");
            Assert.Less(Vector3.Distance(cam.transform.position, stage.transform.position), 7);
            Assert.IsEmpty(Screens(), "no projected performance over the deck");
            var eye = cam.transform.position;
            show.MoveView(12, 2, 0);
            yield return null;
            Assert.Greater(Vector3.Distance(eye, cam.transform.position), 0.5f);
            // The deeper canopy of shots 7-9, a quarter meter lower in shot 8.
            var drop = stage.transform.Find("Canopy in shots 7-9");
            Assert.IsFalse(drop.gameObject.activeSelf, "canopy of shots 7-9 before them");
            yield return Watch(HikariCamera.Seconds(418), 2);
            Assert.IsTrue(drop.gameObject.activeSelf, "canopy of shots 7-9 in shot 8");
            Assert.AreEqual(-0.25f, drop.localPosition.y, 1e-4f);
            yield return Watch(21.2f, 79);
            yield return Watch(24.4f, 69);
            Picture(cam, "blend", true, false);
            yield return Watch(26.67f, 64);
            Assert.Greater(Vector3.Distance(cam.transform.position, stage.transform.position), 20, "blue pullback");
            Picture(cam, "blue", true, false);
            Assert.IsEmpty(Screens());
            yield return Watch(67.4f, 69);
            Assert.IsEmpty(Screens());
            yield return Watch(69.7f, 82);
            var screens = Screens();
            Assert.AreEqual(25, screens.Length);
            Assert.AreEqual(25, screens.Select(r => r.sharedMaterial.mainTexture).Distinct().Count());
            Assert.IsTrue(screens.All(r => r.sharedMaterial.mainTexture is RenderTexture rt && rt.IsCreated()));
            Assert.Greater(cam.transform.forward.y, 0.2f, "up to the gallery");
            Picture(cam, "wave", true, true);
            yield return Watch(72.44f, 160);
            Picture(cam, "gold", false, true);
            var panel = screens[0].transform;
            var fixedAt = panel.position;
            show.MoveView(12, 2, 0);
            yield return null;
            Assert.Less(Vector3.Distance(fixedAt, panel.position), 0.001f, "gallery followed the camera");
            for (int i = 0; i < 50; i++)
            {
                show.MoveView(0.36f, 0.14f, -0.04f);
                clock.seconds += 1f / 30;
                yield return null;
            }
            yield return Watch(85.5f, 92);
            // Use a fixed point on the deck to separate camera rotation from
            // the two moving floor patterns. Pitch 90 has no unique yaw/roll.
            IEnumerator Through(float end)
            {
                float from = clock.seconds;
                int frames = Mathf.RoundToInt((end - from) * 30);
                for (int i = 1; i <= frames; i++)
                {
                    clock.seconds = i == frames ? end : from + i / 30f;
                    yield return null;
                }
            }
            Vector3 OnDeck() => cam.WorldToViewportPoint(At(1, 0, 0));
            yield return Watch(99.185f, 1);
            Assert.Less(cam.transform.forward.y, -0.999f);
            var beforeSpin = OnDeck();
            yield return Through(100.561f);
            Assert.That(beforeSpin.y - OnDeck().y, Is.InRange(0.061f, 0.078f), "slow overhead rotation");
            yield return Through(102.397f);
            // Source frames 2455–2526. Fitted to the sweep at 1:44. A fixed
            // point on the gallery should travel right and upward. Check both
            // speed and direction against the six-frame reference displacement.
            float eyeHeight = stage.transform.InverseTransformPoint(cam.transform.position).y;
            Assert.Less(eyeHeight, 0.45f, "begin among the flowers");
            yield return Through(103.898f);
            var marker = At(0, 3.55f, 7.8f);
            var start = cam.WorldToViewportPoint(marker);
            yield return Through(104.148f);
            var delta = cam.WorldToViewportPoint(marker) - start;
            Assert.That(delta.x, Is.InRange(0.098f, 0.112f), "gallery pan at 1:44");
            Assert.That(delta.y, Is.InRange(0.037f, 0.053f), "gallery rise at 1:44");
            yield return Through(105.358f);
            Assert.Greater(stage.transform.InverseTransformPoint(cam.transform.position).y - eyeHeight, 2.7f);
            Assert.Greater(cam.transform.forward.y, -0.42f, "still looking across the stage");
            yield return Watch(105.400f, 1);
            Assert.Less(cam.transform.forward.y, -0.999f, "overhead cut at 105.400");
            beforeSpin = OnDeck();
            yield return Through(107.735f);
            Assert.Less(OnDeck().y, beforeSpin.y - 0.15f, "clockwise spin");
            yield return Watch(110, 201);
            Assert.Greater(cam.transform.position.y - stage.transform.position.y, 9, "crane into the stars");
            yield return Watch(127, 94);
            var credit = cam.WorldToViewportPoint(Screens().Single().transform.position);
            Assert.That(credit.x, Is.InRange(0.48f, 0.52f));
            Assert.That(credit.y, Is.InRange(0.48f, 0.52f));
            var source = (RenderTexture)Screens().Single().sharedMaterial.mainTexture;
            var rendered = CampusPictures.Read(source, source.width, source.height);
            try
            {
                Shot(cam, "hikari_solo", 1280, 720, image =>
                {
                    var picture = Screens().Single().transform;
                    float error = 0;
                    for (int y = 1; y <= 8; y++)
                    for (int x = 1; x <= 12; x++)
                    {
                        float u = x / 13f, v = y / 9f;
                        var point = picture.TransformPoint(new Vector3(u - 0.5f, v - 0.5f, 0));
                        var pos = cam.WorldToViewportPoint(point);
                        var diff = image.GetPixelBilinear(pos.x, pos.y) - rendered.GetPixelBilinear(u, v);
                        error += new Vector3(diff.r, diff.g, diff.b).magnitude;
                    }
                    Assert.Less(error / 96, 0.15f, "the frame must show its own camera");
                });
                yield return Watch(130.2f, 36);
                var later = CampusPictures.Read(source, source.width, source.height);
                try
                {
                    var pixels = later.GetPixels32();
                    Assert.Greater(rendered.GetPixels32().Where((p, i) => Mathf.Abs(p.g - pixels[i].g) > 20).Count(),
                        pixels.Length / 32, "the camera inside the picture must move");
                }
                finally { Object.Destroy(later); }
            }
            finally { Object.Destroy(rendered); }
            yield return Watch(210.8f, 103);
            yield return Watch(255, 49);
            yield return Watch(275.3f, 144);
            Assert.IsEmpty(Screens());
            Shot(cam, "hikari_sunrise", 1280, 720, image =>
            {
                var sky = image.GetPixelBilinear(0.17f, 0.95f);
                Assert.Greater(sky.b, 0.35f, "missing sky over the lookout");
                Assert.Greater(sky.g, 0.25f, "error shader in the sky");
            });
            yield return Watch(281.85f, 72);
            yield return Watch(284.65f, 104);
            Assert.AreEqual(feet, player.transform.position);
            CampusBootstrap.VirtualStick = Vector2.zero;
            clock.seconds = clock.length;
            for (int i = 0; i < 20; i++) yield return null;
            Assert.Greater(Directory.GetFiles(clip.End(), "*.jpg").Length, 620);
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
        Assert.IsTrue(clock.disposed);
        Assert.IsFalse(boot.Performing);
        Assert.IsFalse(stage.transform.Find("Canopy in shots 7-9").gameObject.activeSelf, "canopy of shots 7-9 left up");
        Assert.AreSame(player, boot.Player);
        Assert.IsFalse(player.held);
        Assert.IsTrue(boot.Follow.enabled);
        Assert.AreEqual(mask, cam.cullingMask);
        Assert.AreEqual(lens, cam.fieldOfView, 0.01f, "walk lens on completion");
        Assert.Less(Vector3.Distance(before, cam.transform.position), 0.05f);
        Assert.AreEqual("Start performance", boot.Hud.PromptText);
        clock = new Clock { seconds = 26.4f };
        Assert.IsTrue(boot.Interact(), "HUD start after natural end");
        yield return null;
        boot.KeyDown = k => k == KeyCode.Escape;
        yield return null;
        boot.KeyDown = _ => false;
        Assert.IsTrue(clock.disposed);
        Assert.IsFalse(boot.Busy);
        Assert.AreEqual(mask, cam.cullingMask);
        Assert.AreEqual(lens, cam.fieldOfView, 0.01f, "walk lens on Esc");
        Assert.Less(Vector3.Distance(feet, player.transform.position), 0.04f);

        clock = new Clock { length = 0 };
        CampusBootstrap.VirtualRun = true;
        CampusBootstrap.VirtualStick = Vector2.up;
        for (int i = 0; i < 11; i++) yield return null;
        var stoppedAt = player.transform.position;
        Assert.Greater(Vector3.Distance(stoppedAt, feet), 0.1f);
        Assert.IsTrue(boot.Interact());
        CampusBootstrap.VirtualStick = Vector2.zero;
        yield return null;
        Assert.IsTrue(boot.Performing);
        show.Leave();
        Assert.IsTrue(clock.disposed, "cancel while loading");
        Assert.IsFalse(boot.Busy);
        for (int i = 0; i < 15; i++) yield return null;
        Assert.Less(Vector3.Distance(stoppedAt, player.transform.position), 0.04f, "leftover stride after leaving");
        show.OpenTrack = _ => throw new FileNotFoundException();
        Assert.IsFalse(boot.Interact());
        Assert.IsFalse(boot.Busy);
        Assert.IsNotNull(show.Error);

        // If the private Ogg is installed, also cross the first cue at normal speed.
        if (!File.Exists(PerformanceAudio.HikariPath)) yield break;
        Time.captureFramerate = 0;
        show.OpenTrack = open;
        Assert.IsTrue(boot.Interact());
        while (show.Active && show.Seconds < 0.2f)
        {
            if (cam.TryGetComponent<AudioSource>(out var pending)) pending.mute = true;
            yield return null;
        }
        Assert.IsNull(show.Error);
        var audio = cam.GetComponent<AudioSource>();
        Assert.IsNotNull(audio);
        Assert.Greater(show.Duration, 29);
        audio.timeSamples = audio.clip.frequency * 25;
        while (show.Active && show.Seconds < 28.25f) yield return null;
        Assert.IsTrue(show.Active);
        Assert.AreEqual((float)audio.timeSamples / audio.clip.frequency, show.Seconds, 0.07f);
        Debug.Log($"CAMPUS audio reveal at {show.Seconds:F3}s, sample {audio.timeSamples} / {audio.clip.frequency}Hz");
        Picture(cam, "audio_blue", true, false);
        show.Leave();
        yield return null;
        Assert.IsNull(cam.GetComponent<AudioSource>());
    }
}
