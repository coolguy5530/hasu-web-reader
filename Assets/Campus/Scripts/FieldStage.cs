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
        /// <summary>
        /// The middle of Ground_outfield_track_inside at its surface (Unity, mirrored x; the straights are 27.9 m apart),
        /// and across it towards the gym, the way the stage faces.
        /// </summary>
        public static readonly Vector3 TrackCentre = new Vector3(163.845f, -16.6248f, 29.236f);
        public static readonly Vector3 TrackForward = new Vector3(-0.966f, 0, -0.2585f);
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
        Collider[] platforms, floors;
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
            transform.rotation = Quaternion.LookRotation(TrackForward);
            transform.position = TrackCentre - transform.forward * 4.5f - transform.right * 2f + Vector3.up * DeckHeight;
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
            floors = set.Platforms.Concat(set.Treads).ToArray();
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

        /// <summary>
        /// Where the audience stands to start Hana Sakeba (M18): the field in front of the runways' round ends, past the
        /// curtain's reach (InReach) with a metre between them, so E still works the curtain on the decks.
        /// </summary>
        public bool InAudience(Vector3 at)
        {
            var local = transform.InverseTransformPoint(at);
            return local.z > 16 + Reach + 1 && local.z < 28 && Mathf.Abs(local.x) < 15 &&
                local.y > -DeckHeight - 0.6f && local.y < -DeckHeight + 0.8f;
        }

        Set? walkSet;
        (Set set, float progress)? shown;

        /// <summary>
        /// The height of the deck, runway, round end or stair under a point of the stage's space, or the field's where
        /// there's none (a show's camera keeps above it, whatever the audience's drag).
        /// </summary>
        public float FloorUnder(Vector3 local)
        {
            var ray = new Ray(transform.TransformPoint(new Vector3(local.x, 20, local.z)), -transform.up);
            float top = -DeckHeight;
            foreach (var c in floors)
                if (c.Raycast(ray, out var hit, 40)) top = Mathf.Max(top, transform.InverseTransformPoint(hit.point).y);
            return top;
        }

        /// <summary>The set a show last put up (Show), and whether the floral panel stands.</summary>
        public Set ShowSet { get; private set; }
        public bool PanelShown => screen.activeSelf;

        /// <summary>
        /// A show's own cue (M18): the set as the song has it, the curtain `progress` (0 to 1) of the way through closing
        /// (Closed) or opening (Open). The walk's set comes back with EndShow.
        /// </summary>
        public void Show(Set set, float progress)
        {
            if (walkSet == null)
            {
                StopAllCoroutines();
                Moving = false;
                walkSet = Current;
            }
            // (each frame of a show: only a change moves the rig)
            progress = set == Set.Opening ? 0 : Mathf.Clamp01(progress);
            if (shown == (set, progress)) return;
            shown = (set, progress);
            // (the floral panel stands open before the curtain closes over it; the open clip's end is the curtain drawn back)
            var clip = set == Set.Closed ? close : open;
            float length = clip.GetAnimationClip().length;
            output.SetSourcePlayable(clip);
            clip.SetTime(set == Set.Opening ? length : progress * length);
            graph.Evaluate(0);
            screen.SetActive(set != Set.Open);
            ShowSet = set;
        }

        /// <summary>Put the walk's set back as it was before the show.</summary>
        public void EndShow()
        {
            if (walkSet == null) return;
            Current = walkSet.Value;
            walkSet = null;
            shown = null;
            var clip = Current == Set.Closed ? close : open;
            output.SetSourcePlayable(clip);
            clip.SetTime(clip.GetAnimationClip().length);
            graph.Evaluate(0);
            screen.SetActive(Current == Set.Opening);
            barrier.enabled = Current != Set.Open;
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
