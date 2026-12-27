using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;

// One of the game's lighting-console classes (Inspix.Dmx, Core.dll, 5.1.0 dump.cs), fields only (M17b): DmxData.cs
// has the rest and says what they're for.
namespace Inspix.Dmx.Timeline
{
    /// <summary>A cue clip (FixtureSequenceClip, 12937).</summary>
    public class FixtureSequenceClip : PlayableAsset, ITimelineClipAsset
    {
        public FixtureSequenceBehaviour template = new FixtureSequenceBehaviour();
        public ClipCaps clipCaps => ClipCaps.Blending;
        public override Playable CreatePlayable(PlayableGraph graph, GameObject owner) => Playable.Create(graph);
    }
}
