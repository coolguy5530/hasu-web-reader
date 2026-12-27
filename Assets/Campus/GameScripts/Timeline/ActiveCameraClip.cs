using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// One of the game's song-timeline classes (Core.dll, 5.1.0 dump.cs), fields only (M17b): TimelineTypes.cs has the
// rest and says what they're for.
namespace Inspix.Timeline
{
    /// <summary>The song camera on air for a stretch, and what its rig follows (ActiveCameraClip, 13236).</summary>
    public sealed class ActiveCameraClip : PlayableAsset, ITimelineClipAsset
    {
        [SerializeField] int trackingMode;
        [SerializeField] TimelineBindableField activeCameraBindableField;
        [SerializeField] TimelineBindableField lookAtTargetRootBindableField;
        [SerializeField] TimelineBindableField lookAtTargetBindableField;
        [SerializeField] bool shouldUpdateTracePoint;
        [SerializeField] bool useComplexBasePoint;
        [SerializeField] AvatarTrackingSetting[] trackingPoints;
        [SerializeField] bool ignoreHeight;
        [SerializeField] float smoothTimeSec;
        public CameraTrackingType Mode => (CameraTrackingType)trackingMode;
        public string Camera => activeCameraBindableField?.ObjectName ?? "";
        public string LookAtRoot => lookAtTargetRootBindableField?.ObjectName ?? "";
        public string LookAt => lookAtTargetBindableField?.ObjectName ?? "";
        public bool ShouldUpdateTracePoint => shouldUpdateTracePoint;
        public bool UseComplexBasePoint => useComplexBasePoint;
        public AvatarTrackingSetting[] TrackingPoints => trackingPoints ?? Array.Empty<AvatarTrackingSetting>();
        public bool IgnoreHeight => ignoreHeight;
        public float SmoothTimeSec => smoothTimeSec;
        public ClipCaps clipCaps => ClipCaps.Blending;
        public override Playable CreatePlayable(PlayableGraph graph, GameObject owner) => Playable.Create(graph);
    }
}
