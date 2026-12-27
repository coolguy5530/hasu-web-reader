using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;
using UnityEngine.Rendering;

namespace HasuCampus
{
    /// <summary>
    /// Builds the Mac app (README "Building the Mac app"): Assets/Campus/Campus.unity as a Universal (Apple silicon and
    /// Intel) macOS player in out/build/HasuCampus.app, with no game data in it yet: tools/package_mac.py copies that into
    /// its StreamingAssets (HasuPaths: a player reads only its own copy). tools/build_mac.mjs runs both:
    ///   node tools/run_unity.mjs -quit -executeMethod HasuCampus.BuildMac.Build -logFile "$PWD/out/build.log" [-buildPath …]
    /// </summary>
    public static class BuildMac
    {
        const string Scene = "Assets/Campus/Campus.unity";
        const string DefaultPath = "out/build/HasuCampus.app";

        /// <summary>
        /// The shaders the scripts find by name at run time (Shader.Find): a player has only shaders something in the build
        /// uses, so these are always included (the game's own come in its bundles).
        /// </summary>
        static readonly string[] FoundByName =
        {
            "Universal Render Pipeline/Unlit",
            "Universal Render Pipeline/Particles/Unlit",
            "Universal Render Pipeline/Particles/Simple Lit",
            "HasuCampus/AudienceBody",
            "HasuCampus/AudiencePenlight",
            "TextMeshPro/Mobile/Distance Field",
        };

        /// <summary>
        /// Unity's built-in shaders the game's materials use (Resources/unity_builtin_extra, by local id): the editor always
        /// has them, a player only those its build includes, so the rest draw magenta. 227 materials in the manifest's
        /// bundles use 10752 and none another (scanned 2026-12-26: the dorm corridor's door frames and lamps among them).
        /// </summary>
        static readonly long[] BuiltinExtra = { 10752 };

        [MenuItem("Campus/Build the Mac app")]
        public static void Build()
        {
            var args = System.Environment.GetCommandLineArgs();
            int at = System.Array.IndexOf(args, "-buildPath");
            string path = at >= 0 && at + 1 < args.Length ? args[at + 1] : DefaultPath;

            IncludeShaders();
            UnityEditor.OSXStandalone.UserBuildSettings.architecture = UnityEditor.Build.OSArchitecture.x64ARM64;
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { Scene },
                locationPathName = path,
                target = BuildTarget.StandaloneOSX,
                options = BuildOptions.None,
            });
            var s = report.summary;
            Debug.Log($"[campus] Mac build {s.result}: {path}, {s.totalSize / 1e6:F0} MB, {s.totalErrors} errors, {s.totalTime.TotalSeconds:F0} s");
            if (Application.isBatchMode) EditorApplication.Exit(s.result == BuildResult.Succeeded ? 0 : 1);
        }

        /// <summary>Adds FoundByName to Graphics settings' Always Included Shaders, if not there yet.</summary>
        static void IncludeShaders()
        {
            var settings = new SerializedObject(GraphicsSettings.GetGraphicsSettings());
            var list = settings.FindProperty("m_AlwaysIncludedShaders");
            var have = Enumerable.Range(0, list.arraySize).Select(i => list.GetArrayElementAtIndex(i).objectReferenceValue).ToList();
            var builtin = AssetDatabase.LoadAllAssetsAtPath("Resources/unity_builtin_extra").OfType<Shader>()
                .Where(s => AssetDatabase.TryGetGUIDAndLocalFileIdentifier(s, out _, out long id) && BuiltinExtra.Contains(id)).ToList();
            if (builtin.Count != BuiltinExtra.Length) throw new BuildFailedException($"found {builtin.Count} of the built-in shaders {string.Join(", ", BuiltinExtra)}");
            foreach (var shader in FoundByName.Select(n => Shader.Find(n) ?? throw new BuildFailedException("no shader " + n)).Concat(builtin))
            {
                if (have.Contains(shader)) continue;
                list.InsertArrayElementAtIndex(list.arraySize);
                list.GetArrayElementAtIndex(list.arraySize - 1).objectReferenceValue = shader;
                have.Add(shader);
                Debug.Log("[campus] always including " + shader.name);
            }
            settings.ApplyModifiedProperties();
            AssetDatabase.SaveAssets();
        }
    }
}
