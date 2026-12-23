using System.Linq;
using Inspix;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// The game's Inspix.FaceBonesCopier, as the browser's src/engine/faceBonesCopier.ts ports it. The face rig
    /// (`3d_face_<id>`) is a sibling of the body, not its child; every frame after the pose the game copies the body onto
    /// it (LateUpdate, RVA 0x4F4B130): the face's spine03 takes the body UpperChest's world position and rotation, and its
    /// neck, head and eyes take the local rotations of the body's Neck, Head and eyes. Start (0x4F4AFF0) finds those
    /// body bones through the Animator's GetBoneTransform (UpperChest, Neck, Head, LeftEye, RightEye); the face bones are
    /// the prefab's own serialized fields, read through the Core stub (Assets/Campus/GameScripts).
    /// </summary>
    public class FaceBones
    {
        Transform spine03, upperChest;
        (Transform face, Transform body)[] locals;

        /// <summary>The copier for a costume, or null without a FaceBonesCopier (its stub didn't bind).</summary>
        public static FaceBones Create(GameObject root, Animator body)
        {
            var c = root.GetComponentsInChildren<FaceBonesCopier>(true).FirstOrDefault();
            if (c == null)
            {
                Debug.LogWarning($"[campus] {root.name}: no FaceBonesCopier (the Core stubs didn't bind)");
                return null;
            }
            var f = new FaceBones
            {
                spine03 = c.Spine03,
                upperChest = body.GetBoneTransform(HumanBodyBones.UpperChest),
                locals = new[]
                {
                    (c.Neck, body.GetBoneTransform(HumanBodyBones.Neck)),
                    (c.Head, body.GetBoneTransform(HumanBodyBones.Head)),
                    (c.LeftEye, body.GetBoneTransform(HumanBodyBones.LeftEye)),
                    (c.RightEye, body.GetBoneTransform(HumanBodyBones.RightEye)),
                }.Where(p => p.Item1 != null && p.Item2 != null).ToArray(),
            };
            Debug.Log($"[campus] {root.name}: face bones {(f.spine03 ? f.spine03.name : "-")} on {(f.upperChest ? f.upperChest.name : "-")}, " +
                      string.Join(", ", f.locals.Select(p => $"{p.face.name} on {p.body.name}")));
            return f;
        }

        public void Copy()
        {
            if (spine03 != null && upperChest != null) spine03.SetPositionAndRotation(upperChest.position, upperChest.rotation);
            foreach (var (face, body) in locals) face.localRotation = body.localRotation;
        }
    }
}
