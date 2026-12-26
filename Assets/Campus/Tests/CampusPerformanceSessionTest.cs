using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;
using Object = UnityEngine.Object;

/// <summary>
/// The shared performance framework (M17.0, #63): PerformanceSession against a fake show and a fake walk, so it needs no
/// game data: gating (out of reach, a menu or the map open, the walk busy), the show and song pickers, cancel while
/// loading, failures giving the walk back (camera, her, her outfit, the members, the crowd), Esc, Replay and Next song,
/// the members hidden and shown, the crowd hook; PerformanceAudio's segments and streaming on a generated WAV. Then
/// FakeShowOnTheWalk drives a fake show through the real walk (stage 38): its venue, the CampusMenu picker, a member of
/// the living campus hidden and back, the crowd's hook, the HUD's concert bar with its note chip (the `performance-framework`
/// clip and out/performance_note.png).
///   [CAMPUS_HUD_SHOTS=1] node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusPerformanceSessionTest \
///     -testResults "$PWD/out/session.xml" -logFile "$PWD/out/session.log"
/// </summary>
public class CampusPerformanceSessionTest : CampusPlayModeTest
{
    sealed class Track : IPerformanceTrack
    {
        public float seconds, length = 10;
        public bool disposed;
        public Exception fail;
        public (float position, float length) Read() => fail != null ? throw fail : (seconds, length);
        public void Dispose() => disposed = true;
    }

    sealed class Show : IPerformanceShow
    {
        public string Title { get; set; } = "Fake show";
        public string Subtitle { get; set; } = "Test venue · 2026-12-25";
        public readonly List<PerformanceSong> songs = new List<PerformanceSong>();
        public IReadOnlyList<PerformanceSong> Songs => songs;
        public int[] members = Array.Empty<int>();
        public IReadOnlyCollection<int> HiddenMembers(PerformanceSong song) => members;
        public bool Crowd { get; set; }
        public bool Preparing { get; set; }
        public bool easeBack = true;
        public ViewLimits Limits => new ViewLimits(30, -5, 10, -1, 3, easeBack);
        public string[] views;
        public IReadOnlyList<string> Views => views;
        public bool Walkable { get; set; }
        public bool HidesPlayer { get; set; } = true;
        public Func<PerformanceSong, Track> open = _ => new Track();
        public readonly List<Track> tracks = new List<Track>();
        public readonly List<PerformanceSong> begun = new List<PerformanceSong>();
        public int ended, unloaded;
        public bool failBegin, failEnd;
        public float drawnAt = -1;
        public ViewAdjust view;
        public Vector3 centre = new Vector3(0, 0, 20);

        public Show(params string[] titles)
        {
            foreach (var t in titles) songs.Add(new PerformanceSong { Title = t, Subtitle = Title, Length = 180 });
        }

        public Track Last => tracks[tracks.Count - 1];

        public IPerformanceTrack OpenTrack(Camera camera, PerformanceSong song)
        {
            var t = open(song);
            tracks.Add(t);
            return t;
        }

        public void Begin(Camera camera, PerformanceSong song)
        {
            if (failBegin) throw new InvalidOperationException("the set fell over");
            begun.Add(song);
            camera.fieldOfView = 30;
        }

        // A slow turn round the venue, the audience's drag added to it.
        public void Draw(Camera camera, float seconds, ViewAdjust adjust)
        {
            drawnAt = seconds;
            view = adjust;
            var turn = Quaternion.Euler(0, seconds * 12 + adjust.Yaw, 0);
            camera.transform.position = centre + turn * new Vector3(0, 3 + adjust.Pitch * 0.05f, -9 - adjust.Distance);
            camera.transform.LookAt(centre + Vector3.up * 1.2f);
        }

        public void End()
        {
            ended++;
            if (failEnd) throw new InvalidOperationException("the set wouldn't come down");
        }
        public void Unload() => unloaded++;
        public string Describe(Exception error) => "Fake failed: " + error.Message;
    }

