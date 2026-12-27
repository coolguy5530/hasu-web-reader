using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace HasuCampus
{
    /// <summary>
    /// Everything a segment's own timeline does on the venue (M17b, #65), for a show: the timeline itself with its native
    /// tracks (SongTimeline), the renderer and avatar tracks (TimelineLighting), the moving lights and follow spots
    /// (DmxConsole, LightAim), the song cameras (SongCamera), the projection (SongScreens) and the passes that draw the
    /// lights (StageLightPasses). Draw at Root time t (seconds from the segment's start); Dispose puts the venue back as
    /// it was.
    /// </summary>
    public sealed class SongStage : IDisposable
    {
        public SongTimeline Timeline { get; private set; }
        public TimelineLighting Lighting { get; private set; }
        public DmxConsole Lights { get; private set; }
        public SongCamera Cameras { get; private set; }
        public SongScreens Screens { get; private set; }
        StageLightPasses passes;
        bool disposed;
        public SongCamera.Pose? CameraPose { get; private set; }

        /// <summary>Load a timeline and bind its parts; done gets the stage or an error (a stage that failed is disposed).</summary>
        public static IEnumerator Load(string timeline, Scene venue, IReadOnlyDictionary<int, GameObject> performers,
            Action<SongStage, Exception> done)
        {
            SongTimeline tl = null;
            Exception error = null;
            yield return SongTimeline.Load(timeline, venue, (t, e) => { tl = t; error = e; });
            if (error != null) { done(null, error); yield break; }
            var stage = new SongStage { Timeline = tl };
            try
            {
                stage.Lighting = new TimelineLighting(tl, performers);
                stage.Lights = new DmxConsole(tl);
                stage.Cameras = new SongCamera(tl);
                stage.Screens = new SongScreens(tl);
                stage.passes = new StageLightPasses();
                Debug.Log($"[campus] {timeline}: {tl.Subs.Count} sub-timelines, {tl.BoundByName} tracks bound by name" +
                          (tl.Unbound.Count > 0 ? $" ({tl.Unbound.Count} not found: {string.Join(", ", tl.Unbound)})" : "") +
                          $"; {stage.Lighting.VenueTracks} venue and {stage.Lighting.AvatarTracks} avatar renderer tracks; " +
                          $"{stage.Lights.Fixtures} fixtures, {stage.Lights.Sequences} cue tracks ({stage.Lights.CueClips} clips), " +
                          $"{stage.Lights.Aim.Tracks} follow spots; {stage.Cameras.Clips} camera clips on {stage.Cameras.Rigs} rigs; " +
                          $"screens {(stage.Screens.Has ? stage.Screens.ClipName : "none")}");
            }
            catch (Exception e)
            {
                stage.Dispose();
                done(null, e);
                yield break;
            }
            done(stage, null);
        }

        /// <summary>The timeline at Root time t (show time showTime, the strobes' clock), the members' bones from `bone`.</summary>
        public void Draw(double t, double showTime, LightAim.BoneAt bone)
        {
            if (disposed) return;
            Timeline.Evaluate(t);
            Lighting.Apply(t);
            Lights.Advance(t);
            Lights.Draw(showTime, Lights.Aim.Aim(t, bone));
            CameraPose = Cameras.At(t, bone);
            Screens.Update(t);
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            passes?.Dispose();
            Screens?.Dispose();
            Lights?.Dispose();
            Lighting?.Dispose();
            Timeline?.Dispose();
        }
    }
}
