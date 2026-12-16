using UnityEditor;
using UnityEngine;

// Which built-in shader is unity_builtin_extra:<fileID>? Prints the local file id and GUID of candidate built-in shaders
// (unity_builtin_extra is GUID 0000000000000000f000000000000000; 2026-12-16: 10752 = Unlit/Texture). Copy into a project's
// Assets/Editor (e.g. .inspect-tmp/unity-bundles/BundleProbe) and run: -batchmode -executeMethod BuiltinShaderIds.Run -quit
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