    sealed class Host : IPerformanceHost
    {
        public Camera Camera { get; set; }
        public bool FollowEnabled { get; set; } = true;
        public bool Held { get; set; }
        public int stoodStill;
        public void StandStill() => stoodStill++;
        public Transform Player { get; set; }
        public string Place { get; set; } = "38";
        public bool menuOpen, mapOpen, busy;
        public bool Blocked => menuOpen || mapOpen || busy;
        public WalkPose Pose
        {
            get => new WalkPose { At = Player.position, Yaw = Player.eulerAngles.y, ViewYaw = viewYaw };
            set { Player.SetPositionAndRotation(value.At, Quaternion.Euler(0, value.Yaw, 0)); viewYaw = value.ViewYaw; poseSet++; }
        }
        public float viewYaw;
        public int poseSet;
        public bool PointerOnUi() => false;
        public KeyCode? key;
        public bool KeyDown(KeyCode k) => key == k;
        public string Outfit { get; set; } = "3d_costume_1006103101";
        public readonly List<string> worn = new List<string>();
        public void Wear(string costume) { worn.Add(costume); Outfit = costume; }
        public readonly HashSet<int> hidden = new HashSet<int>();
        public readonly List<string> calls = new List<string>();
        public void HideMembers(IReadOnlyCollection<int> members) { hidden.UnionWith(members); calls.Add("hide " + string.Join(",", members)); }
        public void ShowMembers() { hidden.Clear(); calls.Add("show"); }
        public readonly List<bool> crowd = new List<bool>();
        public void SetCrowd(bool performing) => crowd.Add(performing);
        public string pickerTitle;
        public IList<CampusMenu.Item> picker;
        public void ShowPicker(string title, IList<CampusMenu.Item> items) { pickerTitle = title; picker = items; }
        public void HidePicker() => picker = null;
    }

    Host host;
    PerformanceSession session;
    Renderer body;
    readonly Vector3 walkAt = new Vector3(1, 1.6f, -3);
    readonly Quaternion walkTurn = Quaternion.Euler(8, 20, 0);
    const float WalkLens = 45;

    void Setup()
    {
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        cam.transform.SetPositionAndRotation(walkAt, walkTurn);
        cam.fieldOfView = WalkLens;
        var player = GameObject.CreatePrimitive(PrimitiveType.Capsule);
        player.name = "Fake player";
        body = player.GetComponent<Renderer>();
        host = new Host { Camera = cam, Player = player.transform };
        session = new GameObject("Fake session").AddComponent<PerformanceSession>();
        session.Host = host;
    }

    protected override IEnumerator TearDownMore()
    {
        if (session != null) Object.Destroy(session.gameObject);
        if (host?.Player != null) Object.Destroy(host.Player.gameObject);
        yield return null;
    }

    PerformanceVenues.Venue AddVenue(params IPerformanceShow[] shows) =>
        session.Venues.Add("fake", "38", "Fake venue", p => Vector3.Distance(p, Vector3.zero) < 3, null, shows);

    /// <summary>The walk as it was before the show: the camera's pose and lens, her shown and free, the members, no crowd left on.</summary>
    void AssertWalkBack(string when)
    {
        Assert.IsFalse(session.Active, when);
        Assert.IsTrue(host.FollowEnabled, $"{when}: follow camera");
        Assert.IsFalse(host.Held, $"{when}: held");
        Assert.IsFalse(body.forceRenderingOff, $"{when}: she's still hidden");
        Assert.Less(Vector3.Distance(walkAt, host.Camera.transform.position), 1e-4f, $"{when}: camera position");
        Assert.Less(Quaternion.Angle(walkTurn, host.Camera.transform.rotation), 0.01f, $"{when}: camera rotation");
        Assert.AreEqual(WalkLens, host.Camera.fieldOfView, 1e-4f, $"{when}: lens");
        Assert.IsEmpty(host.hidden, $"{when}: members still hidden");
        Assert.IsTrue(host.crowd.Count == 0 || !host.crowd[host.crowd.Count - 1], $"{when}: crowd left on");
    }

    static IEnumerator Frames(int n)
    {
        for (int i = 0; i < n; i++) yield return null;
    }

