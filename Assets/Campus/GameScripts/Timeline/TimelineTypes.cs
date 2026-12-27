using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// The game's own song-timeline tracks and clips (Core.dll, 5.1.0 dump.cs), fields only, so the show timelines' bundles
// (3d_timeline_*) load their data instead of missing scripts (M17b). The bundles carry type trees, so Unity fills these by
// field name. Nothing here runs: HasuCampus reads the fields (TimelineLighting, SongCamera, LightAim, SongScreens) and
// does the game's mixing itself; the clips play as empty playables. TypeDefIndex of each class in a comment.
namespace Inspix.Timeline
{
    /// <summary>A scene object named by path, bound at run time (TimelineBindableField, 13101).</summary>
    [Serializable]
    public sealed class TimelineBindableField
    {
        [SerializeField] string objectName;
        public string ObjectName => objectName;
    }

    /// <summary>A member's bone a camera or light follows, and its weight (AvatarTrackingSetting, 13116).</summary>
    [Serializable]
    public sealed class AvatarTrackingSetting
    {
        [SerializeField] int characterId;
        [SerializeField] HumanBodyBones bone;
        [SerializeField] float weight;
        public int CharacterId => characterId;
        public HumanBodyBones Bone => bone;
        public float Weight => weight;
    }

    /// <summary>One set of renderer track values (RendererClipStruct, 13160).</summary>
    [Serializable]
    public struct RendererClipStruct
    {
        [SerializeField, ColorUsage(true, true)] Color[] colorValues;
        [SerializeField] float[] floatValues;
        [SerializeField] Texture[] textureValues;
        [SerializeField] bool[] keywordValues;
        [SerializeField] Vector4[] textureStValues;
        public Color[] ColorValues => colorValues;
        public float[] FloatValues => floatValues;
        public Texture[] TextureValues => textureValues;
        public bool[] KeywordValues => keywordValues;
        public Vector4[] TextureStValues => textureStValues;
    }

    /// <summary>Which way the song camera's rig follows the members (ActiveCameraClip.TrackingType).</summary>
    public enum CameraTrackingType { BasePointTracking = 0, LookAtPointTracking = 1 }

    /// <summary>VideoPlayableBehaviour (13258): no fields.</summary>
    [Serializable]
    public class VideoPlayableBehaviour : PlayableBehaviour { }
}

namespace Inspix
{
    /// <summary>The members' renderers an avatar track addresses, by character and mesh category (12654).</summary>
    [Serializable]
    public sealed class AvatarModelsMaterialSlotResolver
    {
        [SerializeField, HideInInspector] int avatarCostumeId;
        [SerializeField] int[] characterIds;
        [SerializeField] int[] modelPartCategoryIndexes;
        public int[] CharacterIds => characterIds ?? Array.Empty<int>();
        public int[] ModelPartCategoryIndexes => modelPartCategoryIndexes ?? Array.Empty<int>();
    }
}
