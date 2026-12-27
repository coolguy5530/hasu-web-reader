using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// One of the game's song-timeline classes (Core.dll, 5.1.0 dump.cs), fields only (M17b): TimelineTypes.cs has the
// rest and says what they're for.
namespace Inspix.Timeline
{
    /// <summary>Which song camera is on air (ActiveCameraTrack, 13240).</summary>
    [TrackClipType(typeof(ActiveCameraClip))]
    public sealed class ActiveCameraTrack : TrackAsset { }
}