    [UnityTest, Timeout(60000)]
    public IEnumerator GatingPickerReplayNextEsc()
    {
        Setup();
        var show = new Show("Opening", "Second song", "Finale") { members = new[] { 1041, 1042 }, Crowd = true };
        show.songs[2].Note = PerformanceSong.NoSongLighting;
        var venue = AddVenue(show);

        // Out of reach, in another place, or with the walk taken: no venue, E does nothing.
        host.Player.position = new Vector3(0, 0, 5);
        Assert.IsNull(session.VenueHere, "out of reach");
        Assert.IsFalse(session.Interact());
        host.Player.position = new Vector3(1, 0, 1);
        host.Place = "06";
        Assert.IsNull(session.VenueHere, "another place");
        host.Place = "38";
        host.menuOpen = true;
        Assert.IsNull(session.VenueHere, "a menu open");
        Assert.IsFalse(session.Interact());
        host.menuOpen = false;
        host.mapOpen = true;
        Assert.IsFalse(session.Interact(), "the map open");
        host.mapOpen = false;
        host.busy = true;
        Assert.IsFalse(session.Interact(), "the walk busy");
        host.busy = false;
        Assert.AreSame(venue, session.VenueHere);

        // Several songs: the picker first, the show's songs with their lengths and notes.
        Assert.IsTrue(session.Interact());
        Assert.IsFalse(session.Active);
        Assert.AreEqual("Fake show", host.pickerTitle);
        Assert.AreEqual(3, host.picker.Count);
        Assert.AreEqual("Second song", host.picker[1].label);
        StringAssert.Contains("3:00", host.picker[1].sub);
        Assert.AreEqual(PerformanceSong.NoSongLighting, host.picker[2].chip);
        Assert.IsNull(host.picker[0].chip);
        host.picker[1].pick();
        Assert.IsNull(host.picker, "the picker closes");
        Assert.IsTrue(session.Active);
        Assert.AreSame(show, session.Show);
        Assert.AreEqual(1, session.SongIndex);
        Assert.AreSame(show.songs[1], show.begun.Single());
        Assert.AreEqual("Second song", session.Title);
        Assert.AreEqual("Fake show", session.Subtitle);
        Assert.IsNull(session.Note);
        Assert.IsFalse(host.FollowEnabled);
        Assert.IsTrue(host.Held);
        Assert.Greater(host.stoodStill, 0, "leftover stride");
        Assert.IsTrue(body.forceRenderingOff, "she watches hidden");
        CollectionAssert.AreEquivalent(new[] { 1041, 1042 }, host.hidden);
        CollectionAssert.AreEqual(new[] { true }, host.crowd);
        Assert.IsNull(session.VenueHere, "no second start");
        Assert.IsFalse(session.Interact());

        // While the show prepares (its performers loading) the clock waits; then it drives the show, the audience's drag
        // clamped to the show's limits.
        show.Preparing = true;
        show.Last.seconds = 5;
        float drawn = show.drawnAt;
        yield return Frames(3);
        Assert.AreEqual(0, session.Seconds, "the clock waits while the show prepares");
        Assert.AreEqual(drawn, show.drawnAt);
        show.Preparing = false;
        show.Last.seconds = 2;
        yield return null;
        Assert.AreEqual(2, session.Seconds);
        Assert.AreEqual(10, session.Duration);
        Assert.AreEqual(2, show.drawnAt);
        session.MoveView(50, 0, 0);
        yield return null;
        Assert.AreEqual(30, show.view.Yaw, 1e-4f, "drag beyond the limit");

        // Next song: a new track, the old song taken down, the walk still locked and the adjustment cleared.
        Assert.IsTrue(session.HasNextSong);
        Assert.IsTrue(session.OffersSongs);
        var first = show.Last;
        host.calls.Clear();
        Assert.IsTrue(session.NextSong());
        Assert.IsTrue(first.disposed);
        Assert.AreEqual(1, show.ended);
        Assert.AreSame(show.songs[2], show.begun[1]);
        Assert.AreEqual(2, session.SongIndex);
        Assert.AreEqual(0, session.Seconds);
        Assert.AreEqual(PerformanceSong.NoSongLighting, session.Note);
        CollectionAssert.AreEqual(new[] { "show", "hide 1041,1042" }, host.calls, "the next song's performers");
        Assert.IsFalse(host.FollowEnabled);
        Assert.IsTrue(host.Held);
        Assert.IsFalse(session.HasNextSong);
        Assert.IsFalse(session.NextSong(), "none after the last");
        show.Last.seconds = 0.5f;
        yield return null;
        Assert.AreEqual(0, show.view.Yaw, 1e-4f, "the adjustment cleared");

        // Replay: the same song from its start; R does it too, N does nothing after the last song.
        Assert.IsTrue(session.Replay());
        Assert.AreEqual(3, show.begun.Count);
        Assert.AreSame(show.songs[2], show.begun[2]);
        Assert.AreEqual(2, show.ended);
        host.key = KeyCode.R;
        yield return null;
        host.key = null;
        Assert.AreEqual(4, show.begun.Count, "R");
        host.key = KeyCode.N;
        yield return null;
        host.key = null;
        Assert.AreEqual(4, show.begun.Count, "N after the last song");
        Assert.AreEqual(0, show.unloaded, "unloaded before leaving");

        // Esc: back to the walk, the show taken down and unloaded.
        host.key = KeyCode.Escape;
        yield return null;
        host.key = null;
        AssertWalkBack("Esc");
        Assert.AreEqual(4, show.ended);
        Assert.AreEqual(1, show.unloaded);
        Assert.IsTrue(show.tracks.All(t => t.disposed));
        CollectionAssert.AreEqual(new[] { true, false }, host.crowd);
        Assert.IsEmpty(host.worn, "her outfit didn't change");
        Assert.AreSame(venue, session.VenueHere, "startable again");
    }

