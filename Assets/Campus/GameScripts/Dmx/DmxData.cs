using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;

// The game's lighting console (Inspix.Dmx, Core.dll, 5.1.0 dump.cs), fields only (M17b). Stage 38 holds one Fixture per
// light with its setter (pan/tilt transforms, the BeamCylinder cone, the BeamDecal pool, the Densyoku meshes), and each
// song timeline's FixtureSequence sub-timelines play FixtureCues on them. They used to load as missing scripts; with these
// they load their data, and still do nothing: no Unity messages here, so the campus walk is unchanged. DmxConsole (the
// port of the game's cue playback and setter) reads them during a show. TypeDefIndex of each class in a comment.
namespace Inspix.Dmx
{
    /// <summary>A property's default as a normalized value in [min, min + length] (RangedFloat, 12921).</summary>
    [Serializable]
    public struct RangedFloat
    {
        [SerializeField] float value;
        [SerializeField] float min;
        [SerializeField] float length;
        public float Value => value;
        public float Min => min;
        public float Length => length;
    }

    /// <summary>A property value of one fixture in a cue (ValueLayerData, 12857).</summary>
    [Serializable]
    public class ValueLayerData
    {
        public int property;
        public float value;
    }

    /// <summary>A cue's values for one fixture (ValueLayerEntity, 12856).</summary>
    [Serializable]
    public class ValueLayerEntity
    {
        [SerializeField] Fixture fixture;
        public int fixtureId;
        public ValueLayerData[] dataArray;
    }

    /// <summary>A waveform effect on one property (EffectLayerData, 12860).</summary>
    [Serializable]
    public class EffectLayerData
    {
        public int property;
        public int formIndex;
        public int subformIndex;
        public float speed;
        public int direction;
        public float lowValue;
        public float highValue;
        public float phaseOffset;
        public float width;
        public bool flipWing;
        public float shots;
    }

    /// <summary>A cue's effects for one fixture (EffectLayerEntity, 12859).</summary>
    [Serializable]
    public class EffectLayerEntity
    {
        [SerializeField] Fixture fixture;
        public int fixtureId;
        public EffectLayerData[] dataArray;
        public int fixtureID;
    }

    /// <summary>WeightData (12863): only its IndividualFade is serialized (in FixtureSequenceBehaviour).</summary>
    public struct WeightData
    {
        /// <summary>A fade or delay for one fixture's property (WeightData.IndividualFade, 12862).</summary>
        [Serializable]
        public struct IndividualFade
        {
            public int fixtureId;
            public float fadeSeconds;
            public int property;
        }
    }
}

namespace Inspix.Dmx.Timeline
{
    /// <summary>What a cue clip plays: which cue, its speed and fades (FixtureSequenceBehaviour, 12935).</summary>
    [Serializable]
    public class FixtureSequenceBehaviour : PlayableBehaviour
    {
        [SerializeField] int cueIndex;
        [SerializeField] float speedScale;
        [SerializeField] float syncEffectTime;
        [SerializeField] float fadePosition;
        [SerializeField] float fadeColor;
        [SerializeField] float fadeFocus;
        [SerializeField] List<Inspix.Dmx.WeightData.IndividualFade> individualFade;
        [SerializeField] List<Inspix.Dmx.WeightData.IndividualFade> individualDelay;
        public int CueIndex => cueIndex;
        public float SpeedScale => speedScale;
        public float SyncEffectTime => syncEffectTime;
        public float FadePosition => fadePosition;
        public float FadeColor => fadeColor;
        public float FadeFocus => fadeFocus;
        public IReadOnlyList<Inspix.Dmx.WeightData.IndividualFade> IndividualFade => individualFade ?? new List<Inspix.Dmx.WeightData.IndividualFade>();
        public IReadOnlyList<Inspix.Dmx.WeightData.IndividualFade> IndividualDelay => individualDelay ?? new List<Inspix.Dmx.WeightData.IndividualFade>();
    }

    /// <summary>BeamRootBoostBehaviour (12930): the beams' root boost while a clip plays.</summary>
    [Serializable]
    public class BeamRootBoostBehaviour : PlayableBehaviour
    {
        [SerializeField] float rootBoostPower;
        [SerializeField] float rootBoostRange;
        [SerializeField] float rootBoostAttenPower;
        public float Power => rootBoostPower;
        public float Range => rootBoostRange;
        public float AttenPower => rootBoostAttenPower;
    }
}
