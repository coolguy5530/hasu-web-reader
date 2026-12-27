using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;

// One of the game's lighting-console classes (Inspix.Dmx, Core.dll, 5.1.0 dump.cs), fields only (M17b): DmxData.cs
// has the rest and says what they're for.
namespace Inspix.Dmx.Timeline
{
    /// <summary>The root boost of some fixtures (BeamRootBoostTrack, 12934).</summary>
    [TrackClipType(typeof(BeamRootBoostClip))]
    public class BeamRootBoostTrack : TrackAsset
    {
        [SerializeField] Inspix.Timeline.TimelineBindableField fixtureReferenceBindableField;
        [SerializeField] int[] targetIds;
        public int[] TargetIds => targetIds ?? Array.Empty<int>();
    }
}