    [UnityTest, Timeout(60000)]
    public IEnumerator ViewsAndWalkingInTheCrowd()
    {
        Setup();
        var show = new Show("Song", "Next") { members = new[] { 1041 }, views = new[] { "Arena", "Stand" }, Walkable = true, easeBack = false };
        AddVenue(show);
        host.Player.position = new Vector3(1, 0, 0);
        Assert.IsTrue(session.Interact());
        host.picker[0].pick();
        Assert.IsTrue(session.Active);

        // The show's views: the first, V to the next (and round), the drag cleared on a switch and held where it's left.
        Assert.IsTrue(session.OffersViews);
        Assert.AreEqual("Arena", session.ViewName);
        show.Last.seconds = 1;
        session.MoveView(12, 0, 0);
        for (int i = 0; i < 4; i++) { show.Last.seconds += 1.5f; yield return null; }
        Assert.AreEqual(12, show.view.Yaw, 1e-4f, "the game's fixed camera keeps the angle it's given");
        host.key = KeyCode.V;
        yield return null;
        host.key = null;
        yield return null;
        Assert.AreEqual(1, session.ViewIndex);
        Assert.AreEqual("Stand", session.ViewName);
        Assert.AreEqual(1, show.view.View);
        Assert.AreEqual(0, show.view.Yaw, 1e-4f, "a new view starts at its own angle");
        Assert.IsTrue(session.NextView());
        Assert.AreEqual(0, session.ViewIndex, "round to the first");

        // G: walking in the crowd (the follow camera and her steps, her shown: she isn't performing), G again back.
        Assert.IsTrue(session.CanWalk);
        host.key = KeyCode.G;
        yield return null;
        host.key = null;
        Assert.IsTrue(session.Walking);
        Assert.IsTrue(host.FollowEnabled);
        Assert.IsFalse(host.Held);
        Assert.IsFalse(body.forceRenderingOff, "she walks in the crowd as herself");
        yield return null;
        Assert.IsTrue(show.view.Walking, "the show leaves the camera alone");
        Assert.AreEqual(WalkLens, host.Camera.fieldOfView, 1e-4f, "the walk's own lens while she walks");
        // V while walking: back to the view she left, not the next one
        host.key = KeyCode.V;
        yield return null;
        host.key = null;
        Assert.IsFalse(session.Walking);
        Assert.AreEqual(0, session.ViewIndex, "the view she left");
        Assert.IsTrue(session.SetWalking(true));
        host.Player.position = new Vector3(4, 0, 9);
        host.viewYaw = 77;
        Assert.IsTrue(session.SetWalking(false));
        Assert.IsFalse(host.FollowEnabled);
        Assert.IsTrue(host.Held);
        Assert.IsTrue(body.forceRenderingOff, "hidden again watching");
        Assert.IsTrue(session.SetWalking(true));

        // Next song keeps her walking, shown.
        Assert.IsTrue(session.NextSong());
        Assert.IsTrue(session.Walking);
        Assert.IsFalse(body.forceRenderingOff, "shown, walking on into the next song");

        // Leave: back where she stood when it started, the follow camera's angle too.
        session.Leave();
        AssertWalkBack("Leave after walking");
        Assert.IsFalse(session.Walking);
        Assert.AreEqual(1, host.poseSet);
        Assert.Less(Vector3.Distance(new Vector3(1, 0, 0), host.Player.position), 1e-4f, "where she stood");
        Assert.AreEqual(0, host.viewYaw, 1e-4f);

        // A show that leaves her where she stands, one of the crowd (The Buds): shown while she watches, and after.
        var crowdShow = new Show("Only") { Title = "In the crowd", HidesPlayer = false, members = new[] { 1031 } };
        session.Venues.Add("fake", "38", "Fake venue", p => true, null, crowdShow);
        Assert.IsTrue(session.Interact());
        Assert.IsTrue(session.Active);
        Assert.IsTrue(host.Held);
        Assert.IsFalse(body.forceRenderingOff, "she watches as herself");
        session.Leave();
        AssertWalkBack("Leave a show she watched as herself");

        // A show without views or walking: V and G do nothing, and its pose isn't touched.
        var plain = new Show("Only") { Title = "Plain" };
        session.Venues.Add("fake", "38", "Fake venue", p => true, null, plain);
        Assert.IsTrue(session.Interact());
        Assert.IsFalse(session.OffersViews);
        Assert.IsNull(session.ViewName);
        Assert.IsFalse(session.CanWalk);
        Assert.IsFalse(session.SetWalking(true));
        Assert.IsFalse(session.NextView());
        session.Leave();
        Assert.AreEqual(1, host.poseSet, "a show she didn't walk in leaves her where she is");
    }

