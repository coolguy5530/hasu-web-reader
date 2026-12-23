using System.Linq;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.Playables;

namespace HasuCampus
{
    /// <summary>
    /// One member on the campus: the game's costume prefab, posed by its own Animator (a humanoid avatar: every story
    /// motion retargets onto any body) through a PlayableGraph, and moved by a CharacterController.
    ///
    /// She stands in a story motion's @l with the additive breathing layer (as a script's playType 2 leaves her), and
    /// walks and runs on one stride each of the story's walk-out and run-out motions, looped (the game has no looping
    /// walk: docs/campus.md, "Gaits"; the same windows as the browser's gait.ts). Standing, walking and running blend by
    /// the speed asked for; the walk and run advance in step (the same share of their strides).
    ///
    /// The story's clips carry their travel in the body's pose, not as root motion (the Animator's deltaPosition is 0;
    /// her hips went 5.3 m ahead of her in the first test, 2026-12-22). So each stride's hips travel is sampled once
    /// (the graph evaluated along it), and every frame the costume's Animator object is set back by that travel, less
    /// the sway round it, while the CharacterController moves her on at the travel's own speed: her feet keep the game's
    /// steps, as the browser's gait.ts does by editing the clip.
    ///
    /// She steps down 0.9 m at most, as the browser's ground.ts: past an edge with nothing under it within that (a room's
    /// open side, where the stream's camera stood), she stops.
    ///
    /// The costume prefab's Animator (with the avatar) is on a child of the prefab's root; this sits on the root.
    /// </summary>
    public class CampusMember : MonoBehaviour
    {
        public struct Stride
        {
            public AnimationClip clip;
            public double from, to;
            public double Length => to - from;
        }

        /// <summary>The walk's and run's windows (s into their @a): gait.ts WALK and RUN.</summary>
        public static readonly (string motion, string clip, double from, double to) Walk = ("mot_00_40004", "m_00_40004@a", 6.77, 8.17);
        public static readonly (string motion, string clip, double from, double to) Run = ("mot_00_40002", "m_00_40002@a", 1.20, 1.90);
        const float BreathingWeight = 0.5f; // costumePreview.ts BREATHING
        const float BlendTime = 0.18f;
        const float TurnRate = 10f; // rad/s, as member.ts
        const float Gravity = 9.8f;
        const float StepDown = 0.9f; // ground.ts

        /// <summary>Where she's heading (degrees about y) and how fast (m/s; 0 stands), set each frame by whoever moves her.</summary>
        public float wantYaw;
        public float wantSpeed;
        /// <summary>Held where she is (no walking, no falling) while the place round her changes.</summary>
        public bool held;
        /// <summary>The speeds her walk and run carry her at: each stride's hips travel over its length, on her body (m/s).</summary>
        public float WalkSpeed => walkTravel.speed;
        public float RunSpeed => runTravel.speed;
        public bool HasRun => runP.IsValid();
        /// <summary>Her humanoid Animator (the costume's own, on a child).</summary>
        public Animator Animator => animator;

        /// <summary>A stride's hips travel in the Animator's space: where it starts (from the motion's frame 0), along it, and its speed.</summary>
        struct Travel
        {
            public Vector3 start, along;
            public float speed;
            public Vector3 At(double f) => start + along * (float)f;
        }

        Animator animator;
        Vector3 animatorRest;
        CharacterController body;
        PlayableGraph graph;
        AnimationMixerPlayable mixer;
        AnimationLayerMixerPlayable layers;
        AnimationClipPlayable idleP, walkP, runP, breathP;
        Stride walk, run;
        Travel walkTravel, runTravel;
        Vector3 weights = new Vector3(1, 0, 0); // idle, walk, run
        double rate;
        float fall;

