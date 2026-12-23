using System.Collections.Generic;
using System.Linq;
using Inspix;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// The game's Inspix.SubBoneController, as the browser's src/engine/subBoneController.ts ports it: every frame after
    /// the pose (and before MagicaCloth) it drives a costume's helper bones (`*Roll`, `*RollHalf`, `*BendHalf`, `*Slide`,
    /// `*Sub*`) from the arm and leg bones, spreading a twist along the forearm and keeping elbows, knees and hips from
    /// collapsing (docs/story-reader.md, "Twist / bend / slide helper bones").
    ///
    /// The rules are the prefab's own BonePairDefinitionMaster and its rest pose the prefab's SubBoneMetaData, read
    /// through the Core stubs (Assets/Campus/GameScripts): what the game's TwistSubBone, SwingSubBone and MoveSubBone
    /// Initialize from. Per helper, with q the input bone's local rotation and init its rest local rotation:
    /// - twist (TwistSubBone.UpdateTransform, RVA 0x4F64FA0): the twist of q·init⁻¹ about init·right
    ///   (QuaternionUtil.DecompositeSwingAndTwist) as AngleAxis(angle, init⁻¹·axis), then
    ///   localRotation = SlerpUnclamped(identity, that, magnification).
    /// - swing (SwingSubBone.UpdateTransform, 0x4F64C00): Slerp(identity, q·init⁻¹, magnification), its swing about
    ///   initialMainRight, then localRotation = swing · the helper's rest rotation.
    /// - move (MoveSubBone.UpdateTransform, 0x4F63680): the input's localEulerAngles minus its rest ones on the input
    ///   axis, wrapped to (-180, 180], clamped to [min, max] (and measured from the nearer limit when the range excludes
    ///   0), then localPosition = rest position + outputAxis · magnification / 180 · angle.
    /// </summary>
    public class SubBones
    {
        class Bone
        {
            public SubBoneCategory category;
            public Transform input;
            public Transform[] outputs;
            public float magnification, min, max;
            public Axis outputAxis, inputAxis;
            public Quaternion initMain, initInv, initSub;
            public Vector3 initPos, mainRight, twistAxis, initEuler;
            /// <summary>The outputs' local transforms as the prefab has them (Rest).</summary>
            public Quaternion[] restRot;
            public Vector3[] restPos;
        }

        readonly List<Bone> bones = new List<Bone>();

        /// <summary>How many helpers it drives, and how far the prefab's SubBoneMetaData is from the bones' rest (a check).</summary>
        public int Count => bones.Count;
        public string Report { get; private set; }

        /// <summary>
        /// A costume's helper bones, set up at rest (before any motion moves it); null without a SubBoneController (its
        /// stub didn't bind) or helper bones.
        /// </summary>
        public static SubBones Create(GameObject root)
        {
            var ctl = root.GetComponentsInChildren<SubBoneController>(true).FirstOrDefault();
            if (ctl == null || ctl.Master == null || ctl.Master.Definitions == null)
            {
                Debug.LogWarning($"[campus] {root.name}: no SubBoneController with its master (the Core stubs didn't bind)");
                return null;
            }
            // SubBonesCreator finds the bones among the costume's transforms by the costume prefix (KahDeA_) and the rule's name
            var all = new Dictionary<string, Transform>();
            foreach (var t in root.GetComponentsInChildren<Transform>(true)) all.TryAdd(t.name, t);
            var roll = all.Keys.FirstOrDefault(n => n.EndsWith("_LArmRoll", System.StringComparison.Ordinal));
            if (roll == null) return null;
            string prefix = roll.Substring(0, roll.Length - "LArmRoll".Length);
            string Bare(string n) => n.StartsWith(prefix, System.StringComparison.Ordinal) ? n.Substring(prefix.Length) : n;
            var meta = new Dictionary<string, SubBoneMetaData>();
            foreach (var d in ctl.Data ?? new SubBoneMetaData[0])
                if (d?.Outputs != null && d.Outputs.Length > 0) meta.TryAdd(Bare(d.Outputs[0]), d);

            var s = new SubBones();
            var rootInv = Quaternion.Inverse(root.transform.rotation);
            float worstRot = 0, worstPos = 0, worstRight = 0;
            int fromMeta = 0;
            foreach (var def in ctl.Master.Definitions)
            {
                if (def?.Inputs == null || def.Outputs == null || def.Inputs.Length == 0 || def.Outputs.Length == 0) continue;
                if (!all.TryGetValue(prefix + Bare(def.Inputs[0]), out var input)) continue;
                var outputs = def.Outputs.Select(o => all.TryGetValue(prefix + Bare(o), out var t) ? t : null).ToArray();
                if (outputs.Any(t => t == null)) continue; // (every rule has one output, on every costume so far)
                var b = new Bone
                {
                    category = def.Category, input = input, outputs = outputs, magnification = def.Magnification,
                    min = def.MinAngle, max = def.MaxAngle, outputAxis = def.OutputAxis, inputAxis = def.InputAxis,
                    // the rest as the bones stand now (the browser's way), replaced by the prefab's own data below
                    initMain = input.localRotation, initSub = outputs[0].localRotation, initPos = outputs[0].localPosition,
                    mainRight = rootInv * input.rotation * Vector3.right,
                    restRot = outputs.Select(o => o.localRotation).ToArray(), restPos = outputs.Select(o => o.localPosition).ToArray(),
                };
                if (meta.TryGetValue(Bare(def.Outputs[0]), out var m))
                {
                    worstRot = Mathf.Max(worstRot, Quaternion.Angle(m.InitialMainRotation, b.initMain), Quaternion.Angle(m.InitialSubRotation, b.initSub));
                    worstPos = Mathf.Max(worstPos, (m.InitialSubPosition - b.initPos).magnitude);
                    worstRight = Mathf.Max(worstRight, Vector3.Angle(m.InitialMainRight, b.mainRight));
                    b.initMain = m.InitialMainRotation;
                    b.initSub = m.InitialSubRotation;
                    b.initPos = m.InitialSubPosition;
                    b.mainRight = m.InitialMainRight;
                    fromMeta++;
                }
                b.initInv = Quaternion.Inverse(b.initMain);
                b.twistAxis = b.initMain * Vector3.right;
                b.initEuler = b.initMain.eulerAngles;
                s.bones.Add(b);
            }
            if (s.bones.Count == 0) return null;
            s.Report = $"{s.bones.Count} helper bones of {ctl.Master.Definitions.Length} rules, {fromMeta} with the prefab's rest data " +
                       $"(from the bones' rest: rotations within {worstRot:F3}°, positions {worstPos * 1000:F2} mm, main right {worstRight:F3}°)";
            return s;
        }

        /// <summary>Drive the helpers from the posed bones (after the pose, before the cloth).</summary>
        public void Update()
        {
            foreach (var b in bones)
            {
                if (b.category == SubBoneCategory.Move)
                {
                    var p = b.initPos + AxisOf(b.outputAxis) * (b.magnification / 180f * MoveAngle(b));
                    foreach (var o in b.outputs) o.localPosition = p;
                    continue;
                }
                var dev = b.input.localRotation * b.initInv; // the rotation away from rest, in the parent's frame
                Quaternion r;
                if (b.category == SubBoneCategory.Twist)
                {
                    // (TwistSubBone reads neither the input axis nor the angle limits: RHandRollHalf2's are unused)
                    var tw = SwingTwist(dev, b.twistAxis).twist;
                    var v = new Vector3(tw.x, tw.y, tw.z);
                    float sn = v.magnitude;
                    if (sn < 1e-9f) r = Quaternion.identity;
                    else
                    {
                        float angle = 2 * Mathf.Atan2(sn, tw.w) * Mathf.Rad2Deg;
                        r = Quaternion.SlerpUnclamped(Quaternion.identity, Quaternion.AngleAxis(angle, b.initInv * (v / sn)), b.magnification);
                    }
                }
                else if (b.category == SubBoneCategory.Swing)
                    r = SwingTwist(Quaternion.Slerp(Quaternion.identity, dev, b.magnification), b.mainRight).swing * b.initSub;
                else continue; // (the master has only swing, twist and move)
                foreach (var o in b.outputs) o.localRotation = r;
            }
        }

        /// <summary>Put the helpers back as the prefab has them, as if nothing drove them (for pictures without them).</summary>
        public void Rest()
        {
            foreach (var b in bones)
                for (int i = 0; i < b.outputs.Length; i++) b.outputs[i].SetLocalPositionAndRotation(b.restPos[i], b.restRot[i]);
        }

        /// <summary>Each helper as it stands now with its input: for comparing with the browser's.</summary>
        public IEnumerable<(string output, string input, SubBoneCategory category, Quaternion rotation, Vector3 position, Quaternion inputRotation)> Dump() =>
            bones.SelectMany(b => b.outputs.Select(o => (o.name, b.input.name, b.category, o.localRotation, o.localPosition, b.input.localRotation)));

        /// <summary>MoveSubBone: the input's turn from rest about its input axis, limited (LimitDiff).</summary>
        static float MoveAngle(Bone b)
        {
            int k = b.inputAxis == Axis.Forward ? 2 : b.inputAxis == Axis.Up ? 1 : 0;
            float diff = b.input.localEulerAngles[k] - b.initEuler[k];
            diff -= Mathf.Floor(diff / 360f) * 360f;
            if (diff > 180f) diff -= 360f;
            diff = Mathf.Clamp(diff, b.min, b.max);
            if (b.max < 0) diff -= b.max;
            if (b.min > 0) diff -= b.min;
            return diff;
        }

        static Vector3 AxisOf(Axis a) => a == Axis.Forward ? Vector3.forward : a == Axis.Up ? Vector3.up : a == Axis.Right ? Vector3.right : Vector3.zero;

        /// <summary>QuaternionUtil.DecompositeSwingAndTwist: q = swing · twist, the twist about direction d.</summary>
        public static (Quaternion swing, Quaternion twist) SwingTwist(Quaternion q, Vector3 d)
        {
            float p = q.x * d.x + q.y * d.y + q.z * d.z;
            var tw = new Quaternion(d.x * p, d.y * p, d.z * p, q.w);
            float n = Mathf.Sqrt(tw.x * tw.x + tw.y * tw.y + tw.z * tw.z + tw.w * tw.w);
            tw = n > 1e-12f ? new Quaternion(tw.x / n, tw.y / n, tw.z / n, tw.w / n) : Quaternion.identity;
            return (q * Quaternion.Inverse(tw), tw);
        }
    }
}
