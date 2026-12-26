// UnityChan SpringBone 1.1, github.com/unity3d-jp/UnityChanSpringBone at 9415071549aee47c094657d9ef5af239b96c201f
// (release/1.1). MIT License, Copyright (c) 2018 Unity Technologies ApS: see ../../LICENSE.md (THIRD_PARTY_NOTICES.md).
using UnityEngine;

namespace Unity.Animations.SpringBones
{
    // スプリングボーン用の力を与えるベースクラス
    public class ForceProvider : MonoBehaviour
    {
        public virtual Vector3 GetForceOnBone(SpringBone springBone)
        {
            return Vector3.zero;
        }
    }
}