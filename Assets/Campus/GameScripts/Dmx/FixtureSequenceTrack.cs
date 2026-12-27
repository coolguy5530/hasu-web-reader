using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;

// One of the game's lighting-console classes (Inspix.Dmx, Core.dll, 5.1.0 dump.cs), fields only (M17b): DmxData.cs
// has the rest and says what they're for.
namespace Inspix.Dmx.Timeline
{
    /// <summary>A sequence of cues on the FixtureCues under its bound object (FixtureSequenceTrack, 12939).</summary>
    [TrackClipType(typeof(FixtureSequenceClip))]
    [TrackBindingType(typeof(GameObject))]
    public class FixtureSequenceTrack : TrackAsset { }
}
