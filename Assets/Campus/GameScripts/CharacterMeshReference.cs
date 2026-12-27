using System;
using UnityEngine;

namespace Inspix
{
    // A costume's renderers by mesh category (Core.dll, 5.1.0 dump.cs TypeDefIndex 12359-12361), fields only (M17b): the
    // song timelines' AvatarRendererTracks address a member's Face, Hair, Cloth, Skin or Eye renderers through it
    // (AvatarModelsMaterialSlotResolver.GetBoundMaterialSlots). It used to load as a missing script on the costume prefabs;
    // it still does nothing (no Unity messages), TimelineLighting reads it during a show.

    /// <summary>CharacterMeshCategory: Face 0, Hair 1, Cloth 2, Skin 3, Eye 4.</summary>
    public enum CharacterMeshCategory { Face = 0, Hair = 1, Cloth = 2, Skin = 3, Eye = 4 }

    /// <summary>The renderers of one category (CategorizedMeshRenderer, 12359).</summary>
    [Serializable]
    public class CategorizedMeshRenderer
    {
        [SerializeField] int category;
        [SerializeField] SkinnedMeshRenderer[] meshRenderers;
        public CharacterMeshCategory Category => (CharacterMeshCategory)category;
        public SkinnedMeshRenderer[] MeshRenderers => meshRenderers ?? Array.Empty<SkinnedMeshRenderer>();
    }

    /// <summary>The costume's categorized renderers (CharacterMeshReference, 12361).</summary>
    public class CharacterMeshReference : MonoBehaviour
    {
        [SerializeField] GameObject meshRoot;
        [SerializeField] CategorizedMeshRenderer[] categorizedMeshRenderers;
        public CategorizedMeshRenderer[] CategorizedMeshRenderers => categorizedMeshRenderers ?? Array.Empty<CategorizedMeshRenderer>();
    }
}
