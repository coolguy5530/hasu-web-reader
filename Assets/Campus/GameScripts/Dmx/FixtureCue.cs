using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;

// One of the game's lighting-console classes (Inspix.Dmx, Core.dll, 5.1.0 dump.cs), fields only (M17b): DmxData.cs
// has the rest and says what they're for.
namespace Inspix.Dmx
{
    /// <summary>A lighting-console cue: values and effects for many fixtures (FixtureCue, 12855).</summary>
    public class FixtureCue : PreviewableBehaviour
    {
        public int indexInXml;
        public string displayName;
        public float beamIntensity;
        public float goboIntensity;
        public ValueLayerEntity[] valueLayerEntities;
        public EffectLayerEntity[] effectLayerEntities;
    }
}
