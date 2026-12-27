using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;

// One of the game's lighting-console classes (Inspix.Dmx, Core.dll, 5.1.0 dump.cs), fields only (M17b): DmxData.cs
// has the rest and says what they're for.
namespace Inspix.Dmx
{
    /// <summary>A moving head's or a Densyoku light's setter: its cone, pool and materials (FixturePropertySetter, 12905).</summary>
    public class FixturePropertySetter : BasePropertySetter
    {
        [SerializeField] Transform beamTransform;
        [SerializeField] Transform goboTransform;
        [SerializeField] public MeshFilter beamFilter;
        [SerializeField] public Renderer beamRenderer;
        [SerializeField] public MeshRenderer goboRenderer;
        [SerializeField] public Material beamMaterial;
        [SerializeField] public Material goboMaterial;
        [SerializeField] float minimumDim;
        [SerializeField] bool isGoboImportant;
        [SerializeField] bool alwaysShowBeam;
        public Transform BeamTransform => beamTransform;
        public Transform GoboTransform => goboTransform;
        public float MinimumDim => minimumDim;
        public bool AlwaysShowBeam => alwaysShowBeam;
    }
}
