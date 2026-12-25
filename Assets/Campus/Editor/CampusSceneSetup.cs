using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// Makes Assets/Campus/Campus.unity: an empty scene with the campus's bootstrap and a camera, the scene to press
    /// Play in (and the build's first scene). Menu Campus ▸ Make the scene, or in batch mode:
    ///   Unity -batchmode -quit -projectPath unity/CampusWalk -executeMethod HasuCampus.CampusSceneSetup.Make
    /// </summary>
    public static class CampusSceneSetup
    {
        const string Path = "Assets/Campus/Campus.unity";
        const string TmpSettingsPath = "Assets/TextMesh Pro/Resources/TMP Settings.asset";
        const string TmpEssentialsPackage = "Packages/com.unity.textmeshpro/Package Resources/TMP Essential Resources.unitypackage";

        [MenuItem("Campus/Make the scene")]
        public static void Make()
        {
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = Color.black;
            cam.gameObject.AddComponent<FollowCamera>();
            new GameObject("Campus").AddComponent<CampusBootstrap>();
            EditorSceneManager.SaveScene(scene, Path);
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(Path, true) };
            Debug.Log("[campus] wrote " + Path);
        }

        /// <summary>
        /// Brings back TextMeshPro's Essential Resources (TMP Settings with its line-breaking tables, the SDF shaders) into
        /// Assets/TextMesh Pro/ from the package, if they're not there (they're committed: README.md). Unity imports a
        /// package after this returns, so in batch mode it quits itself once that's done (run it without -quit):
        ///   node tools/run_unity.mjs -executeMethod HasuCampus.CampusSceneSetup.ImportTmpEssentials -logFile "$PWD/out/tmp.log"
        /// </summary>
        [MenuItem("Campus/Import TMP Essentials")]
        public static void ImportTmpEssentials()
        {
            void Quit(int code) { if (Application.isBatchMode) EditorApplication.Exit(code); }
            if (System.IO.File.Exists(TmpSettingsPath))
            {
                Debug.Log("[campus] TMP Essential Resources already present at " + TmpSettingsPath);
                Quit(0);
                return;
            }
            var full = System.IO.Path.GetFullPath(TmpEssentialsPackage);
            if (!System.IO.File.Exists(full))
            {
                Debug.LogError("[campus] TMP Essential Resources package not found at " + full);
                Quit(1);
                return;
            }
            // (each handler goes once either fires, so a later package's import doesn't run them; in batch mode a wait
            // that never ends, neither firing, gives up after two minutes rather than hold the heavy lock)
            AssetDatabase.ImportPackageCallback completed = null;
            AssetDatabase.ImportPackageFailedCallback failed = null;
            EditorApplication.CallbackFunction timeout = null;
            double deadline = EditorApplication.timeSinceStartup + 120;
            void Done(int code)
            {
                AssetDatabase.importPackageCompleted -= completed;
                AssetDatabase.importPackageFailed -= failed;
                EditorApplication.update -= timeout;
                Quit(code);
            }
            completed = name =>
            {
                Debug.Log($"[campus] imported TMP Essential Resources ({name}): {System.IO.File.Exists(TmpSettingsPath)}");
                Done(System.IO.File.Exists(TmpSettingsPath) ? 0 : 1);
            };
            failed = (name, error) =>
            {
                Debug.LogError($"[campus] couldn't import TMP Essential Resources ({name}): {error}");
                Done(1);
            };
            timeout = () =>
            {
                if (EditorApplication.timeSinceStartup < deadline) return;
                Debug.LogError("[campus] TMP Essential Resources' import didn't finish in two minutes");
                Done(1);
            };
            AssetDatabase.importPackageCompleted += completed;
            AssetDatabase.importPackageFailed += failed;
            if (Application.isBatchMode) EditorApplication.update += timeout;
            AssetDatabase.ImportPackage(full, false);
        }
    }
}
