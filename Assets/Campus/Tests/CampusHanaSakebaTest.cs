using System;
using System.Collections;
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
        Assert.Greater(Range(), 25, "the opening view from the crowd");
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
        // (the first frame at or after the song's start; then every frame to its end)
        int first = (int)Math.Ceiling(HanaSakebaCamera.SongStart * 24000 / 1001);
        clock.seconds = Song(MovieTakes.MovieSeconds(first));
        for (int i = 0; i < 5; i++) yield return null;
        var clip = ClipRecorder.Begin("hanasakeba-film", cam);
        for (int k = first; Song(MovieTakes.MovieSeconds(k)) < HanaSakebaCamera.Length; k++)
        {
            clock.seconds = Song(MovieTakes.MovieSeconds(k));
            yield return null;
        }
        clip.End();
        show.Leave();
        Debug.Log($"CAMPUS film frames from {first}");
    }
}
