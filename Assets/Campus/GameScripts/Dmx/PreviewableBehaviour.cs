using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;

// One of the game's lighting-console classes (Inspix.Dmx, Core.dll, 5.1.0 dump.cs), fields only (M17b): DmxData.cs
// has the rest and says what they're for.
namespace Inspix.Dmx
{
    /// <summary>PreviewableBehaviour (12920): an editor preview's settings.</summary>
    public abstract class PreviewableBehaviour : MonoBehaviour
    {
        [SerializeField] protected bool resetWhenPreviewStop;
        [SerializeField] protected float previewSpeed;
        [SerializeField] protected bool pausePreview;
    }
}
