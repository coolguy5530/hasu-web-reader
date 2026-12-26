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
    /// 105期 Fes×LIVE 〜The Buds after Snowmelt〜 (fes-20251228, 2025-12-28) on its own stage, stage 38 by the school
    /// steps (M17a, #64): its six songs in the picker, played from the stream's recording in the local live store
    /// (LiveRecording; the members as LivePerformer, the crowd's tracks as LiveAudience) to each song's own cut of the
    /// show's audio (tools/make_live_audio.py → ~/.cache/hasu-campus/live/fes-20251228/&lt;timeline&gt;.ogg; missing, the song
    /// refuses to start).
    ///
    /// The venue is the gate road's front block of the crowd (3d_stage_38_audience.json's area 0, the seats nearest the
    /// stage). The view is the game's own fixed cameras for the stage, Arena and Stand (FesLiveFixedCamera, from the
    /// venue's 3d_cameraparam_38 as hasu-web-reader's src/live/stageCameras.json exports them): drag turns them within
    /// their rotateAngleLimit and the wheel zooms within their fovRange, and the angle stays where it's left, as the
    /// game's does; V switches, G walks in the crowd instead (walk-through) and back. The stage keeps the venue's own
    /// materials: the songs' lighting timelines are M17b's, and the bar's chip says so.
    /// </summary>
    public sealed class BudsShow : MonoBehaviour, IPerformanceShow
    {
        public const string LiveId = "fes-20251228";
        public const string Venue = "The Buds' stage";
        /// <summary>The bar's chip: the song's lighting exists in the data (13 timelines) but isn't played yet.</summary>
        public const string LightingNote = "Song lighting comes in M17b";
        /// <summary>How far the reach stands out round the front block's seats (m).</summary>
        const float ReachMargin = 0.5f;
        /// <summary>The wheel's zoom: degrees of field of view per notch.</summary>
        const float ZoomStep = 2;

        /// <summary>A song of the concert: its segment of the show and who's on stage in it.</summary>
        public sealed class LiveSong : PerformanceSong
        {
            public LiveRecording.Segment Segment;
            public int[] Performers;
            public float End => Segment.end;
            public string AudioPath => HasuPaths.PerformanceMedia(Path.Combine("live", LiveId, Segment.timeline + ".ogg"));
        }

        /// <summary>FesLiveFixedCameraSetting (stageCameras.json): a fixed view and its limits.</summary>
        public sealed class FixedCamera
        {
            public string name;
            public Vector3 position, euler;
            public float fov, fovMin, fovMax, rotateAngleLimit;
        }

        public LiveRecording Recording { get; private set; }
        public IReadOnlyList<FixedCamera> Cameras => cameras;
        /// <summary>The song's clock (tests give a clock of their own); the default is its local Ogg.</summary>
        public Func<Camera, LiveSong, IPerformanceTrack> OpenTrack = (cam, song) => new PerformanceAudio(cam, song.AudioPath);
        /// <summary>The campus's crowd, for the show's audience tracks (CampusBootstrap.Crowd).</summary>
        public Func<CampusCrowd> Crowd = () => null;
        public PerformanceSession Session;

        readonly List<LiveSong> songs = new List<LiveSong>();
        readonly List<FixedCamera> cameras = new List<FixedCamera>();
        /// <summary>Each costume a performer wears in the songs played so far, by its id (a costume change is another model).</summary>
        readonly Dictionary<string, LivePerformer> performers = new Dictionary<string, LivePerformer>();
        string[] viewNames = Array.Empty<string>();
        readonly Dictionary<int, GameObject> itemPrefabs = new Dictionary<int, GameObject>();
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
        public LiveAudience Audience => audience;
        /// <summary>The show time drawn last (s on the show's clock).</summary>
        public float ShowTime { get; private set; }

        /// <summary>
        /// The show at stage 38, or null (logged) where the local store lacks its recording, the crowd's layout (its reach)
        /// or the stage's cameras.
        /// </summary>
        public static BudsShow Create(Scene place)
        {
            LiveRecording rec;
            JToken front;
            List<FixedCamera> cams;
            Rect reach;
            float reachY;
            // (anything unreadable leaves the concert out, never the campus unloaded)
            try
            {
                rec = Cached(LiveId);
                var layout = CampusCrowd.Layout();
                front = (layout?["areas"] as JArray)?.FirstOrDefault(a => (int?)a["area"] == 0);
                cams = ReadCameras(rec.Stage);
                if (front == null || cams.Count == 0)
                {
                    Debug.LogWarning($"[campus] The Buds' concert unavailable: {(front == null ? "no crowd layout for its reach" : "no stage cameras")}");
                    return null;
                }
                reach = SeatBounds(front, out reachY);
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[campus] The Buds' concert unavailable: {e.Message}");
                return null;
            }
            var go = new GameObject("The Buds after Snowmelt");
            if (place.IsValid() && place.isLoaded) SceneManager.MoveGameObjectToScene(go, place);
            var show = go.AddComponent<BudsShow>();
            show.Recording = rec;
            show.cameras.AddRange(cams);
            show.viewNames = cams.Select(c => c.name).ToArray();
            show.reach = reach;
            show.reachY = reachY;
            string date = rec.Id.Length >= 12 ? $"{rec.Id.Substring(4, 4)}-{rec.Id.Substring(8, 2)}-{rec.Id.Substring(10, 2)}" : null;
            foreach (var seg in rec.Songs)
            {
                var title = seg.titleEn ?? Capitalize(seg.label?.Split('_')[0]);
                show.songs.Add(new LiveSong
                {
                    Segment = seg, Title = title, Start = seg.start, Length = seg.end - seg.start, Note = LightingNote,
                    Subtitle = string.Join("  ·  ", new[] { seg.titleJa, "The Buds after Snowmelt", date }.Where(x => x != null)),
                    Performers = rec.OnStageDuring(seg.start, seg.end).Select(m => m.cid).ToArray(),
                });
            }
            Debug.Log($"[campus] The Buds' concert: {show.songs.Count} songs ({string.Join(", ", show.songs.Select(s => $"{s.Title} {s.Performers.Length}"))}), " +
                      $"reach {show.reach} at y {show.reachY:F2}, cameras {string.Join(", ", cams.Select(c => c.name))}");
            return show;
        }

        static string Capitalize(string s) => string.IsNullOrEmpty(s) ? s : char.ToUpperInvariant(s[0]) + s.Substring(1);

        // The parsed recording, kept across visits to the campus (each return from a room registers the venue again).
        static LiveRecording cached;
        static DateTime cachedTime;

        static LiveRecording Cached(string id)
        {
            var time = File.GetLastWriteTimeUtc(Path.Combine(LiveRecording.StoreDirectory(id), "index.json"));
            if (cached == null || cached.Id != id || cachedTime != time)
            {
                cached = LiveRecording.Load(id);
                cachedTime = time;
            }
            return cached;
        }

        /// <summary>The seats' footprint (x, z) with their axis offsets and the margin, and the seats' floor height.</summary>
        static Rect SeatBounds(JToken area, out float y)
        {
            float x0 = float.MaxValue, x1 = float.MinValue, z0 = float.MaxValue, z1 = float.MinValue, ys = 0;
            int n = 0;
            foreach (var s in area["seats"])
            {
                float x = (float)s[0], z = (float)s[2];
                x0 = Mathf.Min(x0, x); x1 = Mathf.Max(x1, x); z0 = Mathf.Min(z0, z); z1 = Mathf.Max(z1, z);
                ys += (float)s[1];
                n++;
            }
            var ax = area["axisOffset"] as JArray;
            float Off(int k, int end) => ax != null && ax.Count > k ? (float)ax[k][end] : 0;
            y = n > 0 ? ys / n : 0;
            return Rect.MinMaxRect(x0 + Off(0, 0) - ReachMargin, z0 + Off(2, 0) - ReachMargin, x1 + Off(0, 1) + ReachMargin, z1 + Off(2, 1) + ReachMargin);
        }

        /// <summary>The stage's Arena and Stand cameras from hasu-web-reader's stageCameras.json (its checkout, read-only).</summary>
        static List<FixedCamera> ReadCameras(string stage)
        {
            var list = new List<FixedCamera>();
            var file = Path.Combine(HasuPaths.Checkout, "src", "live", "stageCameras.json");
            var id = stage?.Substring(stage.LastIndexOf('_') + 1);
            if (!File.Exists(file) || id == null) return list;
            if (!(JObject.Parse(File.ReadAllText(file))[id] is JObject views)) return list;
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

        /// <summary>Whether a point (on the campus) is in the venue: over the front block of the gate road's crowd.</summary>
        public bool InReach(Vector3 p) => reach.Contains(new Vector2(p.x, p.z)) && Mathf.Abs(p.y - reachY) < 2;
        public Rect ReachArea => reach;

        // ------------------------------------------------------------------ the show

        string IPerformanceShow.Title => "The Buds after Snowmelt";
        string IPerformanceShow.Subtitle => "105期 Fes×LIVE  ·  2025-12-28";
        IReadOnlyList<PerformanceSong> IPerformanceShow.Songs => songs;
        public IReadOnlyList<LiveSong> Songs => songs;
        IReadOnlyCollection<int> IPerformanceShow.HiddenMembers(PerformanceSong s) => ((LiveSong)s).Performers;
        bool IPerformanceShow.Crowd => true;
        public bool Preparing => loading != null && failure == null;
        IReadOnlyList<string> IPerformanceShow.Views => viewNames;
        bool IPerformanceShow.Walkable => true;
        // (she stays where she stands, one of the crowd, even in a song her recorded self sings: the user, 2026-12-25)
        bool IPerformanceShow.HidesPlayer => false;

        ViewLimits IPerformanceShow.Limits
        {
            get
            {
                // (the session's view, which a switch changes before the next Draw)
                var c = cameras[Mathf.Clamp(Active ? Session.ViewIndex : view, 0, cameras.Count - 1)];
                return new ViewLimits(c.rotateAngleLimit, -c.rotateAngleLimit, c.rotateAngleLimit,
                    (c.fovMin - c.fov) / ZoomStep, (c.fovMax - c.fov) / ZoomStep, easeBack: false);
            }
        }

        IPerformanceTrack IPerformanceShow.OpenTrack(Camera camera, PerformanceSong s) => OpenTrack(camera, (LiveSong)s);

        void IPerformanceShow.Begin(Camera camera, PerformanceSong s)
        {
            song = (LiveSong)s;
            failure = null;
            chunks = null;
            loading = StartCoroutine(Prepare(song));
        }

        /// <summary>The song's performers (each costume loaded once a show), its chunks, the crowd's tracks.</summary>
        IEnumerator Prepare(LiveSong s)
        {
            if (!scene.IsValid())
            {
                // (the costumes' bundles belong to this scene: unloading it releases them, partial loads too)
                scene = SceneManager.CreateScene("The Buds " + Guid.NewGuid().ToString("N"));
                root = new GameObject("The Buds on stage").transform;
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
                foreach (var item in Recording.Items(cid))
                {
                    if (itemPrefabs.ContainsKey(item.item) || !BundleStore.Has(item.Asset)) continue;
                    AssetBundle ib = null;
                    yield return BundleStore.LoadGroup(item.Asset, b => ib = b, scene);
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
            }
            if (!window.HasMotion(window.ChunkAt(s.Start + 1))) { failure = new IOException("The song's motion isn't in the local store"); yield break; }
            chunks = window;
            if (!audienceRead)
            {
                audienceRead = true;
                try { audience = LiveAudience.Load(Recording); }
                catch (Exception e) { Debug.LogWarning($"[campus] The Buds' crowd tracks unreadable: {e.Message}"); }
            }
            loading = null;
        }

        static GameObject Prefab(AssetBundle bundle) => !bundle ? null : bundle.GetAllAssetNames()
            .Select(path => bundle.LoadAsset<GameObject>(path)).FirstOrDefault(g => g);

        void IPerformanceShow.Draw(Camera camera, float seconds, ViewAdjust adjust)
        {
            if (failure != null) throw failure;
            view = adjust.View;
            if (!adjust.Walking && cameras.Count > 0)
            {
                // FesLiveFixedCamera: its default angle turned by the audience's (pitch, yaw), its lens zoomed in range
                var c = cameras[Mathf.Clamp(view, 0, cameras.Count - 1)];
                camera.transform.SetPositionAndRotation(c.position, Quaternion.Euler(c.euler.x + adjust.Pitch, c.euler.y + adjust.Yaw, c.euler.z));
                camera.fieldOfView = Mathf.Clamp(c.fov + adjust.Distance * ZoomStep, c.fovMin, c.fovMax);
            }
            if (chunks == null || song == null) return;
            float t = song.Start + seconds;
            ShowTime = t;
            foreach (var p in performers.Values) p.Draw(chunks, Recording, t);
            audience?.Draw(Crowd(), t);
        }

        // The song's performers go out of sight (kept for the next song: Unload frees them), its chunks and the crowd's
        // colours and triggers back to the crowd's own.
        void IPerformanceShow.End()
        {
            if (loading != null) StopCoroutine(loading);
            loading = null;
            foreach (var p in performers.Values) p.Hide();
            chunks = null;
            audience?.Reset(Crowd());
            song = null;
        }

        // Leaving: the costumes and props go with their scene, which releases their bundles.
        void IPerformanceShow.Unload()
        {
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
                ? "Music missing. Run tools/make_live_audio.py."
                : error is FileNotFoundException ? "The Buds' recording isn't in the local store."
                : "Couldn’t play The Buds.";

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
}
