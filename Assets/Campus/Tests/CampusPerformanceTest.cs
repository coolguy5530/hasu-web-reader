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

    static void Picture(Camera cam, string name, bool blue, bool gold, MeshRenderer[] screens = null)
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
            if (screens == null) return;
            foreach (var screen in screens)
            {
                // Check the actual pixels. A running decoder with a transparent or magenta
                // output can otherwise look successful to the test.
                var texture = (Texture2D)screen.sharedMaterial.mainTexture;
                float diff = 0;
                for (int y = 1; y <= 8; y++)
                for (int x = 1; x <= 12; x++)
                {
                    float u = x / 13f, v = y / 9f;
                    var point = screen.transform.TransformPoint(new Vector3(u - 0.5f, v - 0.5f, 0));
                    var view = cam.WorldToViewportPoint(point);
                    diff += ((Vector4)(image.GetPixelBilinear(view.x, view.y) - texture.GetPixelBilinear(u, v))).magnitude;
                }
                Debug.Log($"CAMPUS hikari {name} screen difference {diff / 96:F3}");
                Assert.Less(diff / 96, 0.22f, "screen did not draw its source");
            }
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
        // Never put a user's private screen clips in a test picture or public PR.
        show.ScreenDirectory = Path.Combine(BundleStore.OutDir, "screen-test");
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
            yield return Watch(0, 42);
            Shot(cam, "hikari_warm", 1280, 720);
            yield return Watch(24.4f, 68);
            Picture(cam, "blend", true, false);
            yield return Watch(26.67f, 88);
            Picture(cam, "blue", true, false);
            yield return Watch(67.4f, 151);
            MeshRenderer[] Screens() => stage.GetComponentsInChildren<MeshRenderer>()
                .Where(r => r.name == "Floating screen").ToArray();
            int count = Directory.Exists(show.ScreenDirectory)
                ? Directory.GetDirectories(show.ScreenDirectory).Count(d => Directory.GetFiles(d, "*.jpg").Length > 0) : 0;
            var screens = Screens();
            Assert.AreEqual(Mathf.Min(3, count), screens.Length);
            Picture(cam, "wave", true, true, screens);
            var firstFrame = screens.Select(r => ((Texture2D)r.sharedMaterial.mainTexture).GetPixels32()).ToArray();
            yield return Watch(72.44f, 160);
            Picture(cam, "gold", false, true, screens);
            for (int i = 0; i < screens.Length; i++)
                Assert.IsFalse(firstFrame[i].SequenceEqual(((Texture2D)screens[i].sharedMaterial.mainTexture).GetPixels32()),
                    "the shot on a screen didn't advance");
            for (int i = 0; i < 50; i++)
            {
                show.MoveView(0.36f, 0.14f, -0.04f);
                clock.seconds += 1f / 30;
                yield return null;
            }
            yield return Watch(127, 94);
            Assert.AreEqual(Mathf.Min(1, count), Screens().Length);
            Shot(cam, "hikari_solo", 1280, 720);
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
        Assert.AreSame(player, boot.Player);
        Assert.IsFalse(player.held);
        Assert.IsTrue(boot.Follow.enabled);
        Assert.AreEqual(mask, cam.cullingMask);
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
