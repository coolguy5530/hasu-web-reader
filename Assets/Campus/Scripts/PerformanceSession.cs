using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using static UnityEngine.Mathf;

namespace HasuCampus
{
    /// <summary>
    /// A show watched where it stands, the campus loaded throughout (M16, M17): at a venue in reach (PerformanceVenues), E
    /// or the prompt starts its show, or a picker first where the venue has several shows or the show several songs. The
    /// walk is locked (the follow camera off, her held, and hidden where the show asks, the living campus frozen by CampusBootstrap and the
    /// show's performers hidden on it, the crowd on if the show asks), the song's track is the clock, the show draws, and
    /// the audience may drag or scroll the view, which eases back onto the show's camera 1.5 s after they let go. The
    /// song's end, Leave, Esc or a failure give the walk back as it was: the camera's pose and lens, her, her outfit and
    /// the members. Replay and Next song keep the walk locked. A show with views (the game's Arena and Stand cameras)
    /// cycles them with V; a walkable one lets the audience leave its camera and walk in the crowd with G (the follow
    /// camera and her steps back, her shown), and G again, or V, back to the
    /// show's camera. Leaving puts her back where she stood when it started.
    /// </summary>
    public sealed class PerformanceSession : MonoBehaviour
    {
        public IPerformanceHost Host;
        public readonly PerformanceVenues Venues = new PerformanceVenues();

        public bool Active => track != null;
        public IPerformanceShow Show { get; private set; }
        public PerformanceVenues.Venue Venue { get; private set; }
        public int SongIndex { get; private set; }
        public PerformanceSong Song => Show != null ? Show.Songs[SongIndex] : null;
        /// <summary>The concert bar's words: the song's title (else the show's), its subtitle and its note.</summary>
        public string Title => Song?.Title ?? Show?.Title;
        public string Subtitle => Song?.Subtitle;
        public string Note => Song?.NoteAt(Seconds);
        public bool HasNextSong => Active && SongIndex + 1 < Show.Songs.Count;
        /// <summary>Replay and Next song are offered (the bar's buttons, R and N) where the show has more than one song.</summary>
        public bool OffersSongs => Active && Show.Songs.Count > 1;
        /// <summary>The show's view picked (IPerformanceShow.Views) and its name, and whether there are several to cycle.</summary>
        public int ViewIndex { get; private set; }
        public string ViewName => Active && Show.Views != null && Show.Views.Count > 0 ? Show.Views[ViewIndex] : null;
        public bool OffersViews => Active && Show.Views != null && Show.Views.Count > 1;
        /// <summary>Whether the audience walks in the crowd now (the walk's camera and steps), and whether the show allows it.</summary>
        public bool Walking { get; private set; }
        public bool CanWalk => Active && Show.Walkable;
        public float Seconds { get; private set; }
        public float Duration { get; private set; }
        public string Error => Time.unscaledTime < errorUntil ? message : null;
        /// <summary>The show the error is about.</summary>
        public IPerformanceShow FailedShow { get; private set; }

        /// <summary>How long a show may prepare (real seconds) before it counts as failed.</summary>
        public float PrepareTimeout = 120;
        /// <summary>After Leave has given the walk back (the song's end, Leave, Esc, a failure): the 1st hall's version goes back too.</summary>
        public event Action Left;

        IPerformanceTrack track;
        Camera cam;
        float preparingSince = -1;
        readonly List<Renderer> hidden = new List<Renderer>();
        bool followEnabled, held, dragging, crowd, walked;
        WalkPose pose;
        string outfit;
        Vector3 at;
        Quaternion rotation;
        float turn, tilt, zoom, lastInput, walkLens, errorUntil;
        string message;

        /// <summary>The venue she can start a show at now, or null (none in reach, a show on, the walk busy).</summary>
        public PerformanceVenues.Venue VenueHere =>
            Host == null || Active || Host.Blocked || !Host.Player ? null : Venues.At(Host.Place, Host.Player.position);

        /// <summary>E at a venue: its show, or the picker of its shows or songs. True if it did something.</summary>
        public bool Interact()
        {
            var venue = VenueHere;
            if (venue == null) return false;
            var shows = venue.Shows.FindAll(s => s.Songs.Count > 0);
            if (shows.Count > 1)
            {
                var items = new List<CampusMenu.Item>();
                foreach (var show in shows)
                {
                    var s = show;
                    items.Add(new CampusMenu.Item { label = s.Title, sub = s.Subtitle, pick = () => PickShow(venue, s) });
                }
                Host.ShowPicker(venue.Name, items);
                return true;
            }
            return PickShow(venue, shows[0]);
        }

