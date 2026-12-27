using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// One of the game's song-timeline classes (Core.dll, 5.1.0 dump.cs), fields only (M17b): TimelineTypes.cs has the
// rest and says what they're for.
namespace Inspix.Timeline
{
    /// <summary>Material values on venue renderers named by path (RendererTrack, 13172).</summary>
    [TrackClipType(typeof(RendererClip))]
    [TrackClipType(typeof(IntegratedRendererClip))]
    public sealed class RendererTrack : TrackAsset
    {
        [SerializeField] bool useOriginalMaterial;
        [SerializeField] TimelineBindableField[] targetObjects;
        [SerializeField] int materialIndex;
        [SerializeField] string[] colorPropertyNames;
        [SerializeField] string[] floatPropertyNames;
        [SerializeField] string[] texturePropertyNames;
        [SerializeField] string[] keywords;
        [SerializeField] string[] textureStPropertyNames;
        [SerializeField, HideInInspector] bool isClipsIntegrated;
        public bool UseOriginalMaterial => useOriginalMaterial;
        public TimelineBindableField[] TargetObjects => targetObjects;
        public int MaterialIndex => materialIndex;
        public string[] ColorPropertyNames => colorPropertyNames;
        public string[] FloatPropertyNames => floatPropertyNames;
        public string[] TexturePropertyNames => texturePropertyNames;
        public string[] Keywords => keywords;
        public string[] TextureStPropertyNames => textureStPropertyNames;
    }
}
