using UnityEngine;

namespace Inspix
{
    /// <summary>The game's Inspix.BonePairDefinitionMaster (Core.dll, TypeDefIndex 12474): the helper bone rules.</summary>
    public class BonePairDefinitionMaster : ScriptableObject
    {
        [SerializeField] BonePairDefinition[] definitions;

        public BonePairDefinition[] Definitions => definitions;
    }
}
