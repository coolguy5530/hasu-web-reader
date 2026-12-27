using System;
using System.Collections;
using System.Linq;
using Unity.Animations.SpringBones;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// A seat for a seated member's skirt (#88; the user's OK of the rule, 2026-12-26). The game's skirts collide with
    /// the body only, UTJ's and MagicaCloth's alike, and nothing stands for the chair, bench or bed, so a seated skirt's
    /// back went down through it (the tea club's 7 to 19 cm through the club room's folding chairs, Sachi's to 0.2 m).
    ///
    /// Where the seat is comes from her pose: her body's lowest point under her bottom (Sachi 0.384 m on a 0.39 m
    /// cushion; the tea club 8 to 9 cm under their hips), so no chair needs picking. The seat is a sphere whose top is
    /// there, big enough (<see cref="Radius"/>) that anything sunk under the seat is nearest its top and goes up, not out
    /// its side, while its surface falls away beyond her so a skirt can still drape over a seat's edges. A sphere has no
    /// edge for a tip to flip across, as a panel's had (#79's first version shook 20 mm a frame), and it's both systems'
    /// own collider: UTJ's <see cref="SpringSphereCollider"/> for a story costume's skirt springs, MagicaCloth's
    /// MagicaSphereCollider for a uniform's skirt cloth (by reflection: MagicaCloth 2 is the user's own, git-ignored).
    /// The skirt's own angle limits stay the game's, so a skirt stops going through but won't always lie flat.
    ///
    /// MagicaCloth's side is off (<see cref="ForMagicaCloth"/>): on the tea club's folding chairs the sphere caught the
    /// skirts' sides hanging beside the narrow seat and flared them out, left Kozue's as it was and shook Rurino's.
    /// It wants a seat shaped to the chair (#88, the user's choice 2026-12-26: UTJ first).
    /// </summary>
    public static class SeatedCloth
    {
        /// <summary>The seat sphere's radius (m): flat enough under her, falling 0.11 m by 0.35 m out.</summary>
        public const float Radius = 0.6f;

        /// <summary>Whether a uniform's MagicaCloth skirt gets the seat too (off: not right yet, #88).</summary>
        public static bool ForMagicaCloth = false;

        static readonly Lazy<Type> magicaSphere = new Lazy<Type>(() => AppDomain.CurrentDomain.GetAssemblies()
            .Select(a => a.GetType("MagicaCloth2.MagicaSphereCollider")).FirstOrDefault(t => t != null));

        /// <summary>How far under her hips her bottom is looked for (m): seated, it's 8 to 9 cm; past this, calves or shoes.</summary>
        public const float BodyDepth = 0.25f;

        /// <summary>The meshes her seat is measured on: her body, not her skirt or hair (which hang), nor anything above her hips.</summary>
        public static bool Body(SkinnedMeshRenderer skin, float hipsY) =>
            !skin.name.Contains("Skirt") && !skin.name.Contains("Hair") && skin.bounds.min.y < hipsY;

        /// <summary>
        /// The frame her seat is measured in: her hips, facing her knees. False when her thigh isn't seated (her knee less
        /// than 10 cm out from her hips: standing, kneeling, or her seated pose not on yet).
        /// </summary>
        public static bool Frame(CampusMember member, out Vector3 hips, out Vector3 forward, out Vector3 right)
        {
            var rig = member.Animator;
            hips = rig.GetBoneTransform(HumanBodyBones.Hips).position;
            var thigh = Vector3.ProjectOnPlane(rig.GetBoneTransform(HumanBodyBones.LeftLowerLeg).position - hips, Vector3.up);
            forward = thigh.normalized;
            right = Vector3.Cross(Vector3.up, forward);
            return thigh.magnitude > 0.1f;
        }

        /// <summary>
        /// The lowest point (world) under her bottom of the meshes chosen, from her posed meshes: the seat's back half
        /// (behind her hips, toward her knees no further than 5 cm), within 15 cm either side, down to <paramref name="depth"/>
        /// under her hips. Null when she isn't seated or nothing's there. Also the tests' measure of her skirt.
        /// </summary>
        public static Vector3? LowestUnderHer(CampusMember member, Func<SkinnedMeshRenderer, float, bool> which, float depth = BodyDepth)
        {
            if (!Frame(member, out var hips, out var forward, out var right)) return null;
            Vector3? lowest = null;
            var baked = new Mesh();
            foreach (var skin in member.GetComponentsInChildren<SkinnedMeshRenderer>())
            {
                if (!skin.enabled || skin.sharedMesh == null || !which(skin, hips.y)) continue;
                skin.BakeMesh(baked, false); // (unscaled: its transform's matrix scales it, once)
                var toWorld = skin.transform.localToWorldMatrix;
                foreach (var v in baked.vertices)
                {
                    var p = toWorld.MultiplyPoint3x4(v);
                    var d = p - hips;
                    if (d.y >= 0 || d.y < -depth || (lowest is Vector3 l && p.y >= l.y)) continue;
                    float ahead = Vector3.Dot(d, forward), aside = Vector3.Dot(d, right);
                    if (ahead > -0.2f && ahead < 0.05f && Mathf.Abs(aside) < 0.15f) lowest = p;
                }
            }
            UnityEngine.Object.Destroy(baked);
            return lowest;
        }

        static SpringBone[] SkirtSprings(CampusMember member) =>
            member.GetComponentsInChildren<SpringBone>(true).Where(b => b.name.Contains("Skirt")).ToArray();

        static Behaviour[] SkirtCloths(CampusMember member) =>
            ForMagicaCloth && magicaSphere.Value != null
                ? member.GetComponentsInChildren<Behaviour>(true).Where(b => b != null && b.GetType().Name == "MagicaCloth" && b.name.Contains("Skirt")).ToArray()
                : new Behaviour[0];

        /// <summary>Whether she has a skirt a seat would act on (before anything is measured).</summary>
        public static bool HasSkirt(CampusMember member) => SkirtSprings(member).Length > 0 || SkirtCloths(member).Length > 0;

        static IList CollidersOf(Behaviour cloth)
        {
            var data = cloth.GetType().GetProperty("SerializeData")?.GetValue(cloth);
            var constraint = data?.GetType().GetField("colliderCollisionConstraint")?.GetValue(data);
            return constraint?.GetType().GetField("colliderList")?.GetValue(constraint) as IList;
        }

        /// <summary>Where under her the seat's top is, ahead of her hips (m): the middle of the window her bottom is measured in.</summary>
        const float Under = -0.075f;

        /// <summary>
        /// Put the seat under her, its top at <paramref name="bottom"/>'s height (her lowest point under her) under the
        /// middle of where that was looked for, and give it to her skirt (its springs, or its cloth). Not under the lowest
        /// point itself: her bottom is nearly flat, so that one lands anywhere in the window (Sachi's 4 cm ahead of her
        /// hips and 7 cm aside, which lowered the seat under her skirt's back by 2 cm). Returns the seat's object, or null
        /// when she has no skirt to seat.
        /// </summary>
        public static GameObject Seat(CampusMember member, Vector3 bottom)
        {
            if (!Frame(member, out var hips, out var forward, out _)) return null;
            var top = hips + forward * Under;
            top.y = bottom.y;
            var seat = new GameObject("Seat for her skirt");
            seat.transform.SetParent(member.transform, false); // (she doesn't move while seated; Unseat takes it away)
            seat.transform.position = top + Vector3.down * Radius;
            int springs = 0, cloths = 0;

            var bones = SkirtSprings(member);
            if (bones.Length > 0)
            {
                var sphere = seat.AddComponent<SpringSphereCollider>();
                sphere.radius = Radius;
                foreach (var bone in bones) bone.sphereColliders = bone.sphereColliders.Append(sphere).ToArray();
                springs = bones.Length;
            }

            var skirts = SkirtCloths(member);
            if (skirts.Length > 0)
            {
                var collider = seat.AddComponent(magicaSphere.Value);
                magicaSphere.Value.GetMethod("SetSize", new[] { typeof(float) })?.Invoke(collider, new object[] { Radius });
                foreach (var cloth in skirts)
                {
                    if (!(CollidersOf(cloth) is IList list)) continue;
                    list.Add(collider);
                    cloth.GetType().GetMethod("SetParameterChange")?.Invoke(cloth, null);
                    cloths++;
                }
            }

            if (springs == 0 && cloths == 0)
            {
                UnityEngine.Object.Destroy(seat);
                return null;
            }
            Debug.Log($"[campus] {member.name}: a seat under her at {bottom.y:F3} m for her skirt's {(springs > 0 ? $"{springs} springs" : $"{cloths} cloth{(cloths > 1 ? "s" : "")}")}");
            return seat;
        }

        /// <summary>Take her seat away (she stands): out of her skirt's springs and cloth, and gone.</summary>
        public static void Unseat(CampusMember member, GameObject seat)
        {
            if (seat == null) return;
            if (seat.GetComponent<SpringSphereCollider>() is SpringSphereCollider sphere)
                foreach (var bone in SkirtSprings(member)) bone.sphereColliders = bone.sphereColliders.Where(c => c != sphere).ToArray();
            if (magicaSphere.Value != null && seat.GetComponent(magicaSphere.Value) is Component collider)
                foreach (var cloth in member.GetComponentsInChildren<Behaviour>(true).Where(b => b != null && b.GetType().Name == "MagicaCloth"))
                    if (CollidersOf(cloth) is IList list && list.Contains(collider))
                    {
                        list.Remove(collider);
                        cloth.GetType().GetMethod("SetParameterChange")?.Invoke(cloth, null);
                    }
            UnityEngine.Object.Destroy(seat);
        }
    }
}