    [UnityTest, Timeout(60000)]
    public IEnumerator ShowPickerAndOneSongShows()
    {
        Setup();
        var single = new Show("Only song") { Title = "One-song show" };
        var several = new Show("First", "Second") { Title = "Two-song show" };
        AddVenue(single, several);
        host.Player.position = Vector3.zero;

        // A venue with several shows: its shows first; a show with one song starts as it's picked.
        Assert.IsTrue(session.Interact());
        Assert.AreEqual("Fake venue", host.pickerTitle);
        CollectionAssert.AreEqual(new[] { "One-song show", "Two-song show" }, host.picker.Select(i => i.label));
        host.picker[0].pick();
        Assert.IsNull(host.picker);
        Assert.AreSame(single, session.Show);
        Assert.IsFalse(session.OffersSongs, "no Replay or Next song for one song");
        Assert.IsEmpty(host.crowd, "a show without the crowd leaves it alone");
        Assert.IsFalse(host.calls.Any(c => c.StartsWith("hide")), "no performers to hide");
        session.Leave();
        AssertWalkBack("Leave");
        yield return null;

        // A show with several songs: its songs next.
        Assert.IsTrue(session.Interact());
        host.picker[1].pick();
        Assert.AreEqual("Two-song show", host.pickerTitle);
        Assert.AreEqual(2, host.picker.Count);
        host.picker[0].pick();
        Assert.AreSame(several, session.Show);
        Assert.AreEqual(0, session.SongIndex);
        session.Leave();

        // One show with one song starts at once (Hikari).
        session.Venues.Add("fake", "38", "Fake venue", p => true, null, single);
        host.picker = null;
        Assert.IsTrue(session.Interact());
        Assert.IsNull(host.picker, "no picker for a single song");
        Assert.IsTrue(session.Active);
        session.Leave();

        // A venue whose stage is gone is out of reach.
        var stage = new GameObject("Fake stage");
        session.Venues.Add("fake", "38", "Fake venue", p => true, stage, single);
        Assert.IsNotNull(session.VenueHere);
        Object.Destroy(stage);
        yield return null;
        Assert.IsNull(session.VenueHere, "destroyed stage");
        session.Venues.RemovePlace("38");
        Assert.IsEmpty(session.Venues.All);

        // A show without songs (yet) is no show: no venue of only such shows, and the picker leaves it out.
        var empty = new Show() { Title = "Not loaded" };
        session.Venues.Add("fake", "38", "Fake venue", p => true, null, empty);
        Assert.IsNull(session.VenueHere, "a venue whose shows have no songs");
        session.Venues.Add("fake", "38", "Fake venue", p => true, null, empty, single);
        host.picker = null;
        Assert.IsTrue(session.Interact());
        Assert.IsNull(host.picker, "only one show with songs: it starts");
        Assert.AreSame(single, session.Show);
        session.Leave();
    }

