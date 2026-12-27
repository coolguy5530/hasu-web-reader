using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// One of the game's song-timeline classes (Core.dll, 5.1.0 dump.cs), fields only (M17b): TimelineTypes.cs has the
// rest and says what they're for.
namespace Inspix.Timeline.Avatar
{
    /// <summary>Material values on the members (CharacterLighting: key light, shadow, rim ...; AvatarRendererTrack, 13393).</summary>
    [TrackClipType(typeof(RendererClip))]
    [TrackClipType(typeof(IntegratedRendererClip))]
    public sealed class AvatarRendererTrack : TrackAsset
    {
        /// <summary>A mesh by name and its material slots (AvatarRendererTrack.AvatarMaterialReference, 13387).</summary>
        [Serializable]
        public sealed class AvatarMaterialReference
        {
            [SerializeField] string meshName;
            [SerializeField] int[] materialIndexes;
            public string MeshName => meshName;
            public int[] MaterialIndexes => materialIndexes ?? Array.Empty<int>();
        }

        [SerializeField] bool useOriginalMaterial;
        [SerializeField] bool useAvatarPartsSelector = true;
        [SerializeField] AvatarModelsMaterialSlotResolver materialSlotResolver;
        [SerializeField] int[] avatarCostumeId;
        [SerializeField] AvatarMaterialReference[] materialRefDataArray;
        [SerializeField] string[] colorPropertyNames;
        [SerializeField] string[] floatPropertyNames;
        [SerializeField] string[] texturePropertyNames;
        [SerializeField] string[] keywords;
        [SerializeField] string[] textureStPropertyNames;
        [SerializeField, HideInInspector] bool isClipsIntegrated;
        public bool UseOriginalMaterial => useOriginalMaterial;
        public bool UseAvatarPartsSelector => useAvatarPartsSelector;
        public AvatarModelsMaterialSlotResolver Resolver => materialSlotResolver;
        public int[] AvatarCostumeId => avatarCostumeId ?? Array.Empty<int>();
        public AvatarMaterialReference[] MaterialRefDataArray => materialRefDataArray ?? Array.Empty<AvatarMaterialReference>();
        public string[] ColorPropertyNames => colorPropertyNames;
        public string[] FloatPropertyNames => floatPropertyNames;
        public string[] TexturePropertyNames => texturePropertyNames;
        public string[] Keywords => keywords;
        public string[] TextureStPropertyNames => textureStPropertyNames;
    }
}