        bool PickShow(PerformanceVenues.Venue venue, IPerformanceShow show)
        {
            if (show.Songs.Count == 1)
            {
                Host.HidePicker();
                return StartPicked(venue, show, 0);
            }
            var items = new List<CampusMenu.Item>();
            for (int i = 0; i < show.Songs.Count; i++)
            {
                int n = i;
                var song = show.Songs[i];
                string length = song.Length > 0 ? $"{(int)song.Length / 60}:{(int)song.Length % 60:00}" : null;
                items.Add(new CampusMenu.Item
                {
                    label = song.Title,
                    sub = song.Subtitle == null ? length : length == null ? song.Subtitle : $"{song.Subtitle}  ·  {length}",
                    chip = song.Note,
                    pick = () => { Host.HidePicker(); StartPicked(venue, show, n); },
                });
            }
            Host.ShowPicker(show.Title, items);
            return true;
        }

        // A song picked at a venue: the venue's own way to start it, if it has one, else Begin.
        bool StartPicked(PerformanceVenues.Venue venue, IPerformanceShow show, int song) =>
            venue.Start != null && venue.Start(show, song) || Begin(venue, show, song);

        /// <summary>A song that won't start (its audio missing, say): the error shown for 4 s, the walk untouched.</summary>
        public void Refuse(IPerformanceShow show, Exception error)
        {
            if (Active) return;
            Fail(show, error);
        }

        /// <summary>Start a song of a show: false (and the error shown) if it couldn't.</summary>
        public bool Begin(PerformanceVenues.Venue venue, IPerformanceShow show, int song)
        {
            if (Active || Host == null) return false;
            errorUntil = 0;
            FailedShow = null;
            try
            {
                cam = Host.Camera;
                if (!cam) throw new InvalidOperationException("The walk has no camera");
                at = cam.transform.position;
                rotation = cam.transform.rotation;
                walkLens = cam.fieldOfView;
                followEnabled = Host.FollowEnabled;
                held = Host.Held;
                outfit = Host.Outfit;
                pose = Host.Pose;
                track = show.OpenTrack(cam, show.Songs[song]);
                Show = show;
                Venue = venue;
                SongIndex = song;
                ViewIndex = 0;
                Walking = walked = false;
                Host.FollowEnabled = false;
                Host.StandStill();
                Host.Held = true;
                if (show.HidesPlayer && Host.Player) HideRenderers(Host.Player, hidden);
                crowd = show.Crowd;
                if (crowd) Host.SetCrowd(true);
                StartSong();
                return true;
            }
            catch (Exception e) { Fail(show, e); return false; }
        }

        // The song's performers hidden, the audience's adjustment cleared, the show built and drawn at its start.
        void StartSong()
        {
            Host.ShowMembers();
            var members = Show.HiddenMembers(Song);
            if (members != null && members.Count > 0) Host.HideMembers(members);
            turn = tilt = zoom = 0;
            dragging = false;
            preparingSince = -1;
            Show.Begin(cam, Song);
            View();
        }

        /// <summary>The song again from its start.</summary>
        public bool Replay() => Active && Play(SongIndex);

        /// <summary>The show's next song (none after its last).</summary>
        public bool NextSong() => HasNextSong && Play(SongIndex + 1);

        bool Play(int song)
        {
            var show = Show;
            try
            {
                var next = show.OpenTrack(cam, show.Songs[song]);
                track.Dispose();
                track = next;
                Seconds = Duration = 0;
                EndSong(show);
                SongIndex = song;
                StartSong();
                return true;
            }
            catch (Exception e) { Fail(show, e); return false; }
        }

        void Update()
        {
            if (!Active || Host == null) return;
            if (Host.KeyDown(KeyCode.Escape)) Leave();
            else if (OffersSongs && Host.KeyDown(KeyCode.R)) Replay();
            else if (OffersSongs && Host.KeyDown(KeyCode.N)) NextSong();
            else if (OffersViews && Host.KeyDown(KeyCode.V)) NextView();
            else if (CanWalk && Host.KeyDown(KeyCode.G)) SetWalking(!Walking);
        }

        /// <summary>The show's next view; walking in the crowd, back to the view she left.</summary>
        public bool NextView()
        {
            if (!OffersViews) return false;
            if (Walking) return SetWalking(false);
            ViewIndex = (ViewIndex + 1) % Show.Views.Count;
            turn = tilt = zoom = 0;
            dragging = false;
            return true;
        }

        /// <summary>Walk in the crowd (the walk's follow camera and steps, her shown), or back to the show's camera.</summary>
        public bool SetWalking(bool on)
        {
            if (on && !CanWalk) return false;
            if (!Active || on == Walking) return Active;
            Walking = on;
            turn = tilt = zoom = 0;
            dragging = false;
            if (on)
            {
                walked = true;
                // (the walk's own lens: the follow camera doesn't set one, and the show's goes back on in its Draw)
                if (cam) cam.fieldOfView = walkLens;
                Host.FollowEnabled = true;
                Host.Held = false;
                ShowPlayer(true);
            }
            else
            {
                Host.StandStill();
                Host.Held = true;
                Host.FollowEnabled = false;
                ShowPlayer(!Show.HidesPlayer);
            }
            return true;
        }

