using System;
using System.Collections;
using System.Linq;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.Playables;

namespace HasuCampus
{
    /// <summary>The field stage is an approved addition to the walk (docs/data-not-from-the-dump.md).
    /// Its origin is the middle of the curtain at deck height, +z towards the gym.</summary>
    public sealed class FieldStage : MonoBehaviour
    {
        public enum Set { Opening, Closed, Open }
        public Set Current { get; private set; }
        public bool Moving { get; private set; }
        public const float DeckHeight = 1.26f;
        const string Curtain = "__curtain_anm.fbx", Flowers = "ppadv089_flower";
        const float PlaybackSpeed = 5f;
        const float Reach = 3f;

        /// <summary>What E does by the stage, as the HUD's button says it.</summary>
        public string Prompt => Current == Set.Opening ? "Close the curtain" :
            Current == Set.Closed ? "Open the curtain" : "Restore the opening set";
        GameObject screen;
        PlayableGraph graph;
        AnimationPlayableOutput output;
        AnimationClipPlayable open, close;
        BoxCollider barrier;
        Collider[] platforms;
        Material scenery, velvet;
        Texture2D colours, folds;
        Mesh stageMesh, screenMesh, padMesh;

        public static void Release()
        {
            BundleStore.Release(Curtain);
            BundleStore.Release(Flowers);
        }

        public static IEnumerator Load(Set initial, Action<FieldStage> ready)
        {
            if (!BundleStore.Has(Curtain) || !BundleStore.Has(Flowers))
            {
                Debug.LogWarning("[campus] No field stage in the manifest. Run uv run tools/make_manifest.py.");
                yield break;
            }
            AssetBundle rig = null, flowers = null;
            yield return BundleStore.LoadGroup(Curtain, b => rig = b);
            yield return BundleStore.LoadGroup(Flowers, b => flowers = b);
            if (!rig || !flowers) { Release(); yield break; }
            var prefab = rig.LoadAsset<GameObject>(Curtain);
            var clips = rig.LoadAssetWithSubAssets<AnimationClip>(Curtain);
            var open = clips.FirstOrDefault(c => c.name == "Open");
            var close = clips.FirstOrDefault(c => c.name == "Close");
            var gerberas = flowers.LoadAsset<GameObject>(Flowers);
            var shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (!prefab || !gerberas || !open || !close || !shader)
            {
                Debug.LogError("[campus] Missing field stage curtain, clips, flowers or shader");
                Release();
                yield break;
            }

            var stage = new GameObject("Bloom Garden Party").AddComponent<FieldStage>();
            stage.Current = initial;
            stage.Build(prefab, gerberas, shader, open, close);
            ready(stage);
        }

        void Build(GameObject curtain, GameObject flowers, Shader shader, AnimationClip opening, AnimationClip closing)
        {
            // Ground_outfield_track_inside, Unity (mirrored x). The straights are 27.9 m apart.
            var centre = new Vector3(163.845f, -16.6248f, 29.236f);
            transform.rotation = Quaternion.LookRotation(new Vector3(-0.966f, 0, -0.2585f));
            transform.position = centre - transform.forward * 4.5f - transform.right * 2f + Vector3.up * DeckHeight;
            scenery = new Material(shader);
            velvet = new Material(shader);
            scenery.SetFloat("_Cull", 0);
            velvet.SetFloat("_Cull", 0);
            folds = StageScenery.Folds();
            velvet.SetTexture("_BaseMap", folds);
            var set = new StageScenery(transform, flowers);
            padMesh = set.Pad;
            stageMesh = set.Build(scenery);
            Attach(gameObject, stageMesh);
            platforms = set.Platforms.ToArray();
            screen = new GameObject("Floral opening");
            screen.transform.SetParent(transform, false);
            screenMesh = set.Opening();
            Attach(screen, screenMesh);
            colours = set.Palette();
            scenery.SetTexture("_BaseMap", colours);
            screen.SetActive(Current == Set.Opening);

            // Fit the hall's curved panels to the 14 m opening. Preserve the rig's hierarchy and
            // bind its generic clips to an Animator as in Stage 22, without a controller.
            var panels = Instantiate(curtain, transform, false);
            panels.transform.localScale = new Vector3(1.31f, 1.5f, 0.085f);
            panels.transform.localPosition = new Vector3(0, -0.035f, 0.3f);
            foreach (var r in panels.GetComponentsInChildren<SkinnedMeshRenderer>(true))
            {
                r.sharedMaterial = velvet;
                r.updateWhenOffscreen = true;
            }
            var animator = panels.AddComponent<Animator>();
            animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
            graph = PlayableGraph.Create("Field curtain");
            graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
            output = AnimationPlayableOutput.Create(graph, "Curtain", animator);
            open = AnimationClipPlayable.Create(graph, opening);
            close = AnimationClipPlayable.Create(graph, closing);
            output.SetSourcePlayable(open);
            graph.Play();
            open.SetTime(Current == Set.Closed ? 0 : opening.length);
            graph.Evaluate(0);
            barrier = gameObject.AddComponent<BoxCollider>();
            barrier.center = new Vector3(0, 4, 0.12f);
            barrier.size = new Vector3(14, 8, 1.1f);
            barrier.enabled = Current != Set.Open;
        }

        void Attach(GameObject go, Mesh mesh)
        {
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            go.AddComponent<MeshRenderer>().sharedMaterial = scenery;
        }

        // Measure from the actual decks (including the round ends), not a radius around centre
        // stage. Don't close across the player or leave her behind a solid set on the stairs.
        public bool InReach(Vector3 at)
        {
            var local = transform.InverseTransformPoint(at);
            // Up against the closed barrier the player's centre can be less than 1 m
            // from the origin. Only require extra clearance when putting it back.
            float front = barrier.enabled ? 0 : barrier.center.z + barrier.size.z / 2 + 0.3f;
            if (local.z < front || local.z > 16 + Reach || Mathf.Abs(local.x) > 17 + Reach) return false;
            foreach (var deck in platforms)
                if ((at - deck.ClosestPoint(at)).sqrMagnitude <= Reach * Reach) return true;
            return false;
        }

        public void Cycle()
        {
            if (Moving) return;
            if (Current == Set.Open)
            {
                barrier.enabled = true;
                screen.SetActive(true);
                Current = Set.Opening;
            }
            else StartCoroutine(Draw(Current == Set.Opening));
        }

        IEnumerator Draw(bool closing)
        {
            Moving = true;
            barrier.enabled = true;
            var clip = closing ? close : open;
            output.SetSourcePlayable(clip);
            float end = clip.GetAnimationClip().length;
            for (float t = 0; t < end; t += Time.deltaTime * PlaybackSpeed)
            {
                clip.SetTime(t);
                graph.Evaluate(0);
                yield return null;
            }
            clip.SetTime(end);
            graph.Evaluate(0);
            // Remove the opening panel only once it is fully hidden.
            if (closing) screen.SetActive(false);
            barrier.enabled = closing;
            Current = closing ? Set.Closed : Set.Open;
            Moving = false;
        }

        void OnDestroy()
        {
            if (graph.IsValid()) graph.Destroy();
            Destroy(stageMesh);
            Destroy(screenMesh);
            Destroy(padMesh);
            Destroy(scenery);
            Destroy(velvet);
            Destroy(colours);
            Destroy(folds);
        }
    }
}