    [UnityTest, Timeout(60000)]
    public IEnumerator CancelFailureAndEnd()
    {
        Setup();
        var show = new Show("Song") { members = new[] { 1043 }, Crowd = true };
        AddVenue(show);
        host.Player.position = Vector3.zero;

        // Cancel while loading: a track still preparing reads zero length.
        show.open = _ => new Track { length = 0 };
        Assert.IsTrue(session.Interact());
        yield return Frames(3);
        Assert.IsTrue(session.Active);
        Assert.AreEqual(0, session.Duration);
        session.Leave();
        Assert.IsTrue(show.Last.disposed, "cancel while loading");
        Assert.AreEqual(1, show.ended);
        Assert.AreEqual(1, show.unloaded);
        AssertWalkBack("cancel while loading");

        // The track can't open (a missing file): nothing of the walk changes, the error shows.
        host.calls.Clear();
        host.crowd.Clear();
        show.open = _ => throw new FileNotFoundException("no song.ogg");
        Assert.IsFalse(session.Interact());
        Assert.AreEqual("Fake failed: no song.ogg", session.Error);
        Assert.AreSame(show, session.FailedShow);
        Assert.IsEmpty(host.calls);
        Assert.IsEmpty(host.crowd);
        AssertWalkBack("missing file");

        // The show fails once the walk is locked: everything comes back.
        show.open = _ => new Track();
        show.failBegin = true;
        Assert.IsFalse(session.Interact());
        StringAssert.Contains("the set fell over", session.Error);
        Assert.IsTrue(show.Last.disposed);
        CollectionAssert.AreEqual(new[] { true, false }, host.crowd);
        AssertWalkBack("failed Begin");
        show.failBegin = false;

        // The track fails mid-song, and her outfit changed meanwhile: back to the walk in her own clothes.
        host.crowd.Clear();
        Assert.IsTrue(session.Interact());
        Assert.IsNull(session.Error, "a new start clears the error");
        host.Outfit = "3d_costume_1006104101";
        show.Last.seconds = 3;
        yield return null;
        show.Last.fail = new IOException("Playback stalled");
        yield return null;
        AssertWalkBack("failed track");
        StringAssert.Contains("Playback stalled", session.Error);
        CollectionAssert.AreEqual(new[] { "3d_costume_1006103101" }, host.worn);

        // A show that never finishes preparing fails after the timeout, and gives the walk back.
        show.Preparing = true;
        session.PrepareTimeout = 0.3f;
        Assert.IsTrue(session.Interact());
        for (float t = 0; t < 5 && session.Active; t += Time.unscaledDeltaTime) yield return null;
        AssertWalkBack("stuck preparing");
        StringAssert.Contains("too long", session.Error);
        show.Preparing = false;
        session.PrepareTimeout = 120;

        // The song's end leaves on its own.
        Assert.IsTrue(session.Interact());
        show.Last.seconds = show.Last.length;
        yield return null;
        AssertWalkBack("the song's end");

        // Next song's track can't open: back to the walk too.
        var two = new Show("A", "B");
        session.Venues.Add("fake", "38", "Fake venue", p => true, null, two);
        Assert.IsTrue(session.Interact());
        host.picker[0].pick();
        two.open = _ => throw new IOException("no B");
        Assert.IsFalse(session.NextSong());
        AssertWalkBack("failed Next song");
        Assert.AreEqual(1, two.unloaded);

        // A song that throws coming down is logged and ended once; Next song goes on, Leave still gives the walk back.
        two.open = _ => new Track();
        two.failEnd = true;
        Assert.IsTrue(session.Interact());
        host.picker[0].pick();
        int ended = two.ended;
        Assert.IsTrue(session.NextSong());
        Assert.AreEqual(ended + 1, two.ended);
        Assert.AreEqual(1, session.SongIndex);
        session.Leave();
        Assert.AreEqual(ended + 2, two.ended, "each song ended once");
        AssertWalkBack("End throwing");
    }

    static string SilentWave(string name, int seconds)
    {
        Directory.CreateDirectory(BundleStore.OutDir);
        var path = Path.Combine(BundleStore.OutDir, name);
        int bytes = 16000 * seconds;
        using var wave = new BinaryWriter(File.Create(path));
        wave.Write("RIFF".ToCharArray());
        wave.Write(36 + bytes);
        wave.Write("WAVEfmt ".ToCharArray());
        wave.Write(16);
        wave.Write((short)1);
        wave.Write((short)1);
        wave.Write(8000);
        wave.Write(16000);
        wave.Write((short)2);
        wave.Write((short)16);
        wave.Write("data".ToCharArray());
        wave.Write(bytes);
        wave.Write(new byte[bytes]);
        return path;
    }

