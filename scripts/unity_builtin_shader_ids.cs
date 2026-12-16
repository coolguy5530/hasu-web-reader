using UnityEditor;
using UnityEngine;

// Which built-in shader is unity_builtin_extra:<fileID>? Prints the local file id of candidate built-in shaders, and each
// one's pass culling state (from its ShaderData). Run: -batchmode -executeMethod BuiltinShaderIds.Run -quit
public static class BuiltinShaderIds
{
    public static void Run()
    {
        string[] names = { "Unlit/Texture", "Unlit/Transparent", "Unlit/Transparent Cutout", "Unlit/Color", "Sprites/Default",
            "Standard", "UI/Default", "Legacy Shaders/Diffuse", "Mobile/Diffuse", "Mobile/Unlit (Supports Lightmap)", "Skybox/Procedural",
            "Particles/Standard Unlit", "Legacy Shaders/Particles/Alpha Blended", "Hidden/InternalErrorShader" };
        foreach (var n in names)
        {
            var s = Shader.Find(n);
            if (s == null) { Debug.Log($"[ids] {n}: not found"); continue; }
            AssetDatabase.TryGetGUIDAndLocalFileIdentifier(s, out string guid, out long id);
            Debug.Log($"[ids] {n}: fileID {id} guid {guid}");
        }
    }
}
