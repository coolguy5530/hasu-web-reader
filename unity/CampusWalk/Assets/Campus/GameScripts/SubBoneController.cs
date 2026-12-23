using UnityEngine;

namespace Inspix
{
    /// <summary>
    /// The game's Inspix.SubBoneController (Core.dll, TypeDefIndex 12481), its serialized fields only: the costume's
    /// helper bone rules (the one BonePairDefinitionMaster every costume shares) and their rest pose (SubBoneMetaData).
    /// What it does each frame is HasuCampus.SubBones.
    /// </summary>
    [DisallowMultipleComponent]
    public class SubBoneController : MonoBehaviour
    {
        [SerializeField] BonePairDefinitionMaster master;
        [SerializeField] SubBoneMetaData[] data;

        public BonePairDefinitionMaster Master => master;
        public SubBoneMetaData[] Data => data;
    }
}
