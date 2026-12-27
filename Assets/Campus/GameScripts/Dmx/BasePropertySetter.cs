using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;

// One of the game's lighting-console classes (Inspix.Dmx, Core.dll, 5.1.0 dump.cs), fields only (M17b): DmxData.cs
// has the rest and says what they're for.
namespace Inspix.Dmx
{
    /// <summary>What turns a fixture's values into transforms and materials (BasePropertySetter, 12840).</summary>
    public class BasePropertySetter : MonoBehaviour
    {
        [SerializeField] protected Transform panTransform;
        [SerializeField] protected Vector3 panAxis;
        [SerializeField] protected Transform tiltTransform;
        [SerializeField] protected Vector3 tiltAxis;
        [SerializeField] protected Transform rollTransform;
        [SerializeField] protected Vector3 rollAxis;
        [SerializeField] protected Transform unityTransformPositionOffsetTarget;
        public Transform PanTransform => panTransform;
        public Vector3 PanAxis => panAxis;
        public Transform TiltTransform => tiltTransform;
        public Vector3 TiltAxis => tiltAxis;
    }
}
