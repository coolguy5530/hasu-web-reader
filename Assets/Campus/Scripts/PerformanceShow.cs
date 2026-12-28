using System;
using System.Collections.Generic;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// One song of a show (a segment of its track). The picker lists a show's songs; the HUD's concert bar shows the one
    /// playing: its title, its subtitle under it and its note, if any, in a chip.
    /// </summary>
    public class PerformanceSong
    {
        /// <summary>The note for a concert whose song lighting isn't in the data (the user, 2026-12-25: no made-up cues).</summary>
        public const string NoSongLighting = "No song lighting in the data";

        /// <summary>The note while the recording has nothing (its gaps: the performers hold their last frame, as the browser's viewer does).</summary>
        public const string NoRecording = "No recording here";

        public string Title;
        /// <summary>Under the title (the concert and its date, say), or null.</summary>
        public string Subtitle;
        /// <summary>A chip under the bar and in the picker (NoSongLighting), or null.</summary>
        public string Note;
        /// <summary>Where the song starts in the show's track (s), and how long it is (0: to the end of the track).</summary>
        public float Start, Length;

        /// <summary>The bar's chip at a time in the song (s): its Note, or another while it lasts (NoRecording over a gap).</summary>
        public virtual string NoteAt(float seconds) => Note;
    }

    /// <summary>
    /// The audience's drag and scroll on top of the show's own shot, already eased back towards it; which of the show's
    /// views they picked (IPerformanceShow.Views); and whether they're walking in the crowd instead (the walk's follow
    /// camera has the view then: the show leaves the camera alone).
    /// </summary>
    public readonly struct ViewAdjust
    {
        public readonly float Yaw, Pitch, Distance;
        public readonly int View;
        public readonly bool Walking;
        public ViewAdjust(float yaw, float pitch, float distance, int view = 0, bool walking = false) =>
            (Yaw, Pitch, Distance, View, Walking) = (yaw, pitch, distance, view, walking);
    }

    /// <summary>
    /// How far the audience may turn (±yaw), tilt and pull the view (degrees, metres: what the show makes of them), and
    /// whether their adjustment eases back onto the show's shot after they let go (Hikari's) or stays (the game's fixed
    /// Fes×LIVE cameras keep the angle they're given).
    /// </summary>
    public readonly struct ViewLimits
    {
        public readonly float Yaw, PitchMin, PitchMax, DistanceMin, DistanceMax;
        public readonly bool EaseBack;
        public ViewLimits(float yaw, float pitchMin, float pitchMax, float distanceMin, float distanceMax, bool easeBack = true) =>
            (Yaw, PitchMin, PitchMax, DistanceMin, DistanceMax, EaseBack) = (yaw, pitchMin, pitchMax, distanceMin, distanceMax, easeBack);
    }

    /// <summary>Where she stands and faces, and where the walk's follow camera looks from (walking in a show's crowd moves them).</summary>
    public struct WalkPose
    {
        public Vector3 At;
        public float Yaw, ViewYaw, ViewPitch, ViewDistance;
    }

    /// <summary>
    /// What a show brings to a PerformanceSession: its songs, how to open a song's track, what it draws and where the
    /// camera goes, what to hide on the living campus while it plays, and what to undo when it's left. The session does
    /// the rest (the walk locked and given back, the clock, failure, the audience's drag, Leave and Esc, Replay and Next
    /// song). Hikari (HikariPerformance) is the first.
    /// A show that must load (performers, chunks) starts it from Begin and says so with Preparing: the session holds
    /// the clock meanwhile, not reading the track (a file's audio waits too), and the bar says "Getting ready…". A track
    /// still loading its file reads zero length, with the same effect.
    /// </summary>
    public interface IPerformanceShow
    {
        /// <summary>Its name in the picker, and under it (the venue's, the date's), or null.</summary>
        string Title { get; }
        string Subtitle { get; }
        IReadOnlyList<PerformanceSong> Songs { get; }
        /// <summary>Members (character ids) whose walking copies the living campus hides during a song (its performers).</summary>
        IReadOnlyCollection<int> HiddenMembers(PerformanceSong song);
        /// <summary>Whether the venue's crowd shows while it plays (CampusCrowd.SetPerformanceActive: The Buds', the 2nd hall's).</summary>
        bool Crowd { get; }
        /// <summary>Still loading what Begin started (Hikari's dancers): the clock waits, up to PerformanceSession.PrepareTimeout.</summary>
        bool Preparing { get; }
        ViewLimits Limits { get; }
        /// <summary>The show's views to cycle (V and the bar's button: the game's Arena and Stand cameras), or none.</summary>
        IReadOnlyList<string> Views { get; }
        /// <summary>Whether the audience may leave the show's camera to walk in the crowd (G and the bar's button).</summary>
        bool Walkable { get; }
        /// <summary>
        /// Whether she's hidden while she watches (Hikari, its camera all over the stage), or stays where she stands, one of
        /// the crowd (The Buds: the user, 2026-12-25, even when her recorded self is on stage).
        /// </summary>
        bool HidesPlayer { get; }
        /// <summary>The song's clock (a file's audio: PerformanceAudio). Throws if it can't (a missing file).</summary>
        IPerformanceTrack OpenTrack(Camera camera, PerformanceSong song);
        /// <summary>Build what the song shows, once the walk is locked.</summary>
        void Begin(Camera camera, PerformanceSong song);
        /// <summary>Each frame: the camera at this time in the song, with the audience's adjustment, and what it shows.</summary>
        void Draw(Camera camera, float seconds, ViewAdjust view);
        /// <summary>The song's over (its end, Replay, Next song, Leave or a failure): take down what Begin built.</summary>
        void End();
        /// <summary>Leaving the show: unload its bundles and put back any of the venue's shared materials it changed.</summary>
        void Unload();
        /// <summary>The words shown for 4 s when it fails.</summary>
        string Describe(Exception error);
    }

    /// <summary>What a PerformanceSession needs from the walk (CampusBootstrap; a test's stand-in).</summary>
    public interface IPerformanceHost
    {
        /// <summary>The walk's camera; whether it follows her; whether she's held in place.</summary>
        Camera Camera { get; }
        bool FollowEnabled { get; set; }
        bool Held { get; set; }
        /// <summary>No stride left over from walking when she's held.</summary>
        void StandStill();
        /// <summary>Her model (hidden while she watches) and where she stands.</summary>
        Transform Player { get; }
        /// <summary>The place she's in (CampusBootstrap.Place).</summary>
        string Place { get; }
        /// <summary>Something else has the walk now (loading, a talk, a menu or the map, the tea): no show starts.</summary>
        bool Blocked { get; }
        bool PointerOnUi();
        bool KeyDown(KeyCode key);
        /// <summary>Where she stands and the follow camera looks from, and putting them back (after walking in a show's crowd).</summary>
        WalkPose Pose { get; set; }
        /// <summary>Her costume, and putting her back in one.</summary>
        string Outfit { get; }
        void Wear(string costume);
        /// <summary>The living campus: hide these members' walking copies (also any built while they're hidden), show them again.</summary>
        void HideMembers(IReadOnlyCollection<int> members);
        void ShowMembers();
        /// <summary>The crowd's performance hook (CampusCrowd.SetPerformanceActive).</summary>
        void SetCrowd(bool performing);
        /// <summary>A list to pick from (CampusMenu), and closing it.</summary>
        void ShowPicker(string title, IList<CampusMenu.Item> items);
        void HidePicker();
    }
}
