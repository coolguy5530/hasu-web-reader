using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// One of the game's song-timeline classes (Core.dll, 5.1.0 dump.cs), fields only (M17b): TimelineTypes.cs has the
// rest and says what they're for.
namespace Inspix.Timeline
{
    /// <summary>A renderer track's clip: one set of values (RendererClip, 13166).</summary>
    public sealed class RendererClip : PlayableAsset, ITimelineClipAsset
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
        public ClipCaps clipCaps => ClipCaps.Blending;
        public override Playable CreatePlayable(PlayableGraph graph, GameObject owner) => Playable.Create(graph);
    }
}
