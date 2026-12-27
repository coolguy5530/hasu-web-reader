using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// One of the game's song-timeline classes (Core.dll, 5.1.0 dump.cs), fields only (M17b): TimelineTypes.cs has the
// rest and says what they're for.
namespace Inspix.Timeline
{
    /// <summary>A stretch of the screen video (VideoPlayableClip, 13259).</summary>
    public class VideoPlayableClip : PlayableAsset, ITimelineClipAsset
    {
        [SerializeField] VideoPlayableBehaviour template;
        public ClipCaps clipCaps => ClipCaps.None;
        public override Playable CreatePlayable(PlayableGraph graph, GameObject owner) => Playable.Create(graph);
    }
}
