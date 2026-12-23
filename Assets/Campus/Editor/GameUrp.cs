using System.Reflection;
using UnityEditor;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// Sets this project's URP asset, renderer and global settings (Assets/ProbeURP.asset, Assets/ProbeRenderer.asset,
    /// Assets/UniversalRenderPipelineGlobalSettings.asset) to the pipeline the game draws stage 38 with, and has Unity
    /// write them, derived fields included. Stage 38 is only shown in a Fes×LIVE
    /// (105期 Fes×LIVE 〜The Buds after Snowmelt〜), where InLiveSettingChanger.SwitchToLiveSceneSetting(SchoolLive.Fes)
    /// swaps in resources.assets' InspixLiveURPAsset (README, "Renderer settings"). Its values here are decoded from the
    /// 5.1.0 APK's data.unity3d (no type trees: dump.cs field order). Menu Campus ▸ Match the game's URP, or in batch mode:
    ///   node tools/run_unity.mjs -quit -executeMethod HasuCampus.GameUrp.Apply -logFile "$PWD/out/urp.log"
    /// </summary>
    public static class GameUrp
    {
        const string Asset = "Assets/ProbeURP.asset", Renderer = "Assets/ProbeRenderer.asset",
            GlobalSettings = "Assets/UniversalRenderPipelineGlobalSettings.asset";

        [MenuItem("Campus/Match the game's URP")]
        public static void Apply()
        {
            var urp = new SerializedObject(AssetDatabase.LoadAssetAtPath<ScriptableObject>(Asset));
            // InspixLiveURPAsset (resources.assets path id 100552), every serialized setting but its renderer list and textures
            Set(urp, "m_DefaultRendererIndex", 0);
            Set(urp, "m_RequireDepthTexture", true);
            Set(urp, "m_RequireOpaqueTexture", true);
            Set(urp, "m_OpaqueDownsampling", 1); // 2x bilinear
            Set(urp, "m_SupportsTerrainHoles", false);
            Set(urp, "m_SupportsHDR", true);
            Set(urp, "m_HDRColorBufferPrecision", 0); // 32 bits
            Set(urp, "m_MSAA", 2);
            Set(urp, "m_RenderScale", 1f);
            Set(urp, "m_UpscalingFilter", 0);
            Set(urp, "m_FsrOverrideSharpness", false);
            Set(urp, "m_FsrSharpness", 0.92f);
            Set(urp, "m_EnableLODCrossFade", true);
            Set(urp, "m_LODCrossFadeDitheringType", 1); // blue noise
            // The game's is Auto (0), which URP resolves to PerVertex where SHADER_API_MOBILE is defined (the game's iOS
            // and Android builds: PlatformAutoDetect.ShAutoDetect) and to PerPixel on a Mac, so PerVertex is set outright.
            Set(urp, "m_ShEvalMode", 1);
            Set(urp, "m_MainLightRenderingMode", 1); // per pixel
            Set(urp, "m_MainLightShadowsSupported", true);
            Set(urp, "m_MainLightShadowmapResolution", 2048);
            Set(urp, "m_AdditionalLightsRenderingMode", 2); // per vertex
            Set(urp, "m_AdditionalLightsPerObjectLimit", 2);
            Set(urp, "m_AdditionalLightShadowsSupported", false);
            Set(urp, "m_AdditionalLightsShadowmapResolution", 512);
            Set(urp, "m_AdditionalLightsShadowResolutionTierLow", 128);
            Set(urp, "m_AdditionalLightsShadowResolutionTierMedium", 256);
            Set(urp, "m_AdditionalLightsShadowResolutionTierHigh", 512);
            Set(urp, "m_ReflectionProbeBlending", false);
            Set(urp, "m_ReflectionProbeBoxProjection", false);
            Set(urp, "m_ShadowDistance", 20f);
            Set(urp, "m_ShadowCascadeCount", 3);
            Set(urp, "m_Cascade2Split", 0.33333334f);
            urp.FindProperty("m_Cascade3Split").vector2Value = new Vector2(0.1f, 0.3f);
            urp.FindProperty("m_Cascade4Split").vector3Value = new Vector3(0.067f, 0.2f, 0.467f);
            Set(urp, "m_CascadeBorder", 0.071428575f);
            Set(urp, "m_ShadowDepthBias", 1f);
            Set(urp, "m_ShadowNormalBias", 1f);
            Set(urp, "m_SoftShadowsSupported", false);
            Set(urp, "m_ConservativeEnclosingSphere", false);
            Set(urp, "m_NumIterationsEnclosingSphere", 64);
            Set(urp, "m_SoftShadowQuality", 2); // medium
            Set(urp, "m_AdditionalLightsCookieResolution", 2048);
            Set(urp, "m_AdditionalLightsCookieFormat", 3); // color high
            Set(urp, "m_UseSRPBatcher", true);
            Set(urp, "m_SupportsDynamicBatching", true);
            Set(urp, "m_MixedLightingSupported", false);
            Set(urp, "m_SupportsLightCookies", true);
            Set(urp, "m_SupportsLightLayers", false);
            Set(urp, "m_StoreActionsOptimization", 0);
            Set(urp, "m_UseAdaptivePerformance", true);
            Set(urp, "m_ColorGradingMode", 0); // LDR
            Set(urp, "m_ColorGradingLutSize", 32);
            Set(urp, "m_UseFastSRGBLinearConversion", false);
            Set(urp, "m_SupportDataDrivenLensFlare", true);
            Set(urp, "m_VolumeFrameworkUpdateMode", 0);
            Set(urp, "m_ShaderVariantLogLevel", 0);
            Set(urp, "m_ShadowCascades", 0); // obsolete, as the game's asset stores it
            urp.ApplyModifiedPropertiesWithoutUndo();

            // FesLiveURPData (path id 100551), the renderer the asset's cameras use (CameraManager.SetRenderPipelineDefault
            // sets their renderer index to -1, the default, 0). Its nine renderer features are the game's own scripts and its
            // layer masks rely on them, so neither is copied (README, "Renderer settings").
            var renderer = new SerializedObject(AssetDatabase.LoadAssetAtPath<ScriptableObject>(Renderer));
            Set(renderer, "m_DefaultStencilState.passOperation", 0); // keep, as in all four of the game's renderers
            Set(renderer, "m_ShadowTransparentReceive", false);
            Set(renderer, "m_RenderingMode", 0); // forward
            Set(renderer, "m_DepthPrimingMode", 0);
            Set(renderer, "m_CopyDepthMode", 0); // after opaques
            Set(renderer, "m_AccurateGbufferNormals", false);
            Set(renderer, "m_IntermediateTextureMode", 1); // always
            Set(renderer, "m_UseNativeRenderPass", false);
            renderer.ApplyModifiedPropertiesWithoutUndo();

            // UniversalRenderPipelineGlobalSettings (globalgamemanagers.assets path id 8464): the game's 8 rendering layers. The
            // rest of it (the stripping switches) is the game's already.
            var global = new SerializedObject(AssetDatabase.LoadAssetAtPath<ScriptableObject>(GlobalSettings));
            var layers = new[] { "Light Layer default", "Light Layer 1", "Light Layer 2", "Light Layer 3", "Light Layer 4",
                "Light Layer 5", "Light Layer 6", "Light Layer 7" };
            var names = Prop(global, "m_RenderingLayerNames");
            names.arraySize = layers.Length;
            for (int i = 0; i < layers.Length; i++)
            {
                names.GetArrayElementAtIndex(i).stringValue = layers[i];
                Prop(global, "lightLayerName" + i).stringValue = layers[i];
            }
            Set(global, "m_ValidRenderingLayers", 255);
            global.ApplyModifiedPropertiesWithoutUndo();

            // The m_Prefilter* fields follow from the settings above, and URP writes them only when it gathers shader
            // features for a build (ShaderBuildPreprocessor.GatherShaderFeatures, internal), so that's called here.
            var gather = System.Type.GetType("UnityEditor.Rendering.Universal.ShaderBuildPreprocessor, Unity.RenderPipelines.Universal.Editor")
                ?.GetMethod("GatherShaderFeatures", BindingFlags.Static | BindingFlags.NonPublic);
            if (gather == null) Debug.LogError("[campus] URP's ShaderBuildPreprocessor.GatherShaderFeatures not found: prefiltering not updated");
            else gather.Invoke(null, new object[] { false });

            EditorUtility.SetDirty(urp.targetObject);
            EditorUtility.SetDirty(renderer.targetObject);
            EditorUtility.SetDirty(global.targetObject);
            AssetDatabase.SaveAssets();
            Debug.Log($"[campus] {Asset} and {Renderer} set to the game's InspixLiveURPAsset and FesLiveURPData");
        }

        static void Set(SerializedObject o, string name, int v) => Prop(o, name).intValue = v;
        static void Set(SerializedObject o, string name, bool v) => Prop(o, name).boolValue = v;
        static void Set(SerializedObject o, string name, float v) => Prop(o, name).floatValue = v;

        static SerializedProperty Prop(SerializedObject o, string name) =>
            o.FindProperty(name) ?? throw new System.ArgumentException($"{o.targetObject.name} has no {name}");
    }
}
