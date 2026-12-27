using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// Hikari no Naka de Hana Saite at the amphitheater (M16): the first show of the PerformanceSession. Its camera cuts
    /// (HikariCamera), its composed visuals (HikariField and what it builds), its music file and the optional local dance
    /// (HikariDance: the eight on the deck, loaded as it starts, the clock waiting for them) are its own; the walk's
    /// locking and giving back, the clock, failure, the drag and Leave are the session's. The members below report the
    /// session while this show is the one playing (CampusPerformanceTest drives Hikari through them).
    /// </summary>
    public sealed class HikariPerformance : MonoBehaviour, IPerformanceShow
    {
        const string Name = "Hikari no Naka de Hana Saite";
        static readonly PerformanceSong[] Song = { new PerformanceSong { Title = Name } };
        static readonly int[] Nobody = Array.Empty<int>();

        internal Texture Flowers;
        // The set it plays on, whose shots 7-9 canopy follows the show's clock.
        internal HikariStage Stage;
        internal PerformanceSession Session;
        public string DancePath { get; set; }
        public bool Preparing => dance != null && !dance.Ready;
        public int PerformerCount => dance?.Count ?? 0;
        public string CreditDirectory { get; set; }
        public Func<Camera, IPerformanceTrack> OpenTrack = cam => new PerformanceAudio(cam, PerformanceAudio.HikariPath);
        public bool Active => Session != null && ReferenceEquals(Session.Show, this);
        public float Seconds => Active ? Session.Seconds : 0;
        public float Duration => Active ? Session.Duration : 0;
        public string Error => Session != null && ReferenceEquals(Session.FailedShow, this) ? Session.Error : null;

        HikariField field;
        HikariDance dance;
        Coroutine loading;

        void Awake()
        {
            CreditDirectory = HasuPaths.PerformanceMedia("hikari-credits");
            DancePath = HasuPaths.PerformanceMedia("hikari-dance.bin");
        }

        public void MoveView(float yawDegrees, float pitchDegrees, float distance)
        {
            if (Active) Session.MoveView(yawDegrees, pitchDegrees, distance);
        }

        public void Leave()
        {
            if (Active) Session.Leave();
        }

        // ------------------------------------------------------------------ the show

        string IPerformanceShow.Title => Name;
        string IPerformanceShow.Subtitle => null;
        IReadOnlyList<PerformanceSong> IPerformanceShow.Songs => Song;
        // (none hidden: the living campus is only frozen, as with a menu open. The dancers' walking copies stay as they
        // were with #71, the campus shots included; hiding them, M17's recommendation D8, waits for the user's word)
        IReadOnlyCollection<int> IPerformanceShow.HiddenMembers(PerformanceSong song) => Nobody;
        bool IPerformanceShow.Crowd => false;
        ViewLimits IPerformanceShow.Limits => new ViewLimits(42, -10, 24, -2, 6);
        // (one camera, its cuts; no walking about: the field's visuals are the camera's)
        IReadOnlyList<string> IPerformanceShow.Views => null;
        bool IPerformanceShow.Walkable => false;
        // (she watches hidden: the camera goes all over the deck and the terraces she stands on)
        bool IPerformanceShow.HidesPlayer => true;

        IPerformanceTrack IPerformanceShow.OpenTrack(Camera camera, PerformanceSong song) => OpenTrack(camera);

        void IPerformanceShow.Begin(Camera camera, PerformanceSong song)
        {
            field = new HikariField(camera, transform);
            field.Build(Flowers, CreditDirectory);
            dance = HikariDance.Open(transform, DancePath);
            if (dance != null) loading = StartCoroutine(dance.Load());
            if (Stage) Stage.ShowLook(true);
        }

        void IPerformanceShow.Draw(Camera camera, float seconds, ViewAdjust view)
        {
            var shot = HikariCamera.Sample(seconds, field.HasCredits);
            shot.Apply(camera, transform, view.Yaw, view.Pitch, view.Distance);
            dance?.Draw(seconds, camera);
            field.Draw(seconds);
            if (Stage) Stage.Cue(seconds);
        }

        // The dancers first (their loading stopped, their costumes and microphones going with their own scene, the
        // character light given back its layer and mask), then the field, in #71's order.
        void IPerformanceShow.End()
        {
            // The set's show-only canopy and look first, so nothing thrown below leaves them on the walk.
            if (Stage)
            {
                Stage.Cue(-1);
                Stage.ShowLook(false);
            }
            if (loading != null) StopCoroutine(loading);
            loading = null;
            dance?.Dispose();
            dance = null;
            field?.Dispose();
            field = null;
        }

        // (End took down everything of the song's. The M15 set, its flowers and its lighting stay with the campus, and
        // HikariStage.Release frees their bundles with the place)
        void IPerformanceShow.Unload() { }

        string IPerformanceShow.Describe(Exception error) =>
            error is FileNotFoundException ? "Music missing. Add Local/hikari.ogg." : "Couldn’t play Hikari.";

        void OnDisable() => Leave();
    }
}
