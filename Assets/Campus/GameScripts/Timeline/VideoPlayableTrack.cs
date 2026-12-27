using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// One of the game's song-timeline classes (Core.dll, 5.1.0 dump.cs), fields only (M17b): TimelineTypes.cs has the
// rest and says what they're for.
namespace Inspix.Timeline
{
    /// <summary>The screen video and the venue's VideoPlayer it plays on (VideoPlayableTrack, 13263).</summary>
    [TrackClipType(typeof(VideoPlayableClip))]
    public class VideoPlayableTrack : TrackAsset
    {
        [SerializeField] public VideoClip videoClip;
        [SerializeField] public TimelineBindableField videoPlayerReference;
    }
}
