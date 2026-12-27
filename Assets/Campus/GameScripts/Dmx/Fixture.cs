using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;

// One of the game's lighting-console classes (Inspix.Dmx, Core.dll, 5.1.0 dump.cs), fields only (M17b): DmxData.cs
// has the rest and says what they're for.
namespace Inspix.Dmx
{
    /// <summary>A light (Fixture, 12846): its id, every property's default and range, its gobo and beam textures.</summary>
    public class Fixture : MonoBehaviour
    {
        [SerializeField] BasePropertySetter internalSetter;
        [SerializeField] int updateMask;
        [SerializeField] RangedFloat dim;
        [SerializeField] RangedFloat pan;
        [SerializeField] RangedFloat tilt;
        [SerializeField] RangedFloat roll;
        [SerializeField] Color color;
        [SerializeField] RangedFloat sourceDiameterWS;
        [SerializeField] RangedFloat beamZoom;
        [SerializeField] RangedFloat beamRange;
        [SerializeField] RangedFloat shaperX;
        [SerializeField] RangedFloat shaperY;
        [SerializeField] Texture[] beamTextures;
        [SerializeField] Mesh[] beamMeshes;
        [SerializeField] float beamBaseMapFactor;
        [SerializeField] bool beamExponentialAttenuation;
        [SerializeField] RangedFloat beamBaseTexture;
        [SerializeField] RangedFloat strobeSwitch;
        [SerializeField] RangedFloat strobeSpeed;
        [SerializeField] RangedFloat beamRotateSpeed;
        [SerializeField] RangedFloat beamFresnel;
        [SerializeField] RangedFloat beamZoomAtten;
        [SerializeField] RangedFloat beamRangeAtten;
        [SerializeField] RangedFloat beamMesh;
        [SerializeField] RangedFloat rootBoostPower;
        [SerializeField] RangedFloat rootBoostRange;
        [SerializeField] RangedFloat rootBoostAttenPower;
        [SerializeField] Texture[] gobo1BeamTextures;
        [SerializeField] Mesh[] gobo1BeamMeshes;
        [SerializeField] RangedFloat gobo1BeamBaseTexture;
        [SerializeField] RangedFloat gobo1BeamMesh;
        [SerializeField] Texture[] goboTextures;
        [SerializeField] RangedFloat goboBaseMapFactor;
        [SerializeField] RangedFloat goboBaseTexture;
        [SerializeField] RangedFloat goboZoom;
        [SerializeField] RangedFloat goboRangeMin;
        [SerializeField] RangedFloat goboRangeMax;
        [SerializeField] RangedFloat goboAttenuation;
        [SerializeField] RangedFloat goboAlphaCoefficient;
        [SerializeField] Texture[] gobo1Textures;
        [SerializeField] RangedFloat gobo1BaseTexture;
        [SerializeField] int goboSrcColorBlendMode;
        [SerializeField] int fixtureId;
        [SerializeField] Vector3 unityTransformPositionOffset;

        public int FixtureId => fixtureId;
        public BasePropertySetter Setter => internalSetter;
        public Color DefaultColor => color;
        public float BeamBaseMapFactor => beamBaseMapFactor;
        public bool BeamExponentialAttenuation => beamExponentialAttenuation;
        public int GoboSrcColorBlendMode => goboSrcColorBlendMode;
        public Texture[] BeamTextures => beamTextures ?? Array.Empty<Texture>();
        public Texture[] Gobo1BeamTextures => gobo1BeamTextures ?? Array.Empty<Texture>();
        public Texture[] GoboTextures => goboTextures ?? Array.Empty<Texture>();
        public Texture[] Gobo1Textures => gobo1Textures ?? Array.Empty<Texture>();
        public RangedFloat Gobo1BeamBaseTexture => gobo1BeamBaseTexture;

        /// <summary>The RangedFloat of a FixtureProperty code (Fixture.GetDefaultProperty's fields), or null for none.</summary>
        public RangedFloat? Range(int property)
        {
            switch (property)
            {
                case 101: return dim;
                case 201: return pan;
                case 202: return tilt;
                case 203: return roll;
                case 401: return beamZoom;
                case 402: return beamRange;
                case 403: return sourceDiameterWS;
                case 404: return shaperX;
                case 405: return shaperY;
                case 501: return beamBaseTexture;
                case 502: return strobeSwitch;
                case 503: return strobeSpeed;
                case 504: return beamRotateSpeed;
                case 505: return beamFresnel;
                case 506: return beamZoomAtten;
                case 507: return beamRangeAtten;
                case 508: return beamMesh;
                case 509: return rootBoostPower;
                case 510: return rootBoostRange;
                case 511: return rootBoostAttenPower;
                case 601: return goboBaseTexture;
                case 602: return goboZoom;
                case 603: return goboRangeMin;
                case 604: return goboRangeMax;
                case 605: return goboAttenuation;
                case 606: return goboBaseMapFactor;
                case 607: return goboAlphaCoefficient;
                case 608: return gobo1BaseTexture;
                default: return null;
            }
        }
    }
}
