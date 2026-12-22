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
    }
}
