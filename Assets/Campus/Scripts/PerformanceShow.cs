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

        public string Title;
        /// <summary>Under the title (the concert and its date, say), or null.</summary>
        public string Subtitle;
        /// <summary>A chip under the bar (NoSongLighting, a gap in the recording), or null.</summary>
        public string Note;
        /// <summary>Where the song starts in the show's track (s), and how long it is (0: to the end of the track).</summary>
        public float Start, Length;
    }

    /// <summary>The audience's drag and scroll on top of the show's own shot, already eased back towards it.</summary>
    public readonly struct ViewAdjust
    {
        public readonly float Yaw, Pitch, Distance;
        public ViewAdjust(float yaw, float pitch, float distance) => (Yaw, Pitch, Distance) = (yaw, pitch, distance);
    }

    /// <summary>How far the audience may turn (±yaw), tilt and pull the view (degrees, metres).</summary>
    public readonly struct ViewLimits
    {
        public readonly float Yaw, PitchMin, PitchMax, DistanceMin, DistanceMax;
        public ViewLimits(float yaw, float pitchMin, float pitchMax, float distanceMin, float distanceMax) =>
            (Yaw, PitchMin, PitchMax, DistanceMin, DistanceMax) = (yaw, pitchMin, pitchMax, distanceMin, distanceMax);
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
        /// <summary>Whether The Buds' crowd shows while it plays (CampusCrowd.SetPerformanceActive).</summary>
        bool Crowd { get; }
        /// <summary>Still loading what Begin started (Hikari's dancers): the clock waits, up to PerformanceSession.PrepareTimeout.</summary>
        bool Preparing { get; }
        ViewLimits Limits { get; }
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
