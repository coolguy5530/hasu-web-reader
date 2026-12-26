// UnityChan SpringBone 1.1, github.com/unity3d-jp/UnityChanSpringBone at 9415071549aee47c094657d9ef5af239b96c201f
// (release/1.1). MIT License, Copyright (c) 2018 Unity Technologies ApS: see ../../LICENSE.md (THIRD_PARTY_NOTICES.md).
using UnityEngine;

namespace Unity.Animations.SpringBones
{
    public class ForceVolume : ForceProvider 
    {
        public float strength = 0.01f;

        public override Vector3 GetForceOnBone(SpringBone springBone)
        {
            return strength * transform.forward;
        }

        // private

        private void OnDrawGizmos()
        {
            const float DrawScale = 10f;
            var origin = transform.position;
            var destination = origin + strength * DrawScale * transform.forward;
            GizmoUtil.DrawArrow(origin, destination, Color.gray, 0.1f);
        }
    }
}