    // A segment of a file: its clock counts from the segment's start and ends at its length, the file playing on past it.
    static IEnumerator Segment(Camera cam, string path, float start, float length, bool stream, float file)
    {
        using var music = new PerformanceAudio(cam, path, start, length, stream);
        Assert.AreEqual(stream, music.Streams);
        var read = music.Read();
        for (int i = 0; i < 600 && read.length == 0; i++)
        {
            yield return null;
            read = music.Read();
        }
        Assert.Greater(read.length, 0, "never ready");
        var source = cam.GetComponent<AudioSource>();
        source.mute = true;
        float expected = length > 0 ? Mathf.Min(length, file - start) : file - start;
        Assert.AreEqual(expected, read.length, 0.05f, "the segment's length");
        while (read.position < Mathf.Min(0.25f, expected / 2))
        {
            yield return null;
            read = music.Read();
        }
        Assert.AreEqual((float)source.timeSamples / source.clip.frequency - start, read.position, 1f / 30, "the clock from the segment's start");
        Assert.Greater(source.timeSamples, (int)(start * source.clip.frequency), "played from the segment's start");
        Debug.Log($"CAMPUS audio segment {Path.GetFileName(path)} from {start} s (stream {stream}): {read.position:F3}/{read.length:F3} s");
        if (expected > 2) yield break;
        for (float t = 0; t < expected + 2 && read.position < read.length; t += Time.unscaledDeltaTime)
        {
            yield return null;
            read = music.Read();
        }
        Assert.AreEqual(read.length, read.position, "the segment's end");
        if (length > 0) Assert.IsFalse(source.isPlaying, "stopped at the segment's end");
    }

    [UnityTest, Timeout(120000)]
    public IEnumerator AudioSegmentsAndStreaming()
    {
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var path = SilentWave("segment.wav", 3);
        yield return Segment(cam, path, 0.5f, 1, false, 3);
        yield return null;
        Assert.IsNull(cam.GetComponent<AudioSource>());
        yield return Segment(cam, path, 1.25f, 1, true, 3);
        yield return null;
        Assert.IsNull(cam.GetComponent<AudioSource>(), "a streamed track cleans up");
        Assert.IsNull(cam.GetComponent<AudioListener>());

        Assert.Throws<ArgumentOutOfRangeException>(() => new PerformanceAudio(cam, path, -1));
        using (var late = new PerformanceAudio(cam, path, 5))
        {
            Exception error = null;
            for (int i = 0; i < 600 && error == null; i++)
            {
                try { late.Read(); }
                catch (IOException e) { error = e; }
                if (error == null) yield return null;
            }
            Assert.IsNotNull(error, "a song starting after the track's end");
            StringAssert.Contains("after the track's end", error.Message);
        }
        using (var small = new PerformanceAudio(cam, path)) Assert.IsFalse(small.Streams, "a small file is decoded whole");

        // The private Ogg, if it's here: a streamed segment from 25 s (a long concert's songs are cut like this).
        if (!File.Exists(PerformanceAudio.HikariPath)) yield break;
        yield return Segment(cam, PerformanceAudio.HikariPath, 25, 0, true, 288.1467f);
        yield return Segment(cam, PerformanceAudio.HikariPath, 25, 0, false, 288.1467f);
    }

    // ------------------------------------------------------------------ through the real walk

