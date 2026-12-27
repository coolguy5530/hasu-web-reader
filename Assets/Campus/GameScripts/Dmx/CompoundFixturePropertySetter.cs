using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;

// One of the game's lighting-console classes (Inspix.Dmx, Core.dll, 5.1.0 dump.cs), fields only (M17b): DmxData.cs
// has the rest and says what they're for.
namespace Inspix.Dmx
{
    /// <summary>A setter that turns its own pan/tilt and passes the rest to inner ones (CompoundFixturePropertySetter, 12844).</summary>
    public class CompoundFixturePropertySetter : BasePropertySetter
    {
        [SerializeField] BasePropertySetter[] fixturePropertySetters;
        public BasePropertySetter[] Setters => fixturePropertySetters ?? Array.Empty<BasePropertySetter>();
    }
}
