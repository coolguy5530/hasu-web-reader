using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// One of the game's song-timeline classes (Core.dll, 5.1.0 dump.cs), fields only (M17b): TimelineTypes.cs has the
// rest and says what they're for.
namespace Inspix.Timeline
{
    /// <summary>A light turned onto members while it plays (LightLookAtClip, 13140).</summary>
    public sealed class LightLookAtClip : PlayableAsset, ITimelineClipAsset
    {
        [SerializeField] public HumanBodyBones humanBones;
        [SerializeField] public bool IsFollowing;
        [SerializeField] bool useComplexBasePoint;
        [SerializeField] AvatarTrackingSetting[] trackingPoints;
        [SerializeField] public bool FollowZeroHeight;
        [SerializeField] float smoothTimeSec;
        public bool UseComplexBasePoint => useComplexBasePoint;
        public AvatarTrackingSetting[] TrackingPoints => trackingPoints ?? Array.Empty<AvatarTrackingSetting>();
        public float SmoothTimeSec => smoothTimeSec;
        public ClipCaps clipCaps => ClipCaps.Blending;
        public override Playable CreatePlayable(PlayableGraph graph, GameObject owner) => Playable.Create(graph);
    }
}
