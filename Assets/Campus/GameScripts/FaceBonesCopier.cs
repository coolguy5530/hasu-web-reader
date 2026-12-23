using UnityEngine;

namespace Inspix
{
    /// <summary>
    /// The game's Inspix.FaceBonesCopier (Core.dll, 5.1.0 dump.cs TypeDefIndex 12281), its serialized fields only, so
    /// the face rig's copy of it in a costume prefab binds here instead of loading as a missing script. The assembly is
    /// named Core, as the game's MonoScripts name it (the way MagicaCloth's MagicaClothV2 binds). What it does each frame
    /// is HasuCampus.FaceBones.
    /// </summary>
    public class FaceBonesCopier : MonoBehaviour
    {
        [SerializeField] Transform spine03;
        [SerializeField] Transform neck;
        [SerializeField] Transform head;
        [SerializeField] Transform leftEye;
        [SerializeField] Transform rightEye;
        [SerializeField, HideInInspector] Transform originalSpine03;
        [SerializeField, HideInInspector] Transform originalNeck;
        [SerializeField, HideInInspector] Transform originalHead;
        [SerializeField, HideInInspector] Transform originalLeftEye;
        [SerializeField, HideInInspector] Transform originalRightEye;
        [SerializeField] bool initialized;

        public Transform Spine03 => spine03;
        public Transform Neck => neck;
        public Transform Head => head;
        public Transform LeftEye => leftEye;
        public Transform RightEye => rightEye;
    }
}
