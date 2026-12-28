using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>
    /// A recorded Fes×LIVE concert on its own stage (M17a, M17c, M17d), played from the stream's recording in the local
    /// live store (LiveRecording; the members as LivePerformer, the crowd's tracks as LiveAudience where the venue has a
    /// crowd) to each song's own cut of the show's audio (tools/make_live_audio.py →
    /// ~/.cache/hasu-campus/live/&lt;live&gt;/&lt;timeline&gt;.ogg; missing, the song refuses to start). Its songs are the recording's
    /// (index.json timelines of kind song) and only they are in the picker (D12). Three venues have them:
    /// - The Buds after Snowmelt (fes-20251228) on stage 38 by the school steps, started from the gate road's front block
    ///   of the crowd (BudsShow), the crowd playing the show's tracks;
    /// - the 1st music hall's four (fes-20231030, -2, fes-20231228, fes-20240229: HallConcerts.First), started from the hall
    ///   floor in front of the stage, each in the hall's version it was held in;
    /// - the 2nd music hall's eight (HallConcerts.Second), started from its crowd's front block, each in its version, the
    ///   hall's crowd playing their tracks.
    ///
    /// A concert whose songs' own timelines survive in the game's bundles (`timelines`: The Buds', 竜胆祭's, Bloom Garden
    /// Party's) plays each song's on the venue (M17b, SongStage: the lighting, the moving lights, lasers and follow spots,
    /// the members' key light, the effects and snow, the projection and lyric screens), and its first view is the game's
    /// own camera work (the user's decision, 2026-12-25): the broadcast's switcher where the recording has one (On air:
    /// BroadcastCamera, Bloom Garden Party's camera.json), then the song's own cameras (SongCamera). Then, and for the
    /// others only, the views are the game's own fixed cameras for the stage, Arena and Stand
    /// (FesLiveFixedCamera, from the venue's 3d_cameraparam_NN as hasu-web-reader's src/live/stageCameras.json exports
    /// them): drag turns them within their rotateAngleLimit and the wheel zooms within their fovRange, and the angle stays
    /// where it's left, as the game's does; V switches, G walks among the audience instead and back. A concert without
    /// timelines in the data (the 1st hall's, six of the 2nd's) keeps the venue's own materials and the bar's chip says
    /// so, as does a lit concert's song whose timeline or waveforms aren't set up locally (tools/make_manifest.py,
    /// make_dmx_forms.py). Over a stretch the archive's recording lacks (index.json gaps) the performers hold their last
    /// frame and the chip says "No recording here", as the browser's viewer holds them.
    /// </summary>
    public sealed class LiveShow : MonoBehaviour, IPerformanceShow
    {
        /// <summary>The wheel's zoom: degrees of field of view per notch.</summary>
        const float ZoomStep = 2;

        /// <summary>A song of the concert: its segment of the show and who's on stage in it.</summary>
        public sealed class LiveSong : PerformanceSong
        {
            public LiveRecording Recording;
            public LiveRecording.Segment Segment;
            public int[] Performers;
            public float End => Segment.end;
            /// <summary>
            /// Its cut of the show's audio: &lt;timeline&gt;.ogg, or where the show sings that timeline twice (竜胆祭's Dream
            /// Believers) &lt;timeline&gt;_&lt;its start's whole second&gt;.ogg, as tools/make_live_audio.py names them.
            /// </summary>
            public string AudioName;
            public string AudioPath => AudioDirectoryForChecks != null
                ? Path.Combine(AudioDirectoryForChecks, AudioName + ".ogg")
                : HasuPaths.PerformanceMedia(Path.Combine("live", Recording.Id, AudioName + ".ogg"));
            /// <summary>"No recording here" over the recording's gaps, else the song's note.</summary>
            public override string NoteAt(float seconds) => Recording.InGap(Start + seconds) ? NoRecording : Note;
        }

        /// <summary>FesLiveFixedCameraSetting (stageCameras.json): a fixed view and its limits.</summary>
        public sealed class FixedCamera
        {
            public string name;
            public Vector3 position, euler;
            public float fov, fovMin, fovMax, rotateAngleLimit;
        }

        public LiveRecording Recording { get; private set; }
        public string LiveId => Recording.Id;
        /// <summary>The stage it was held on, as a place id ("38", "19"): index.json stage's number.</summary>
        public string Stage => StageOf(Recording);
        /// <summary>The concert's date (yyyy-mm-dd, from its id), or null.</summary>
        public string Date => DateOf(Recording.Id);
        public IReadOnlyList<FixedCamera> Cameras => cameras;
        /// <summary>The song's clock (tests give a clock of their own); the default is its local Ogg.</summary>
        public Func<Camera, LiveSong, IPerformanceTrack> OpenTrack = LocalAudio;
        static readonly Func<Camera, LiveSong, IPerformanceTrack> LocalAudio = (cam, song) => new PerformanceAudio(cam, song.AudioPath);
        /// <summary>A check's clock for every concert, before OpenTrack (the 1st hall makes its shows again when it reloads, D7).</summary>
        public static Func<Camera, LiveSong, IPerformanceTrack> ClockForChecks;
        /// <summary>A check's folder for every song's audio instead of ~/.cache/hasu-campus/live/&lt;live&gt; (an empty one: all missing).</summary>
        public static string AudioDirectoryForChecks;
        /// <summary>The venue's crowd, for the show's audience tracks (CampusBootstrap.Crowd: the campus's or the 2nd hall's), where it has one.</summary>
        public Func<CampusCrowd> Crowd = () => null;
        public PerformanceSession Session;

        readonly List<LiveSong> songs = new List<LiveSong>();
        readonly List<FixedCamera> cameras = new List<FixedCamera>();
        /// <summary>Each costume a performer wears in the songs played so far, by its id (a costume change is another model).</summary>
        readonly Dictionary<string, LivePerformer> performers = new Dictionary<string, LivePerformer>();
        string[] viewNames = Array.Empty<string>(), fixedNames = Array.Empty<string>();
        /// <summary>The songs' own timelines are in the game's bundles and play on the venue (The Buds', M17b).</summary>
        bool timelines;
        /// <summary>The waveforms the lights need are there (Local/dmx_forms.json), so the timelines can play.</summary>
        bool lightingSetUp;
        /// <summary>The broadcast's switcher (camera.json: Bloom Garden Party's), the first view where it's there, or null.</summary>
        BroadcastCamera broadcast;
        /// <summary>The pose On air drew last this song (an unported camera on air holds it), or null.</summary>
        BroadcastCamera.Pose? onAirLast;
        SongStage stage;
        /// <summary>Which Begin a Prepare belongs to (End and the next Begin leave an older one to clean up after itself).</summary>
        int generation;
        /// <summary>The generation whose Prepare is loading its song's timeline (not scoped to a scene: that one runs to its end).</summary>
        int stageLoading = -1;
        readonly Dictionary<int, GameObject> itemPrefabs = new Dictionary<int, GameObject>();
        string title, subtitle, concert, note;
        bool crowd;
        Rect reach;
        float reachY;
        Scene scene;
        Transform root, loadingRoot;
        LiveChunks.Window chunks;
        LiveAudience audience;
        bool audienceRead;
        Coroutine loading;
        Exception failure;
        LiveSong song;
        int view;

        public bool Active => Session != null && ReferenceEquals(Session.Show, this);
        public LiveSong Song => song;
        public IReadOnlyCollection<LivePerformer> Performers => performers.Values;

        /// <summary>A member's performer in the costume she wears at the time drawn last, or null if it isn't loaded.</summary>
        public LivePerformer PerformerOf(int cid)
        {
            var member = Recording.Members.FirstOrDefault(m => m.cid == cid);
            var costume = member?.CostumeAt(ShowTime);
            return costume != null && performers.TryGetValue(costume.id, out var p) ? p : null;
        }
        public LiveChunks.Window Chunks => chunks;
        /// <summary>The song's own timeline on the venue while it plays (null without one).</summary>
        public SongStage SongLighting => stage;
        /// <summary>The song's own cameras, the first view where the songs have timelines (after On air where there's one).</summary>
        public const string SongCameraView = "Song camera";
        /// <summary>The broadcast's own switcher (camera.json), the first view where the recording has one.</summary>
        public const string OnAirView = "On air";
        public BroadcastCamera Broadcast => broadcast;
        public LiveAudience Audience => audience;
        /// <summary>The show time drawn last (s on the show's clock).</summary>
        public float ShowTime { get; private set; }

        /// <summary>
        /// A concert from the local store, started from a stretch of floor (reach: its x and z, within 2 m of reachY), or
        /// null (logged) where the store lacks its recording or the stage's cameras. Its name in the picker, under it, and
        /// its short name for the songs' subtitles; the songs' chip; whether the campus's crowd plays its tracks; whether the
        /// songs' own timelines are in the game's bundles (then the chip shows only for a song whose lighting isn't set up).
        /// </summary>
        public static LiveShow Create(Scene place, string liveId, string title, string subtitle, string concert, string note, bool crowd,
            Rect reach, float reachY, bool timelines = false)
        {
            LiveRecording rec;
            List<FixedCamera> cams;
            // (anything unreadable leaves the concert out, never the place unloaded)
            try
            {
                rec = Recorded(liveId);
                cams = ReadCameras(rec.Stage);
                if (cams.Count == 0)
                {
                    Debug.LogWarning($"[campus] {title} unavailable: no stage cameras for {rec.Stage}");
                    return null;
                }
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[campus] {title} unavailable: {e.Message}");
                return null;
            }
            var go = new GameObject(title);
            if (place.IsValid() && place.isLoaded) SceneManager.MoveGameObjectToScene(go, place);
            var show = go.AddComponent<LiveShow>();
            show.Recording = rec;
            show.title = title;
            show.subtitle = subtitle;
            show.concert = concert;
            show.note = note;
            show.crowd = crowd;
            show.cameras.AddRange(cams);
            show.fixedNames = cams.Select(c => c.name).ToArray();
            show.timelines = timelines;
            if (timelines)
            {
                try { show.broadcast = BroadcastCamera.Load(rec); }
                catch (Exception e) { Debug.LogWarning($"[campus] {title}'s camera.json unreadable: {e.Message}"); }
            }
            show.viewNames = timelines
                ? (show.broadcast != null ? new[] { OnAirView, SongCameraView } : new[] { SongCameraView }).Concat(show.fixedNames).ToArray()
                : show.fixedNames;
            if (timelines)
            {
                show.lightingSetUp = DmxConsole.LoadForms(out var formsError);
                if (!show.lightingSetUp) Debug.LogWarning($"[campus] {title}'s song lighting: {formsError}");
            }
            show.reach = reach;
            show.reachY = reachY;
            foreach (var seg in rec.Songs) show.songs.Add(show.SongOf(seg));
            Debug.Log($"[campus] {title} ({liveId}, stage {show.Stage}): {show.songs.Count} songs ({string.Join(", ", show.songs.Select(s => $"{s.Title} {s.Performers.Length}"))}), " +
                      $"reach {show.reach} at y {show.reachY:F2}, cameras {string.Join(", ", cams.Select(c => c.name))}" +
                      (rec.TwistDistribution ? "" : ", its limbs' twist as recorded") + (rec.Gaps.Count > 0 ? $", {rec.Gaps.Count} gaps in the recording" : "") +
                      (show.broadcast != null ? $", the broadcast's switcher ({show.broadcast.Switches} cuts, {show.broadcast.FixedCameras} fixed cameras)" : ""));
            return show;
        }

        /// <summary>
        /// A stretch of the show as a song of it (Create makes one of each song; a check may make one of another stretch,
        /// a talk with a gap in it, and play it with AddSong).
        /// </summary>
        public LiveSong SongOf(LiveRecording.Segment seg)
        {
            var name = seg.titleEn ?? Capitalize(seg.label?.Split('_')[0]);
            bool twice = Recording.Songs.Count(x => x.timeline == seg.timeline) > 1;
            return new LiveSong
            {
                Recording = Recording, Segment = seg, Title = name, Start = seg.start, Length = seg.end - seg.start,
                AudioName = twice ? $"{seg.timeline}_{Mathf.FloorToInt(seg.start)}" : seg.timeline,
                Note = timelines && lightingSetUp && BundleStore.Has(seg.timeline) ? null : note,
                Subtitle = string.Join("  ·  ", new[] { seg.titleJa, concert, Date }.Where(x => x != null)),
                Performers = Recording.OnStageDuring(seg.start, seg.end).Select(m => m.cid).ToArray(),
            };
        }

        /// <summary>A song added after the recording's own (a check's: the picker lists the songs only, D12); its index.</summary>
        public int AddSong(LiveSong s)
        {
            songs.Add(s);
            return songs.Count - 1;
        }

        /// <summary>A recording's stage as a place id ("19": index.json stage's number), and its date from its id.</summary>
        internal static string StageOf(LiveRecording rec) => rec.Stage?.Substring(rec.Stage.LastIndexOf('_') + 1);
        internal static string DateOf(string id) => id.Length >= 12 ? $"{id.Substring(4, 4)}-{id.Substring(8, 2)}-{id.Substring(10, 2)}" : null;

        static string Capitalize(string s) => string.IsNullOrEmpty(s) ? s : char.ToUpperInvariant(s[0]) + s.Substring(1);

        // The parsed recordings, kept across visits (each return to the campus or the hall registers the venue again).
        static readonly Dictionary<string, (LiveRecording rec, DateTime time)> cached = new Dictionary<string, (LiveRecording, DateTime)>();

        /// <summary>A concert's recording from the local store (parsed once while its index.json is unchanged); throws without it.</summary>
        public static LiveRecording Recorded(string id)
        {
            var time = File.GetLastWriteTimeUtc(Path.Combine(LiveRecording.StoreDirectory(id), "index.json"));
            if (!cached.TryGetValue(id, out var c) || c.time != time)
                cached[id] = c = (LiveRecording.Load(id), time);
            return c.rec;
        }

        // (stageCameras.json, parsed once while it's unchanged: each load of a hall version reads it for five)
        static JObject stageCameras;
        static DateTime stageCamerasTime;

        /// <summary>The stage's Arena and Stand cameras from hasu-web-reader's stageCameras.json (its checkout, read-only).</summary>
        public static List<FixedCamera> ReadCameras(string stage)
        {
            var list = new List<FixedCamera>();
            var file = Path.Combine(HasuPaths.Checkout, "src", "live", "stageCameras.json");
            var id = stage?.Substring(stage.LastIndexOf('_') + 1);
            if (!File.Exists(file) || id == null) return list;
            var time = File.GetLastWriteTimeUtc(file);
            if (stageCameras == null || stageCamerasTime != time)
            {
                stageCameras = JObject.Parse(File.ReadAllText(file));
                stageCamerasTime = time;
            }
            if (!(stageCameras[id] is JObject views)) return list;
            foreach (var name in new[] { "arena", "stand" })
            {
                var c = views[name];
                if (c == null) continue;
                Vector3 V(JToken t) => new Vector3((float)t[0], (float)t[1], (float)t[2]);
                list.Add(new FixedCamera
                {
                    name = name == "arena" ? "Arena" : "Stand", position = V(c["position"]), euler = V(c["euler"]), fov = (float)c["fov"],
                    fovMin = (float)c["fovRange"][0], fovMax = (float)c["fovRange"][1], rotateAngleLimit = (float)c["rotateAngleLimit"],
                });
            }
            return list;
        }

        /// <summary>Whether a point (in its place) is in the venue: over the floor it starts from.</summary>
        public bool InReach(Vector3 p) => reach.Contains(new Vector2(p.x, p.z)) && Mathf.Abs(p.y - reachY) < 2;
        public Rect ReachArea => reach;

        // ------------------------------------------------------------------ the show

        public string Title => title;
        public string Subtitle => subtitle;
        IReadOnlyList<PerformanceSong> IPerformanceShow.Songs => songs;
        public IReadOnlyList<LiveSong> Songs => songs;
        IReadOnlyCollection<int> IPerformanceShow.HiddenMembers(PerformanceSong s) => ((LiveSong)s).Performers;
        /// <summary>Whether the venue's crowd shows and plays the show's tracks (The Buds', the 2nd hall's; the 1st hall has no crowd data, D10).</summary>
        public bool HasCrowd => crowd;
        bool IPerformanceShow.Crowd => crowd;
        public bool Preparing => loading != null && failure == null;
        /// <summary>Whether the song playing has its own timeline on the venue, so its cameras (and On air) are the first views.</summary>
        bool SongCameras => timelines && (song == null || song.Note == null);
        IReadOnlyList<string> IPerformanceShow.Views => SongCameras ? viewNames : fixedNames;

        enum ViewKind { OnAir, Song, Fixed }

        /// <summary>What a view index shows: On air, the song's cameras, or a fixed camera (its index in Cameras).</summary>
        (ViewKind kind, int camera) ViewAt(int v)
        {
            if (SongCameras)
            {
                if (broadcast != null && v-- == 0) return (ViewKind.OnAir, 0);
                if (v-- == 0) return (ViewKind.Song, 0);
            }
            return (ViewKind.Fixed, Mathf.Clamp(v, 0, cameras.Count - 1));
        }
        bool IPerformanceShow.Walkable => true;
        // (she stays where she stands, one of the crowd, even in a song her recorded self sings: the user, 2026-12-25)
        bool IPerformanceShow.HidesPlayer => false;

        ViewLimits IPerformanceShow.Limits
        {
            get
            {
                // (the session's view, which a switch changes before the next Draw); the song camera's shots stay as cut
                var (kind, at) = ViewAt(Active ? Session.ViewIndex : view);
                if (kind != ViewKind.Fixed) return new ViewLimits(0, 0, 0, 0, 0, easeBack: false);
                var c = cameras[at];
                return new ViewLimits(c.rotateAngleLimit, -c.rotateAngleLimit, c.rotateAngleLimit,
                    (c.fovMin - c.fov) / ZoomStep, (c.fovMax - c.fov) / ZoomStep, easeBack: false);
            }
        }

        IPerformanceTrack IPerformanceShow.OpenTrack(Camera camera, PerformanceSong s) => (ClockForChecks ?? OpenTrack)(camera, (LiveSong)s);

        void IPerformanceShow.Begin(Camera camera, PerformanceSong s)
        {
            song = (LiveSong)s;
            failure = null;
            chunks = null;
            onAirLast = null;
            loading = StartCoroutine(Prepare(song, ++generation));
        }

        /// <summary>The song's performers (each costume loaded once a show), its chunks, the crowd's tracks, its timeline.</summary>
        IEnumerator Prepare(LiveSong s, int gen)
        {
            if (!scene.IsValid())
            {
                // (the costumes' bundles belong to this scene: unloading it releases them, partial loads too)
                scene = SceneManager.CreateScene($"{Recording.Id} {Guid.NewGuid():N}");
                root = new GameObject($"{title} on stage").transform;
                loadingRoot = new GameObject("loading").transform;
                loadingRoot.gameObject.SetActive(false);
                loadingRoot.SetParent(root, false);
                SceneManager.MoveGameObjectToScene(root.gameObject, scene);
            }
            foreach (var (member, costume) in s.Performers.SelectMany(cid =>
                         Recording.Members.Where(m => m.cid == cid).SelectMany(m => m.CostumesDuring(s.Start, s.End).Select(c => (m, c)))))
            {
                if (performers.ContainsKey(costume.id)) continue;
                int cid = member.cid;
                AssetBundle bundle = null;
                yield return BundleStore.LoadGroup(costume.id, b => bundle = b, scene);
                // (ended, or another song begun, meanwhile: that one carries on, this one stops here)
                if (gen != generation) yield break;
                foreach (var item in Recording.Items(cid))
                {
                    if (itemPrefabs.ContainsKey(item.item) || !BundleStore.Has(item.Asset)) continue;
                    AssetBundle ib = null;
                    yield return BundleStore.LoadGroup(item.Asset, b => ib = b, scene);
                    if (gen != generation) yield break;
                    itemPrefabs[item.item] = Prefab(ib);
                }
                var prefab = Prefab(bundle);
                if (!prefab) { failure = new IOException($"{costume.id} didn't load (run tools/make_manifest.py?)"); yield break; }
                try
                {
                    // made under an inactive holder, so nothing of it wakes (her cloth) before she's first posed
                    var go = Instantiate(prefab, loadingRoot, false);
                    go.SetActive(false);
                    go.transform.SetParent(root, false);
                    performers[costume.id] = new LivePerformer(Recording, member, costume, go, itemPrefabs);
                }
                catch (Exception e) { failure = e; yield break; }
            }
            var window = new LiveChunks.Window(Recording.ChunkSeconds);
            var (first, last) = Recording.ChunkRange(s.Start, s.End);
            for (int i = first; i <= last; i++)
            {
                try { window.Read(Recording.Directory, i); }
                catch (Exception e) { failure = e; yield break; }
                yield return null;
                if (gen != generation) yield break;
            }
            if (!window.HasMotion(window.ChunkAt(s.Start + 1))) { failure = new IOException("The song's motion isn't in the local store"); yield break; }
            chunks = window;
            if (crowd && !audienceRead)
            {
                audienceRead = true;
                try { audience = LiveAudience.Load(Recording); }
                catch (Exception e) { Debug.LogWarning($"[campus] {title}: the crowd tracks unreadable: {e.Message}"); }
            }
            if (timelines && s.Note == null)
            {
                // the song's own timeline on the venue, its avatar tracks on the costumes worn at the song's start
                var models = new Dictionary<int, GameObject>();
                foreach (var cid in s.Performers)
                {
                    var member = Recording.Members.FirstOrDefault(m => m.cid == cid);
                    var costume = member?.CostumeAt(s.Start + 1);
                    if (costume != null && performers.TryGetValue(costume.id, out var p)) models[cid] = p.Model;
                }
                SongStage loaded = null;
                Exception error = null;
                stageLoading = gen;
                yield return SongStage.Load(s.Segment.timeline, gameObject.scene, models, (st, e) => { loaded = st; error = e; });
                if (stageLoading == gen) stageLoading = -1;
                // ended (or another song begun) while it loaded: put the venue back and leave the rest to that one
                if (gen != generation) { loaded?.Dispose(); yield break; }
                // a song without its lighting plays on the venue's own materials (logged), rather than not at all
                if (error != null) Debug.LogWarning($"[campus] {s.Segment.timeline}: song lighting unavailable: {error.Message}");
                stage = loaded;
            }
            loading = null;
        }

        /// <summary>
        /// A performer's bone at Root time t of the playing song, for the song cameras and the follow spots, or null while
        /// she isn't on stage. Only the time drawn: a clip joined later than its start (a jump into the song) takes its
        /// point from now rather than from its start, as reposing her elsewhere would wake her cloth again.
        /// </summary>
        Vector3? BoneAt(int cid, HumanBodyBones bone, double t)
        {
            if (song == null || chunks == null) return null;
            float at = (float)(song.Start + t);
            if (Mathf.Abs(at - ShowTime) > 1e-4f) return null;
            var member = Recording.Members.FirstOrDefault(m => m.cid == cid);
            var costume = member?.CostumeAt(at);
            if (costume == null || !performers.TryGetValue(costume.id, out var p)) return null;
            return p.Shown ? p.Bone(bone) : (Vector3?)null;
        }

        static GameObject Prefab(AssetBundle bundle) => !bundle ? null : bundle.GetAllAssetNames()
            .Select(path => bundle.LoadAsset<GameObject>(path)).FirstOrDefault(g => g);

        void IPerformanceShow.Draw(Camera camera, float seconds, ViewAdjust adjust)
        {
            if (failure != null) throw failure;
            view = adjust.View;
            SongCamera.Pose? shot = null;
            if (chunks != null && song != null)
            {
                float t = song.Start + seconds;
                ShowTime = t;
                foreach (var p in performers.Values) p.Draw(chunks, Recording, t);
                stage?.Draw(seconds, t, BoneAt);
                shot = stage?.CameraPose;
                audience?.Draw(Crowd(), t);
            }
            if (adjust.Walking || cameras.Count == 0) return;
            var (kind, at) = ViewAt(view);
            if (kind == ViewKind.OnAir && chunks != null && song != null)
            {
                // the broadcast's switcher at this song's time: the song's camera while it's on air (Timeline), else the
                // camera it cut to; a camera not ported on air holds the pose drawn last (as the browser's does for those
                // it lacks), else the song's camera
                double t = song.Start + seconds;
                var program = broadcast.Program(t);
                BroadcastCamera.Pose? pose = null;
                if (program?.type == BroadcastCamera.Timeline || program == null)
                {
                    if (shot.HasValue) pose = new BroadcastCamera.Pose { position = shot.Value.position, rotation = shot.Value.rotation, fov = shot.Value.fov };
                }
                else pose = broadcast.PoseAt(t) ?? onAirLast ?? (shot.HasValue ? new BroadcastCamera.Pose { position = shot.Value.position, rotation = shot.Value.rotation, fov = shot.Value.fov } : (BroadcastCamera.Pose?)null);
                if (pose is BroadcastCamera.Pose p)
                {
                    camera.transform.SetPositionAndRotation(p.position, p.rotation);
                    camera.fieldOfView = p.fov;
                    onAirLast = p;
                    return;
                }
            }
            if (kind == ViewKind.Song && shot.HasValue)
            {
                // the song's camera on air
                camera.transform.SetPositionAndRotation(shot.Value.position, shot.Value.rotation);
                camera.fieldOfView = shot.Value.fov;
                return;
            }
            // FesLiveFixedCamera: its default angle turned by the audience's (pitch, yaw), its lens zoomed in range (the
            // song camera's view without a shot, before its first or while the timeline loads: the Arena camera)
            // (On air before the song's first shot or while it loads: the Arena camera too)
            var c = cameras[kind == ViewKind.Fixed ? at : 0];
            camera.transform.SetPositionAndRotation(c.position, Quaternion.Euler(c.euler.x + adjust.Pitch, c.euler.y + adjust.Yaw, c.euler.z));
            camera.fieldOfView = Mathf.Clamp(c.fov + adjust.Distance * ZoomStep, c.fovMin, c.fovMax);
        }

        // The song's performers go out of sight (kept for the next song: Unload frees them), its chunks and the crowd's
        // colours and triggers back to the crowd's own.
        void IPerformanceShow.End()
        {
            // (a Prepare loading the song's timeline runs on and puts it back itself: its loads aren't scoped to a scene)
            bool loadingStage = stageLoading == generation;
            generation++;
            if (loading != null && !loadingStage) StopCoroutine(loading);
            loading = null;
            // the venue back as it was (its materials, lights, objects) before the performers go
            stage?.Dispose();
            stage = null;
            foreach (var p in performers.Values) p.Hide();
            chunks = null;
            audience?.Reset(Crowd());
            song = null;
        }

        // Leaving: the costumes and props go with their scene, which releases their bundles.
        void IPerformanceShow.Unload()
        {
            generation++;
            stage?.Dispose();
            stage = null;
            foreach (var p in performers.Values) p.Dispose();
            performers.Clear();
            itemPrefabs.Clear();
            failure = null;
            if (scene.IsValid() && scene.isLoaded) SceneManager.UnloadSceneAsync(scene);
            scene = default;
            root = loadingRoot = null;
        }

        string IPerformanceShow.Describe(Exception error) =>
            error is FileNotFoundException f && (f.FileName ?? "").EndsWith(".ogg", StringComparison.OrdinalIgnoreCase)
                ? MusicMissing
                : error is FileNotFoundException ? $"{title}: the recording isn't in the local store."
                : $"Couldn’t play {title}.";

        public const string MusicMissing = "Music missing. Run tools/make_live_audio.py.";

        /// <summary>Whether a song's local audio is there (the default clock's file; a check's own clock always is).</summary>
        public bool HasAudio(LiveSong s) => ClockForChecks != null || OpenTrack != LocalAudio || File.Exists(s.AudioPath);

        void OnDisable()
        {
            if (Active) Session.Leave();
        }

        void OnDestroy()
        {
            // (a show left loaded when the campus goes)
            ((IPerformanceShow)this).Unload();
        }
    }

    /// <summary>
    /// 105期 Fes×LIVE 〜The Buds after Snowmelt〜 (fes-20251228, 2025-12-28) on its own stage, stage 38 by the school
    /// steps (M17a, #64): its six songs, started from the gate road's front block of the crowd (3d_stage_38_audience.json's
    /// area 0, the seats nearest the stage), the crowd playing the show's own tracks (LiveAudience), each song's own timeline
    /// from the game's bundles on the stage (M17b, #65).
    /// </summary>
    public static class BudsShow
    {
        public const string LiveId = "fes-20251228";
        public const string Venue = "The Buds' stage";
        public const string Title = "The Buds after Snowmelt";
        /// <summary>The bar's chip for a song whose lighting can't play here: its timeline or the waveforms aren't set up locally.</summary>
        public const string LightingNote = "Song lighting needs tools/make_manifest.py and make_dmx_forms.py";
        /// <summary>How far the reach stands out round the front block's seats (m).</summary>
        const float ReachMargin = 0.5f;

        /// <summary>The show at stage 38, or null (logged) where the local store lacks its recording, the crowd's layout or the stage's cameras.</summary>
        public static LiveShow Create(Scene place)
        {
            Rect reach;
            float reachY;
            try
            {
                if (!CampusCrowd.AreaBounds(CampusCrowd.Layout(), 0, ReachMargin, out reach, out reachY))
                {
                    Debug.LogWarning("[campus] The Buds' concert unavailable: no crowd layout for its reach");
                    return null;
                }
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[campus] The Buds' concert unavailable: {e.Message}");
                return null;
            }
            return LiveShow.Create(place, LiveId, Title, "105期 Fes×LIVE  ·  2025-12-28", Title, LightingNote, true, reach, reachY, timelines: true);
        }
    }
}
