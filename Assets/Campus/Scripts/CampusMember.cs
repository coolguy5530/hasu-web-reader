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
    /// The costume prefab's Animator (with the avatar) is on a child of the prefab's root; this sits on the root.
    ///
    /// After the pose, each frame: the game's helper bones (SubBones), the face rig's copy of the body (FaceBones) and
    /// her face (FaceRig: the normal expression with story mode's blink), in that order, all before MagicaCloth (which runs
    /// after every LateUpdate). They stand in for the game's own scripts, which the prefab loads without.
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
        /// <summary>Her character id (1031 Kaho), the costume she wears, and her helper bones, face bones and face (null without).</summary>
        public int Cid { get; private set; }
        public string Costume { get; private set; }
        public SubBones SubBones => subBones;
        public FaceRig Face => face;
        /// <summary>Her expression key (null: normal) and the clock her blink runs on (s since she was set up).</summary>
        public string expression;
        public double clock;
        /// <summary>Whether the helper bones are driven (off: as the prefab has them, for pictures without them).</summary>
        public bool helperBones = true;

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
        SubBones subBones;
        FaceBones faceBones;
        FaceRig face;
        FaceRig.BlinkTiming? blinkTiming;
        /// <summary>Her story-mode blink at her clock's time t (0 open, 1 shut; 0 without blink data).</summary>
        public float BlinkAt(double t) => blinkTiming is FaceRig.BlinkTiming b ? FaceRig.StoryBlinkAt(b, t) : 0;

        /// <summary>
        /// Set her up in a costume (3d_costume_…): her standing motion's @l (and the breathing layer) and, for someone who
        /// walks, the strides.
        /// </summary>
        public void Init(string costume, AnimationClip idle, AnimationClip breathing, Stride? walkStride, Stride? runStride, bool moves)
        {
            animator = GetComponentsInChildren<Animator>(true).FirstOrDefault(a => a.avatar != null && a.avatar.isHuman);
            if (animator == null) throw new System.InvalidOperationException($"{name}: no humanoid Animator");
            Costume = costume;
            Cid = CampusBootstrap.CharacterOf(costume);
            // at rest, before any motion moves her (the browser records the helpers' rest here; the game's is the prefab's)
            subBones = SubBones.Create(gameObject);
            faceBones = FaceBones.Create(gameObject, animator);
            face = FaceRig.Load(costume, gameObject);
            blinkTiming = face == null ? null : FaceRig.LoadBlinkTiming(Cid);
            Debug.Log($"[campus] {name}: {subBones?.Report ?? "no helper bones"}; face {(face == null ? "none" : $"{face.Character}, {face.Found} of {face.Named} shapes on the meshes")}");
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
            if (!graph.IsValid() || held) return;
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
            if (body != null && body.enabled)
            {
                float speed = (float)(rate * (weights.y * walkTravel.along.magnitude + weights.z * runTravel.along.magnitude));
                fall = body.isGrounded ? 0.5f : fall + Gravity * dt;
                body.Move(transform.forward * speed * dt + Vector3.down * fall * dt);
            }
        }

        /// <summary>
        /// After the pose: the costume set back by the strides' travel at their times, so she stays over her feet; then
        /// the helper bones, the face bones and her face.
        /// </summary>
        void LateUpdate()
        {
            if (!graph.IsValid()) return;
            clock += Time.deltaTime;
            if (walkP.IsValid()) KeepOverFeet();
            if (helperBones) subBones?.Update();
            else subBones?.Rest();
            faceBones?.Copy();
            if (face != null)
            {
                int slot = face.SlotOf(expression ?? "expression_normal");
                face.Apply(slot, slot, 1, FaceRig.RestMouth, BlinkAt(clock));
            }
        }

        void KeepOverFeet()
        {
            var offset = Vector3.zero;
            if (weights.y > 0) offset += weights.y * walkTravel.At((walkP.GetTime() - walk.from) / walk.Length);
            if (runP.IsValid() && weights.z > 0) offset += weights.z * runTravel.At((runP.GetTime() - run.from) / run.Length);
            // (the offset is in the Animator's space; its local position is in its parent's)
            animator.transform.localPosition = animatorRest - animator.transform.localRotation * offset;
        }

        /// <summary>
        /// Pose her in the walk's or run's @a alone at time t (s into the clip), with no breathing, and keep her there:
        /// the blend and the strides' wrap stand still while she's held. With Time.timeScale 0 the clip does too (a
        /// test's still pose).
        /// </summary>
        public void Hold(bool running, double t)
        {
            held = true;
            weights = running ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
            if (walkP.IsValid()) walkP.SetTime(running ? walk.from : t);
            if (runP.IsValid()) runP.SetTime(running ? t : run.from);
            ApplyWeights();
            graph.Evaluate(0);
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