        /// <summary>Set her up: her standing motion's @l (and the breathing layer) and, for someone who walks, the strides.</summary>
        public void Init(AnimationClip idle, AnimationClip breathing, Stride? walkStride, Stride? runStride, bool moves)
        {
            animator = GetComponentsInChildren<Animator>(true).FirstOrDefault(a => a.avatar != null && a.avatar.isHuman);
            if (animator == null) throw new System.InvalidOperationException($"{name}: no humanoid Animator");
            animator.applyRootMotion = false;
            animator.runtimeAnimatorController = null; // the graph drives it
            animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
            animatorRest = animator.transform.localPosition;
            if (moves)
            {
                body = gameObject.AddComponent<CharacterController>();
                body.height = 1.5f;
                body.radius = 0.25f;
                body.center = new Vector3(0, 0.77f, 0);
                body.stepOffset = 0.3f; // (0.45 as the browser climbed onto the gate road's 0.5 m hedge; the campus steps are lower)
                body.slopeLimit = 45f;
                body.skinWidth = 0.03f;
            }
            graph = PlayableGraph.Create($"campus {name}");
            graph.SetTimeUpdateMode(DirectorUpdateMode.GameTime);
            mixer = AnimationMixerPlayable.Create(graph, 3);
            idleP = AnimationClipPlayable.Create(graph, idle);
            graph.Connect(idleP, 0, mixer, 0);
            if (walkStride is Stride w) { walk = w; walkP = AnimationClipPlayable.Create(graph, w.clip); graph.Connect(walkP, 0, mixer, 1); }
            if (runStride is Stride r) { run = r; runP = AnimationClipPlayable.Create(graph, r.clip); graph.Connect(runP, 0, mixer, 2); }
            layers = AnimationLayerMixerPlayable.Create(graph, 2);
            graph.Connect(mixer, 0, layers, 0);
            layers.SetInputWeight(0, 1);
            if (breathing != null)
            {
                breathP = AnimationClipPlayable.Create(graph, breathing);
                graph.Connect(breathP, 0, layers, 1);
                layers.SetLayerAdditive(1, true);
            }
            var output = AnimationPlayableOutput.Create(graph, "pose", animator);
            output.SetSourcePlayable(layers);
            // each stride's travel, sampled with it alone
            if (walkP.IsValid()) walkTravel = Sample(walkP, 1, walk);
            if (runP.IsValid()) runTravel = Sample(runP, 2, run);
            if (walkP.IsValid()) walkP.SetTime(walk.from);
            if (runP.IsValid()) runP.SetTime(run.from);
            weights = new Vector3(1, 0, 0);
            ApplyWeights();
            graph.Play();
        }

        /// <summary>The stride's hips travel: the graph evaluated with it alone at the motion's frame 0 and the stride's ends.</summary>
        Travel Sample(AnimationClipPlayable p, int input, Stride s)
        {
            for (int i = 0; i < 3; i++) mixer.SetInputWeight(i, i == input ? 1 : 0);
            if (breathP.IsValid()) layers.SetInputWeight(1, 0);
            var hips = animator.GetBoneTransform(HumanBodyBones.Hips);
            Vector3 HipsAt(double t)
            {
                p.SetTime(t);
                graph.Evaluate(0);
                return animator.transform.InverseTransformPoint(hips.position);
            }
            var origin = HipsAt(0);
            var a = HipsAt(s.from);
            var b = HipsAt(s.to);
            var flat = new Vector3(1, 0, 1);
            var along = Vector3.Scale(b - a, flat);
            var travel = new Travel { start = Vector3.Scale(a - origin, flat), along = along, speed = along.magnitude / (float)s.Length };
            Debug.Log($"[campus] {name} {s.clip.name} {s.from:F2}-{s.to:F2}: hips from {origin:F2} at 0 to {a:F2} and {b:F2}; {travel.speed:F2} m/s");
            return travel;
        }

        void ApplyWeights()
        {
            mixer.SetInputWeight(0, weights.x);
            if (walkP.IsValid()) mixer.SetInputWeight(1, weights.y);
            if (runP.IsValid()) mixer.SetInputWeight(2, weights.z);
            if (breathP.IsValid()) layers.SetInputWeight(1, BreathingWeight * weights.x);
        }

