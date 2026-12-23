using System;
using UnityEngine;
using UnityEngine.Serialization;

namespace Inspix
{
    // The game's serialized helper bone types (Core.dll, 5.1.0 dump.cs TypeDefIndex 12471-12473, 12486), fields only.

    public enum SubBoneCategory { None = 0, Swing = 1, Twist = 2, Follow = 3, Scale = 4, LookAtTwist = 5, LookAt = 6, Move = 7 }

    public enum Axis { None = 0, Forward = 1, Up = 2, Right = 3 }

    [Serializable]
    public class BonePairDefinition
    {
        [SerializeField] string[] outputs;
        [SerializeField] string[] inputs;
        [SerializeField] SubBoneCategory category;
        [SerializeField] float magnification;
        [SerializeField, FormerlySerializedAs("axis")] Axis outputAxis;
        [SerializeField] Axis inputAxis;
        [SerializeField] float maxAngle;
        [SerializeField] float minAngle;

        public string[] Outputs => outputs;
        public string[] Inputs => inputs;
        public SubBoneCategory Category => category;
        public float Magnification => magnification;
        public Axis OutputAxis => outputAxis;
        public Axis InputAxis => inputAxis;
        public float MaxAngle => maxAngle;
        public float MinAngle => minAngle;
    }

    [Serializable]
    public class SubBoneMetaData
    {
        [SerializeField] string[] outputs;
        [SerializeField] string[] inputs;
        [SerializeField] Quaternion initialMainRotation;
        [SerializeField] Quaternion initialSubRotation;
        [SerializeField] Vector3 initialSubPosition;
        [SerializeField] Vector3 initialMainForward;
        [SerializeField] Vector3 initialSubForward;
        [SerializeField] Vector3 initialMainRight;
        [SerializeField] Vector3 initialSubRight;
        [SerializeField] Vector3 initialMainUp;
        [SerializeField] Vector3 initialSubUp;

        public string[] Outputs => outputs;
        public string[] Inputs => inputs;
        public Quaternion InitialMainRotation => initialMainRotation;
        public Quaternion InitialSubRotation => initialSubRotation;
        public Vector3 InitialSubPosition => initialSubPosition;
        public Vector3 InitialMainRight => initialMainRight;
    }
}
