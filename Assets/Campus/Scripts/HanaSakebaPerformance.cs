using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// Hana Sakeba Yume Kakeru on the field stage (M18): the movie's opening song, started from the field in front of
    /// the runways. Its shots (HanaSakebaCamera) and the curtain's cues are the film's; the stage is M14's FieldStage,
    /// given back to the walk as it was. The film's backup dancers and crowd are left out (the user, 2026-12-25).
    /// </summary>
    public sealed class HanaSakebaPerformance : MonoBehaviour, IPerformanceShow
    {
        const string Name = "Hana Sakeba Yume Kakeru";
        static readonly PerformanceSong[] Song = { new PerformanceSong { Title = Name } };
        /// <summary>How far above the deck or field under it the camera keeps (m), whatever the audience's tilt and zoom.</summary>
        const float Clearance = 0.12f;

        public static string MusicPath => HasuPaths.PerformanceMedia("hanasakeba.ogg");

        /// <summary>
        /// The eleven's dance fitted from the film (tools/movie/fit.py; local, as the film is), in tools/movie/song.py's
        /// cast order: Kaho, Kozue, Ginko, Sayaka, Tsuzuri, Kosuzu, Rurino, Megumi, Hime, Izumi and Ceras, each in her
        /// series 3033 outfit. Without the file the song plays with the stage empty, as before.
        /// </summary>
        public string DancePath
        {
            get => dancePathSet ? dancePath : HasuPaths.PerformanceMedia("hanasakeba-dance.bin");
            set { dancePath = value; dancePathSet = true; }
        }
        string dancePath;
        bool dancePathSet;
        public static readonly string[] Outfits = {
            "3033103110", "3033102111", "3033104104", "3033103211", "3033102210", "3033104203",
            "3033103310", "3033102310", "3033104303", "3033105103", "3033105204"
        };
        MovieDance dance;
        Coroutine dancing;
        public int PerformerCount => dance?.Count ?? 0;

        /// <summary>
        /// The film's day: the story's school yard set (its track, grass, trees, gym and sky dome; the game has no
        /// daytime campus: stage 38's ground is baked at night), its track laid on the campus track under the field stage
        /// while the song plays (docs/data-not-from-the-dump.md, the user, 2026-12-26).
        /// </summary>
        const string YardSet = "ppadv159_schoolyard";

        internal FieldStage Stage;
        /// <summary>The school yard while the song plays, or null (no set in the manifest, or it didn't load).</summary>
        public GameObject Yard { get; private set; }
        /// <summary>The campus's renderers hidden while the yard stands in for it, and the night's fog.</summary>
        readonly List<Renderer> campus = new List<Renderer>();
        /// <summary>The Buds' crowd if the user had it on (drawn without renderers: switched off for the song).</summary>
        CampusCrowd crowd;
        bool fog;

        /// <summary>The yard's load under way (Preparing), and which song it's for: one left half-way isn't put up.</summary>
        Coroutine loading;
        int generation;
        internal PerformanceSession Session;
        public Func<Camera, IPerformanceTrack> OpenTrack = cam => new PerformanceAudio(cam, MusicPath);
        public bool Active => Session != null && ReferenceEquals(Session.Show, this);
        public float Seconds => Active ? Session.Seconds : 0;
        public string Error => Session != null && ReferenceEquals(Session.FailedShow, this) ? Session.Error : null;

        public void MoveView(float yawDegrees, float pitchDegrees, float distance)
        {
            if (Active) Session.MoveView(yawDegrees, pitchDegrees, distance);
        }

        public void Leave()
        {
            if (Active) Session.Leave();
        }

        /// <summary>The curtain as the film has it at this song time.</summary>
        internal void Cue(float seconds)
        {
            double t = seconds + HanaSakebaCamera.SongStart;
            if (t < HanaSakebaCamera.CloseFrom) Stage.Show(FieldStage.Set.Opening, 0);
            else if (t < HanaSakebaCamera.OpenFrom)
                Stage.Show(FieldStage.Set.Closed, Progress(t, HanaSakebaCamera.CloseFrom, HanaSakebaCamera.CloseTo));
            else Stage.Show(FieldStage.Set.Open, Progress(t, HanaSakebaCamera.OpenFrom, HanaSakebaCamera.OpenTo));
        }

        static float Progress(double t, double from, double to) => (float)Math.Min(1, Math.Max(0, (t - from) / (to - from)));

        /// <summary>
        /// Load the school yard set and lay its track on the campus track: the yard's middle on the track's middle, its
        /// gym (−z) the way the stage faces, at scale 1 as the story shows its sets. Its bundles belong to the campus's
        /// scene (BundleStore.LoadGroup's owner, as BudsShow's), so a load left half-way is accounted for when it goes.
        /// </summary>
        IEnumerator LoadYard(int forGeneration)
        {
            if (!BundleStore.Has(YardSet))
            {
                Debug.LogWarning($"[campus] No {YardSet} in the manifest (run uv run tools/make_manifest.py): Hana Sakeba stays at night.");
                loading = null;
                yield break;
            }
            AssetBundle bundle = null;
            yield return BundleStore.LoadGroup(YardSet, b => bundle = b, Stage.gameObject.scene);
            if (forGeneration != generation) yield break;
            try { PutUpYard(bundle); }
            catch (Exception e) { Debug.LogWarning($"[campus] {YardSet}: {e.Message}. Hana Sakeba stays at night."); PutBackCampus(); }
            finally { loading = null; }
        }

        /// <summary>
        /// The yard in place, the campus's own renderers hidden while it stands (the field stage kept), the crowd off
        /// and the night's fog off, as for the story's sets.
        /// </summary>
        void PutUpYard(AssetBundle bundle)
        {
            var prefab = bundle == null ? null : bundle.LoadAsset<GameObject>(YardSet)
                ?? bundle.GetAllAssetNames().Select(n => bundle.LoadAsset<GameObject>(n)).FirstOrDefault(g => g != null);
            if (prefab == null) throw new InvalidOperationException("didn't load");
            Yard = Instantiate(prefab, FieldStage.TrackCentre, Quaternion.LookRotation(-FieldStage.TrackForward));
            Yard.name = "Hana Sakeba yard";
            foreach (var c in Yard.GetComponentsInChildren<Camera>(true)) c.gameObject.SetActive(false);
            foreach (var l in Yard.GetComponentsInChildren<Light>(true)) l.enabled = false;
            foreach (var m in Yard.GetComponentsInChildren<Renderer>().SelectMany(r => r.sharedMaterials))
                if (m != null && m.shader != null && !m.shader.isSupported)
                    Debug.LogWarning($"[campus] {YardSet}: {m.name}'s {m.shader.name} isn't supported here");
            campus.Clear();
            foreach (var r in Stage.gameObject.scene.GetRootGameObjects().SelectMany(g => g.GetComponentsInChildren<Renderer>()))
                if (r.enabled && !r.transform.IsChildOf(Stage.transform) && !r.transform.IsChildOf(Yard.transform))
                {
                    r.enabled = false;
                    campus.Add(r);
                }
            crowd = FindObjectOfType<CampusCrowd>();
            if (crowd != null && crowd.gameObject.activeSelf) crowd.gameObject.SetActive(false);
            else crowd = null;
            fog = RenderSettings.fog;
            RenderSettings.fog = false;
            Debug.Log($"[campus] Hana Sakeba's day: {YardSet} on the campus track, {campus.Count} campus renderers hidden");
        }

        void PutBackCampus()
        {
            generation++;
            loading = null;
            if (Yard != null)
            {
                Destroy(Yard);
                RenderSettings.fog = fog;
            }
            Yard = null;
            foreach (var r in campus)
                if (r != null) r.enabled = true;
            campus.Clear();
            if (crowd != null) crowd.gameObject.SetActive(true);
            crowd = null;
        }

        // ------------------------------------------------------------------ the show

        string IPerformanceShow.Title => Name;
        string IPerformanceShow.Subtitle => null;
        IReadOnlyList<PerformanceSong> IPerformanceShow.Songs => Song;
        // (all the walking members: the campus they stand on is hidden under the school yard, which doesn't match it)
        IReadOnlyCollection<int> IPerformanceShow.HiddenMembers(PerformanceSong song) => CampusSchedule.Members;
        bool IPerformanceShow.Crowd => false;
        // (the clock waits for the school yard and the dancers)
        bool IPerformanceShow.Preparing => Preparing;
        public bool Preparing => loading != null || (dance != null && !dance.Ready);
        ViewLimits IPerformanceShow.Limits => new ViewLimits(42, -10, 24, -2, 6);
        IReadOnlyList<string> IPerformanceShow.Views => null;
        bool IPerformanceShow.Walkable => false;
        // (she watches hidden: the film's camera goes all over the stage and the field she stands on)
        bool IPerformanceShow.HidesPlayer => true;

        IPerformanceTrack IPerformanceShow.OpenTrack(Camera camera, PerformanceSong song) => OpenTrack(camera);

        void IPerformanceShow.Begin(Camera camera, PerformanceSong song)
        {
            Cue(0);
            loading = StartCoroutine(LoadYard(generation));
            dance = MovieDance.Open(Stage.transform, DancePath, new MovieDance.Song
            {
                Name = "Hana Sakeba", Outfits = Outfits, Frames = HanaSakebaCamera.Frames,
                Seconds = HanaSakebaCamera.FrameSeconds, IsCut = HanaSakebaCamera.IsCut,
                FloorUnder = Stage.FloorUnder, Clearance = Clearance, SetNear = 0.6f
            });
            if (dance != null) dancing = StartCoroutine(dance.Load());
        }

        void IPerformanceShow.Draw(Camera camera, float seconds, ViewAdjust view)
        {
            HanaSakebaCamera.Sample(seconds).Apply(camera, Stage.transform, view.Yaw, view.Pitch, view.Distance,
                eye => Stage.FloorUnder(eye) + Clearance);
            dance?.Draw(seconds, camera);
            Cue(seconds);
        }

        // The dancers first (their loading stopped, their costumes going with their own scene, the character light
        // given back its layer and mask), then the yard and the set.
        void IPerformanceShow.End()
        {
            if (dancing != null) StopCoroutine(dancing);
            dancing = null;
            dance?.Dispose();
            dance = null;
            PutBackCampus();
            Stage.EndShow();
        }

        // (the stage stays with the campus, FieldStage.Release freeing its bundles with the place, and the yard's bundles
        // go with the campus's scene)
        void IPerformanceShow.Unload() => PutBackCampus();

        string IPerformanceShow.Describe(Exception error) =>
            error is FileNotFoundException ? "Music missing. Add Local/hanasakeba.ogg." : "Couldn’t play Hana Sakeba.";

        void OnDisable() => Leave();
    }
}