        void Update()
        {
            if (!graph.IsValid()) return;
            float dt = Time.deltaTime;
            float yaw = transform.eulerAngles.y;
            transform.rotation = Quaternion.Euler(0, yaw + Mathf.DeltaAngle(yaw, wantYaw) * Mathf.Min(1, TurnRate * dt), 0);
            // the blend for the speed asked for
            float ws = WalkSpeed, rs = RunSpeed;
            var target = new Vector3(1, 0, 0);
            if (wantSpeed > 0.01f && walkP.IsValid() && ws > 0)
            {
                if (wantSpeed <= ws || !runP.IsValid() || rs <= ws) target = new Vector3(Mathf.Max(0, 1 - wantSpeed / ws), Mathf.Min(1, wantSpeed / ws), 0);
                else { float f = Mathf.Min(1, (wantSpeed - ws) / (rs - ws)); target = new Vector3(0, 1 - f, f); }
            }
            weights = Vector3.Lerp(weights, target, 1 - Mathf.Exp(-dt / BlendTime * 3));
            ApplyWeights();
            if (!walkP.IsValid()) return;
            // the strides in step: one phase, each clip at its share of its own stride
            float share = weights.y + weights.z;
            float fw = runP.IsValid() && share > 1e-4f ? weights.y / share : 1;
            rate = fw / walk.Length + (runP.IsValid() ? (1 - fw) / run.Length : 0);
            walkP.SetSpeed(rate * walk.Length);
            if (runP.IsValid()) runP.SetSpeed(rate * run.Length);
            Wrap(walkP, walk);
            if (runP.IsValid()) Wrap(runP, run);
            // on at the strides' own speed: each one's travel per stride, at the shared stride rate, by its weight
            if (body != null && body.enabled && !held)
            {
                float speed = (float)(rate * (weights.y * walkTravel.along.magnitude + weights.z * runTravel.along.magnitude));
                var step = transform.forward * speed * dt;
                if (speed > 0 && !FloorAhead(step)) step = Vector3.zero;
                fall = body.isGrounded ? 0.5f : fall + Gravity * dt;
                body.Move(step + Vector3.down * fall * dt);
            }
        }

        /// <summary>After the pose: the costume set back by the strides' travel at their times, so she stays over her feet.</summary>
        void LateUpdate()
        {
            if (!graph.IsValid() || !walkP.IsValid()) return;
            var offset = Vector3.zero;
            if (weights.y > 0) offset += weights.y * walkTravel.At((walkP.GetTime() - walk.from) / walk.Length);
            if (runP.IsValid() && weights.z > 0) offset += weights.z * runTravel.At((runP.GetTime() - run.from) / run.Length);
            // (the offset is in the Animator's space; its local position is in its parent's)
            animator.transform.localPosition = animatorRest - animator.transform.localRotation * offset;
        }

        /// <summary>Whether there's floor within a step down just past where this step takes her (her radius beyond it).</summary>
        bool FloorAhead(Vector3 step)
        {
            var at = transform.position + step + step.normalized * body.radius + Vector3.up * body.stepOffset;
            return Physics.Raycast(at, Vector3.down, body.stepOffset + StepDown, ~0, QueryTriggerInteraction.Ignore);
        }

        /// <summary>Back to the stride's start when it's run past its end.</summary>
        static void Wrap(AnimationClipPlayable p, Stride s)
        {
            double t = p.GetTime();
            if (t >= s.to) p.SetTime(s.from + (t - s.to) % s.Length);
            else if (t < s.from) p.SetTime(s.from);
        }

        /// <summary>Put her down at p facing yaw (degrees).</summary>
        public void PlaceAt(Vector3 p, float yaw)
        {
            if (body) body.enabled = false;
            transform.SetPositionAndRotation(p, Quaternion.Euler(0, yaw, 0));
            wantYaw = yaw;
            if (body) body.enabled = true;
        }

        void OnDestroy()
        {
            if (graph.IsValid()) graph.Destroy();
        }

        /// <summary>A story motion's clip by name from its bundle's AnimatorController.</summary>
        public static AnimationClip Clip(AssetBundle motion, string clipName)
        {
            var c = motion == null ? null : motion.LoadAllAssets<RuntimeAnimatorController>().FirstOrDefault();
            return c == null ? null : c.animationClips.FirstOrDefault(x => x.name == clipName);
        }
    }
}
