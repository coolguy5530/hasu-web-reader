using System;
using System.Collections.Generic;
using System.Linq;
using Inspix.Timeline;
using UnityEngine;
using UnityEngine.Video;

namespace HasuCampus
{
    /// <summary>
    /// The projection on the school building (M17b): a song timeline's VideoPlayableTrack plays its VideoClip (in the
    /// bundle: RC2512Overture, VitalSign, Garand, Ikizama, Yukimau) on the venue's VideoPlayer (bound by name, "VideoPlayer"),
    /// which renders into the RenderTexture the timeline's screens sample (2512RenderTexture_Screen; the screens are the
    /// prefab's own, shown by its ActivationTracks). As the game's VideoPlayableMixerBehaviour.ProcessFrame (5.1.0
    /// 0x5007B4C, hasu-web-reader's venueScreens.ts): the texture is cleared to black when the clip is set at the
    /// segment's start; inside a clip the video plays at the clip's time; between clips the last one holds, and at a
    /// clip's end HoldMovie (0x50080F0) shows its frame at its length in whole seconds. The game's mixer seeks the player
    /// when it drifts 0.2 s or more from the clip's time; here it's seeked the same way, and between seeks it follows the
    /// clip's time as its external clock (VideoTimeReference.ExternalTime), so it keeps step with the show's clock both
    /// live and under a test's Time.captureFramerate. Dispose gives the player back its own settings.
    /// </summary>
    public sealed class SongScreens : IDisposable
    {
        sealed class Span { public double start, end, clipIn; }

        readonly VideoPlayer player;
        readonly VideoClip clip;
        readonly List<Span> spans = new List<Span>();
        readonly (VideoClip clip, VideoSource source, VideoTimeReference reference, bool loop, bool skip, VideoAudioOutputMode audio, bool playing) before;
        bool cleared, seeking, seeked, seekDone;
        long seekFrame;
        float seekAt;
        public bool Has => player != null && clip != null && spans.Count > 0;
        public string ClipName => clip ? clip.name : null;
        /// <summary>Whether the player is prepared and playing (for the checks).</summary>
        public string State => player ? $"prepared {player.isPrepared}, playing {player.isPlaying}, time {player.time:F2}, seeking {seeking}, spans {string.Join(" ", spans.Select(x => $"{x.start:F1}-{x.end:F1}+{x.clipIn:F1}"))}" : "none";
        /// <summary>Whether the player shows the clip's time (within its 0.2 s re-seek margin, with some slack): for the checks.</summary>
        public bool Synced => player && player.frame >= 0 && VideoTime >= 0 && Math.Abs(player.time - VideoTime) < 0.3;
        /// <summary>The player's frame (−1 before its first).</summary>
        public long Frame => player ? player.frame : -1;
        /// <summary>The texture the screens sample (the venue's RenderTexture), or null.</summary>
        public RenderTexture Texture => player ? player.targetTexture : null;
        /// <summary>The video time shown at the last Update, or −1 with none.</summary>
        public double VideoTime { get; private set; } = -1;

        public SongScreens(SongTimeline timeline)
        {
            foreach (var (sub, track) in timeline.Tracks<VideoPlayableTrack>())
            {
                if (track.videoClip == null) continue;
                var go = timeline.Find(track.videoPlayerReference?.ObjectName);
                var p = go ? go.GetComponent<VideoPlayer>() : null;
                if (p == null) continue;
                foreach (var tc in track.GetClips())
                {
                    // the part before the sub-timeline plays is skipped
                    double s = sub.Offset + tc.start, e = Math.Min(sub.Offset + tc.end, sub.End);
                    double clipIn = tc.clipIn + Math.Max(0, sub.Begin - s);
                    s = Math.Max(s, sub.Begin);
                    if (e > s) spans.Add(new Span { start = s, end = e, clipIn = clipIn });
                }
                if (spans.Count == 0) continue;
                player = p;
                clip = track.videoClip;
                break; // one video track a timeline (the Screen sub-timeline's)
            }
            spans.Sort((a, b) => a.start.CompareTo(b.start));
            if (player == null) return;
            before = (player.clip, player.source, player.timeReference, player.isLooping, player.skipOnDrop, player.audioOutputMode, player.isPlaying);
            player.Stop();
            player.source = VideoSource.VideoClip;
            player.clip = clip;
            player.isLooping = false;
            player.audioOutputMode = VideoAudioOutputMode.None;
            player.timeReference = VideoTimeReference.ExternalTime;
            player.skipOnDrop = true;
            player.seekCompleted += SeekDone;
            player.Prepare();
        }

        void SeekDone(VideoPlayer p) => seekDone = true;

        /// <summary>The video at Root time t.</summary>
        public void Update(double t)
        {
            if (!Has) return;
            if (!cleared)
            {
                // cleared to black when the clip is set (the texture is undefined until the player's first frame)
                var rt = player.targetTexture;
                if (rt)
                {
                    var was = RenderTexture.active;
                    RenderTexture.active = rt;
                    GL.Clear(true, true, Color.black);
                    RenderTexture.active = was;
                }
                cleared = true;
            }
            Span span = null;
            foreach (var s in spans) if (s.start <= t) span = s;
            if (span == null) { VideoTime = -1; if (player.isPlaying) player.Pause(); return; }
            double hold = Math.Floor(clip.length); // HoldMovie: VideoPlayer.time = (long)length
            bool inClip = t < span.end;
            double time = Math.Min((inClip ? t : span.end) - span.start + span.clipIn, hold);
            VideoTime = time;
            if (!player.isPrepared) return;
            // (one seek at a time, and the drift measured only once a frame is up: the player's time reads 0 until then, and
            // a seek before the last one is shown starts it over, so it would never show one)
            // (a seek counts as done once the player has said so and shown a frame since, its time then reading the new place,
            // or after two seconds without that: seeking again before then starts it over, and it would never move on)
            if (seeking && ((seekDone && player.frame != seekFrame) || Time.realtimeSinceStartup - seekAt > 2)) seeking = false;
            if (!seeking && (player.frame >= 0 ? Math.Abs(player.time - time) >= 0.2 : !seeked))
            {
                seeking = seeked = true;
                seekDone = false;
                seekFrame = player.frame;
                seekAt = Time.realtimeSinceStartup;
                player.time = time;
            }
            player.externalReferenceTime = time;
            // playing inside a clip; held (paused) before its first, past its end, at its last whole second
            if (inClip && time < hold) { if (!player.isPlaying) player.Play(); }
            else if (player.isPlaying) player.Pause();
        }

        public void Dispose()
        {
            if (player == null) return;
            player.seekCompleted -= SeekDone;
            player.Stop();
            player.source = before.source;
            player.clip = before.clip;
            player.timeReference = before.reference;
            player.isLooping = before.loop;
            player.skipOnDrop = before.skip;
            player.audioOutputMode = before.audio;
            if (before.playing) player.Play();
        }
    }
}