        // Her model shown or hidden (only what the session hid comes back).
        void ShowPlayer(bool shown)
        {
            if (shown) ShowRenderers(hidden);
            else if (hidden.Count == 0 && Host.Player) HideRenderers(Host.Player, hidden);
        }

        void LateUpdate()
        {
            if (!Active) return;
            // (while the show prepares the clock waits: the track isn't read, nor the view moved; not for ever)
            if (Show.Preparing)
            {
                if (preparingSince < 0) preparingSince = Time.realtimeSinceStartup;
                else if (Time.realtimeSinceStartup - preparingSince > PrepareTimeout)
                    Fail(Show, new TimeoutException("The show took too long to load"));
                return;
            }
            try
            {
                (Seconds, Duration) = track.Read();
                if (Duration > 0 && Seconds >= Duration) { Leave(); return; }
                // (walking in the crowd, the follow camera takes the drag and the wheel)
                if (Walking) { View(); return; }
                if (Input.GetMouseButtonDown(0) || Input.GetMouseButtonDown(1)) dragging = !Host.PointerOnUi();
                if (!Input.GetMouseButton(0) && !Input.GetMouseButton(1)) dragging = false;
                if (dragging) MoveView(Input.GetAxis("Mouse X") * 4, -Input.GetAxis("Mouse Y") * 3, 0);
                if (Input.mouseScrollDelta.y != 0 && !Host.PointerOnUi()) MoveView(0, 0, -Input.mouseScrollDelta.y);
                View();
            }
            catch (Exception e) { Fail(Show, e); }
        }

        /// <summary>The audience's drag (degrees) and scroll (metres), within the show's limits.</summary>
        public void MoveView(float yawDegrees, float pitchDegrees, float distance)
        {
            if (!Active) return;
            var limits = Show.Limits;
            float weight = InputWeight;
            turn = Clamp(turn * weight + yawDegrees, -limits.Yaw, limits.Yaw);
            tilt = Clamp(tilt * weight + pitchDegrees, limits.PitchMin, limits.PitchMax);
            zoom = Clamp(zoom * weight + distance, limits.DistanceMin, limits.DistanceMax);
            lastInput = Seconds;
        }

        // Keep the audience's adjustment while dragging, then ease back to the song (where the show's view does).
        float InputWeight => Show != null && !Show.Limits.EaseBack ? 1 : SmoothStep(1, 0, (Seconds - lastInput - 1.5f) / 1.5f);

        // (a song that fails to come down is logged, not ended twice: the walk still comes back)
        static void EndSong(IPerformanceShow show)
        {
            try { show.End(); }
            catch (Exception e) { Debug.LogWarning("[campus] ending the song: " + e); }
        }

        void View()
        {
            float weight = InputWeight;
            Show.Draw(cam, Seconds, new ViewAdjust(turn * weight, tilt * weight, zoom * weight, ViewIndex, Walking));
        }

        void Fail(IPerformanceShow show, Exception e)
        {
            Debug.LogWarning($"[campus] performance {show?.Title}: {e}");
            Leave();
            string words = null;
            try { words = show?.Describe(e); }
            catch (Exception d) { Debug.LogWarning("[campus] " + d); }
            message = words ?? "Couldn’t play the performance.";
            FailedShow = show;
            errorUntil = Time.unscaledTime + 4;
        }

        /// <summary>Back to the walk as it was.</summary>
        public void Leave()
        {
            if (!Active) return;
            track.Dispose();
            track = null;
            Walking = false;
            var show = Show;
            Show = null;
            Venue = null;
            EndSong(show);
            try { show.Unload(); }
            catch (Exception e) { Debug.LogWarning("[campus] unloading the show: " + e); }
            ShowRenderers(hidden);
            if (cam)
            {
                cam.transform.SetPositionAndRotation(at, rotation);
                cam.fieldOfView = walkLens;
            }
            if (Host != null)
            {
                Host.ShowMembers();
                if (crowd) Host.SetCrowd(false);
                Host.FollowEnabled = followEnabled;
                Host.Held = held;
                // (where she stood, if she walked in the crowd)
                if (walked) Host.Pose = pose;
                if (outfit != null && Host.Outfit != outfit) Host.Wear(outfit);
            }
            walked = false;
            crowd = false;
            Seconds = Duration = 0;
            try { Left?.Invoke(); }
            catch (Exception e) { Debug.LogWarning("[campus] after the show: " + e); }
        }

        void OnDisable() => Leave();

        /// <summary>Hide what's drawn under a model, noting what this hid (not what was hidden already).</summary>
        public static void HideRenderers(Transform model, List<Renderer> hid)
        {
            foreach (var r in model.GetComponentsInChildren<Renderer>(true))
            {
                if (r.forceRenderingOff) continue;
                r.forceRenderingOff = true;
                hid.Add(r);
            }
        }

        /// <summary>Show again what HideRenderers hid (those still there).</summary>
        public static void ShowRenderers(List<Renderer> hid)
        {
            foreach (var r in hid) if (r) r.forceRenderingOff = false;
            hid.Clear();
        }
    }
}