    [UnityTest, Timeout(1200000)]
    public IEnumerator FakeShowOnTheWalk()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        CampusBootstrap.VirtualStick = Vector2.zero;
        yield return null;
        var ui = new RenderTexture(1280, 720, 24);
        if (CampusPictures.HudShots) boot.Hud.Panel.targetTexture = ui;
        try
        {
            for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
            Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
            Assert.IsNotNull(boot.Performance, "Hikari's show from the venues (run uv run tools/make_manifest.py)");
            Assert.AreEqual(1, boot.Performances.Venues.All.Count(v => v.Place == CampusBootstrap.Campus && v.Shows.Any(x => x is HikariPerformance)), "Hikari's venue");

            // Ginko is built near the gate (CampusLivingTest): stand 7 m from her, the venue there.
            var ginko = boot.Slots.First(s => s.data.cid == 1041);
            float waited = 0;
            while (ginko.member == null && waited < 120) { yield return null; waited += Time.deltaTime; }
            Assert.IsNotNull(ginko.member, "Ginko wasn't built near the gate");
            var her = ginko.member.transform.position;
            var stand = boot.NavMesh.SampleFloor(her + new Vector3(0, 0, 7), 4);
            boot.Player.PlaceAt(stand, 180);
            boot.Follow.yaw = Quaternion.LookRotation(her - stand).eulerAngles.y;
            yield return Frames(10);
            var fake = new Show("Opening", "Second song", "Finale") { Title = "Fake concert", members = new[] { 1041 }, Crowd = true, centre = her };
            foreach (var song in fake.songs) song.Subtitle = "Fake concert · 2026-12-25";
            fake.songs[0].Note = PerformanceSong.NoSongLighting;
            // (a fake show at her spot, its camera turning round Ginko, whom it hides)
            boot.Performances.Venues.Add("fake", CampusBootstrap.Campus, "Fake venue",
                p => Vector3.Distance(p, stand) < 3, null, fake);
            yield return Frames(2); // (the HUD's prompt is written in its Update)
            Assert.IsNotNull(boot.Performances.VenueHere, "the fake venue in reach");
            if (boot.Near == null) Assert.AreEqual("Start performance", boot.Hud.PromptText);
            boot.Hud.ToggleMap();
            Assert.IsFalse(boot.Interact(), "the map open");
            boot.Hud.ToggleMap();

            var clip = ClipRecorder.Begin("performance-framework", cam, ui);
            yield return Frames(30);
            var shown = ginko.member.GetComponentsInChildren<Renderer>(true).Where(r => !r.forceRenderingOff).ToArray();
            Assert.IsNotEmpty(shown);
            var before = cam.transform.position;
            float lens = cam.fieldOfView;

            // The song picker in the walk's menu; picking starts it.
            Assert.IsTrue(boot.Performances.Interact());
            Assert.IsTrue(boot.Menu.Open);
            Assert.AreEqual(3, boot.Menu.Count);
            Assert.IsFalse(boot.Performing);
            yield return Frames(30);
            boot.Menu.Pick(0);
            Assert.IsTrue(boot.Performing);
            Assert.IsFalse(boot.Menu.Open);
            Assert.IsTrue(boot.Player.held);
            Assert.IsFalse(boot.Follow.enabled);
            Assert.IsTrue(shown.All(r => r.forceRenderingOff), "the performer's walking copy is hidden");
            CollectionAssert.AreEquivalent(new[] { 1041 }, boot.HiddenMembers);
            if (boot.Crowd != null) Assert.IsTrue(boot.Crowd.PerformanceActive, "the crowd's hook");
            yield return Frames(2);
            Assert.AreEqual("Opening", boot.Hud.ConcertTitle);
            Assert.AreEqual("Fake concert · 2026-12-25", boot.Hud.ConcertSubtitle);
            Assert.AreEqual(PerformanceSong.NoSongLighting, boot.Hud.ConcertNote);
            Assert.IsTrue(boot.Hud.ConcertOffersSongs);
            var note = boot.Hud.ConcertNoteBounds;
            Assert.Greater(note.width, 100, "the note chip is laid out");
            Assert.Greater(note.height, 10);
            Assert.IsTrue(boot.Hud.ScreenBounds.Contains(note.min) && boot.Hud.ScreenBounds.Contains(note.max), "the chip on screen");
            for (int i = 0; i < 60; i++) { fake.Last.seconds = i / 30f; yield return null; }
            CampusPictures.Shot(cam, "performance_note", 1280, 720, ui);
            for (int i = 60; i < 90; i++) { fake.Last.seconds = i / 30f; yield return null; }

            // Next song: its title, no note.
            Assert.IsTrue(boot.Performances.NextSong());
            for (int i = 0; i < 60; i++) { fake.Last.seconds = 6 + i / 30f; yield return null; }
            Assert.AreEqual("Second song", boot.Hud.ConcertTitle);
            Assert.IsNull(boot.Hud.ConcertNote);

            // Esc: back to the walk, Ginko shown again, the crowd's hook off.
            boot.KeyDown = k => k == KeyCode.Escape;
            yield return null;
            boot.KeyDown = _ => false;
            Assert.IsFalse(boot.Performing);
            Assert.IsTrue(shown.All(r => !r.forceRenderingOff), "Ginko shown again");
            Assert.IsEmpty(boot.HiddenMembers);
            if (boot.Crowd != null) Assert.IsFalse(boot.Crowd.PerformanceActive);
            Assert.IsTrue(boot.Follow.enabled);
            Assert.IsFalse(boot.Player.held);
            Assert.AreEqual(lens, cam.fieldOfView, 0.01f);
            Assert.Less(Vector3.Distance(before, cam.transform.position), 0.05f);
            Assert.AreEqual(1, fake.unloaded);
            yield return Frames(30);
            clip.End();
        }
        finally
        {
            boot.Hud.Panel.targetTexture = null;
            ui.Release();
            Object.Destroy(ui);
        }
    }
}
