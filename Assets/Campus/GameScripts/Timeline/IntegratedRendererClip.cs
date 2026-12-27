using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// One of the game's song-timeline classes (Core.dll, 5.1.0 dump.cs), fields only (M17b): TimelineTypes.cs has the
// rest and says what they're for.
namespace Inspix.Timeline
{
    /// <summary>
    /// Many renderer clips in one (IntegratedRendererClip, 13159): sub-clips in the timeline's own time, each naming one of
    /// the templates.
    /// </summary>
    public sealed class IntegratedRendererClip : PlayableAsset
    {
        [Serializable]
        public struct Clip
        {
            public double StartSec;
            public double EndSec;
            public ushort ClipTemplateIndex;
        }

        [SerializeField] RendererClipStruct[] clipDataTemplates;
        [SerializeField] Clip[] clips;
        public RendererClipStruct[] Templates => clipDataTemplates;
        public Clip[] Clips => clips;
        public override Playable CreatePlayable(PlayableGraph graph, GameObject owner) => Playable.Create(graph);
    }
}
