using System.Collections.Generic;
using System.Linq;
using Unity.Animations.SpringBones;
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
    /// walks and runs on story motions' own loops (@l): Kaho's 歩く (mot_00_40420, 105-ep12-part13) and 走る
    /// (mot_00_01280), which walk and run in place and close without a seam. Until 2026-12-23 they were one stride each
    /// cut out of the walk-out and run-out motions (the browser's gait.ts windows), whose ends didn't meet: each loop
    /// jumped back at its seam, the run's by 9 times a normal step. Standing, walking and running blend by the speed
    /// asked for, linearly over BlendTime; the walk and run keep in step by their gait cycles (left foot passing right),
    /// each clip's time set from one shared count of cycles every frame.
    ///
    /// The story's clips carry any travel in the body's pose, not as root motion (the Animator's deltaPosition is 0).
    /// So each stride is sampled once (the graph evaluated along it): its hips travel, which every frame the costume's
    /// Animator object is set back by, less the sway round it, and how fast her planted foot slides back (all of it on
    /// a loop in place). The CharacterController moves her on at the two together, so her feet keep the game's steps.
    ///
    /// The costume prefab's Animator (with the avatar) is on a child of the prefab's root; this sits on the root.
    ///
    /// After the pose, each frame: the game's helper bones (SubBones), the face rig's copy of the body (FaceBones) and
    /// her face (FaceRig: the normal expression with story mode's blink), in that order; then a story costume's UTJ
    /// SpringBone, all before MagicaCloth (which runs after every LateUpdate). They stand in for the game's own scripts,
    /// which the prefab loads without (SpringBone binds to our copy of UTJ's package, Assets/ThirdParty).
    /// </summary>
    public class CampusMember : MonoBehaviour
    {
        public struct Stride
        {
            public AnimationClip clip;
            public double from, to;
            public double Length => to - from;
        }

        /// <summary>The walk's and run's clips and the strides in them (s; a `to` of 0 is the whole clip).</summary>
        public static readonly (string motion, string clip, double from, double to) Walk = ("mot_00_40420", "m_00_40420@l", 0, 0);
        public static readonly (string motion, string clip, double from, double to) Run = ("mot_00_01280", "m_00_01280@l", 0, 0);
        /// <summary>A stride of a clip, from Walk or Run.</summary>
        public static Stride StrideOf(AnimationClip clip, (string motion, string clip, double from, double to) spec) =>
            new Stride { clip = clip, from = spec.from, to = spec.to > 0 ? spec.to : clip.length };
        const float BreathingWeight = 0.5f; // costumePreview.ts BREATHING
        const float BlendTime = 0.4f; // s from one gait to another, linearly (an exponential blend moved 43% in the first frame)
        const float TurnRate = 10f; // rad/s, as member.ts
        const float Gravity = 9.8f;

        /// <summary>Where she's heading (degrees about y) and how fast (m/s; 0 stands), set each frame by whoever moves her.</summary>
        public float wantYaw;
        public float wantSpeed;
        /// <summary>Held where she is (no walking, no falling) while the place round her changes, or posed by Hold.</summary>
        public bool held;
        /// <summary>The speeds her walk and run carry her at: each stride's hips travel forward and planted foot's slide, on her body (m/s).</summary>
        public float WalkSpeed => walkGait.speed;
        public float RunSpeed => runGait.speed;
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
        /// <summary>Current animation and cloth LOD level (0 = near, 1 = mid, 2 = far); always 0 on the player.</summary>
        public int LodLevel { get; private set; }
        /// <summary>Whether her cloth (MagicaCloth, or a story costume's SpringBone) is currently simulated.</summary>
        public bool ClothEnabled { get; private set; } = true;
        /// <summary>How often helper bones and face updates run (1 = every frame, 2 = every 2nd, 4 = every 4th).</summary>
        public int RigUpdateStride => rigStride;
        /// <summary>How many MagicaCloth components were found on this member (0 without MagicaCloth 2).</summary>
        public int ClothCount => clothComponents?.Length ?? 0;
        /// <summary>How many SpringBones her costume's SpringManagers move (a story costume's hair and skirt; 0 for a uniform).</summary>
        public int SpringBoneCount => springs?.Sum(m => m.springBones?.Length ?? 0) ?? 0;
        /// <summary>The seat under her skirt while she sits (SeatedCloth), or null.</summary>
        public GameObject Seat { get; private set; }
        /// <summary>Where she sits (world y): her body's lowest point under her, once seated.</summary>
        public float? SeatHeight { get; private set; }

        /// <summary>
        /// A stride, sampled: its hips' sway across and forward of her in the Animator's space (the hips less their
        /// straight line from the stride's start to its end, at even shares of it), the speed it carries her at, its
        /// gait cycles and where the first begins (a share of the stride).
        /// </summary>
        struct Gait
        {
            public Vector3[] sway;
            public float speed;
            public int cycles;
            public double first;
            public Vector3 SwayAt(double f)
            {
                double x = f * (sway.Length - 1);
                int k = Mathf.Clamp((int)x, 0, sway.Length - 2);
                return Vector3.Lerp(sway[k], sway[k + 1], (float)(x - k));
            }
        }

        Animator animator;
        Vector3 animatorRest;
        CharacterController body;
        PlayableGraph graph;
        AnimationMixerPlayable mixer;
        /// <summary>Over the gaits, a story motion (Act): `top` blends the gaits (0) with `act` (1), whose two slots crossfade.</summary>
        AnimationMixerPlayable top, act;
        struct ActSlot { public AnimationClipPlayable p; public AnimationClip a, l; public bool inLoop; }
        readonly ActSlot[] slots = new ActSlot[2];
        int actSlot = -1;
        float topWeight, actFade = 1;
        bool acting;
        double actClock;
        AnimationLayerMixerPlayable layers;
        AnimationClipPlayable idleP, walkP, runP, breathP;
        Stride walk, run;
        Gait walkGait, runGait;
        /// <summary>Where standing has her hips, across and forward (its first frame).</summary>
        Vector3 idleHips;
        Vector3 weights = new Vector3(1, 0, 0); // idle, walk, run
        /// <summary>Gait cycles gone by, and each stride's share at it.</summary>
        double cycle, walkAt, runAt;
        float fall;
        SubBones subBones;
        FaceBones faceBones;
        FaceRig face;
        FaceRig.BlinkTiming? blinkTiming;
        Behaviour[] clothComponents;
        SpringManager[] springs;
        /// <summary>Frames left to find her seat (her seated pose may take a frame or two to be on).</summary>
        int seatTries;
        int rigStride = 1;
        int lodPhase;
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
            lodPhase = Mathf.Abs(Cid) % 4;
            clothComponents = GetComponentsInChildren<Behaviour>(true)
                .Where(b => b != null && b.GetType().Name == "MagicaCloth")
                .ToArray();
            // (their Awake has found and set up the bones, at rest; stepped from LateUpdate, after the helpers and the face)
            springs = GetComponentsInChildren<SpringManager>(true);
            foreach (var m in springs)
            {
                m.automaticUpdates = false;
                var unported = m.springBones.Count(b => b.PrioritizePhysics || b.explicitlyChild != null);
                if (unported > 0) Debug.LogWarning($"[campus] {name}: {unported} SpringBones use the game's PrioritizePhysics or explicitlyChild, which aren't simulated");
            }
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
            act = AnimationMixerPlayable.Create(graph, 2);
            top = AnimationMixerPlayable.Create(graph, 2);
            graph.Connect(mixer, 0, top, 0);
            graph.Connect(act, 0, top, 1);
            top.SetInputWeight(0, 1);
            top.SetInputWeight(1, 0);
            layers = AnimationLayerMixerPlayable.Create(graph, 2);
            graph.Connect(top, 0, layers, 0);
            layers.SetInputWeight(0, 1);
            if (breathing != null)
            {
                breathP = AnimationClipPlayable.Create(graph, breathing);
                graph.Connect(breathP, 0, layers, 1);
                layers.SetLayerAdditive(1, true);
            }
            var output = AnimationPlayableOutput.Create(graph, "pose", animator);
            output.SetSourcePlayable(layers);
            for (int i = 0; i < 3; i++) mixer.SetInputWeight(i, i == 0 ? 1 : 0);
            if (breathP.IsValid()) layers.SetInputWeight(1, 0);
            graph.Evaluate(0);
            idleHips = Vector3.Scale(animator.transform.InverseTransformPoint(animator.GetBoneTransform(HumanBodyBones.Hips).position), new Vector3(1, 0, 1));
            // each stride sampled with it alone; their times are set every frame from then on
            if (walkP.IsValid()) { walkGait = Sample(walkP, 1, walk); walkP.SetSpeed(0); }
            if (runP.IsValid()) { runGait = Sample(runP, 2, run); runP.SetSpeed(0); }
            if (walkP.IsValid()) SetStrides();
            weights = new Vector3(1, 0, 0);
            ApplyWeights();
            graph.Play();
        }

        /// <summary>
        /// A stride sampled: the graph evaluated with it alone, 120 times a second along it. Its speed is the hips' travel
        /// forward over it and how fast the planted foot (the lower) slides back meanwhile, the median; its cycles are the
        /// times the left foot passes the right going forward (after being 2 cm behind it, so feet side by side don't count).
        /// </summary>
        Gait Sample(AnimationClipPlayable p, int input, Stride s)
        {
            for (int i = 0; i < 3; i++) mixer.SetInputWeight(i, i == input ? 1 : 0);
            if (breathP.IsValid()) layers.SetInputWeight(1, 0);
            var hips = animator.GetBoneTransform(HumanBodyBones.Hips);
            var lf = animator.GetBoneTransform(HumanBodyBones.LeftFoot);
            var rf = animator.GetBoneTransform(HumanBodyBones.RightFoot);
            Vector3 In(Transform b) => animator.transform.InverseTransformPoint(b.position);
            int n = Mathf.Max(32, (int)(s.Length * 120));
            var hp = new Vector3[n + 1];
            var lp = new Vector3[n + 1];
            var rp = new Vector3[n + 1];
            for (int k = 0; k <= n; k++)
            {
                p.SetTime(s.from + s.Length * k / n);
                graph.Evaluate(0);
                hp[k] = In(hips);
                lp[k] = In(lf);
                rp[k] = In(rf);
            }
            var flat = new Vector3(1, 0, 1);
            var along = Vector3.Scale(hp[n] - hp[0], flat);
            float floor = Mathf.Min(lp.Min(v => v.y), rp.Min(v => v.y));
            var slides = new List<float>();
            int cycles = 0;
            double first = 0;
            bool behind = false;
            for (int k = 0; k < n; k++)
            {
                bool left = lp[k].y < rp[k].y;
                if ((left ? lp[k].y : rp[k].y) < floor + 0.03f)
                    slides.Add(-((left ? lp[k + 1].z - lp[k].z : rp[k + 1].z - rp[k].z) * n / (float)s.Length));
                float d0 = lp[k].z - rp[k].z, d1 = lp[k + 1].z - rp[k + 1].z;
                if (d0 < -0.02f) behind = true;
                if (behind && d0 <= 0 && d1 > 0)
                {
                    if (cycles++ == 0) first = (k + d0 / (d0 - d1)) / n;
                    behind = false;
                }
            }
            slides.Sort();
            float slide = slides.Count > 0 ? Mathf.Max(0, slides[slides.Count / 2]) : 0;
            var gait = new Gait
            {
                // (round her: a loop can stand metres out all along, the walk's 4.2 m ahead)
                sway = Enumerable.Range(0, n + 1).Select(k => Vector3.Scale(hp[k] - hp[0], flat) - along * k / n).ToArray(),
                speed = Mathf.Max(0, along.z / (float)s.Length + slide),
                cycles = Mathf.Max(1, cycles), first = first,
            };
            Debug.Log($"[campus] {name} {s.clip.name} {s.from:F2}-{s.to:F2}: hips from {hp[0]:F2} to {hp[n]:F2}, " +
                $"planted foot back {slide:F2} m/s; {gait.speed:F2} m/s, {gait.cycles} cycles from {first:F2}");
            return gait;
        }

        void ApplyWeights()
        {
            mixer.SetInputWeight(0, weights.x);
            if (walkP.IsValid()) mixer.SetInputWeight(1, weights.y);
            if (runP.IsValid()) mixer.SetInputWeight(2, weights.z);
            if (breathP.IsValid()) layers.SetInputWeight(1, BreathingWeight * weights.x * (1 - topWeight));
        }

        // A performance can start in mid-stride. Clear the gait blend before holding
        // the player so coming back to the walk doesn't finish that stride.
        internal void StandStill()
        {
            wantSpeed = 0;
            wantYaw = transform.eulerAngles.y;
            weights = Vector3.right;
            ApplyWeights();
        }

        // ------------------------------------------------------------------ story motions

        /// <summary>The story motion's crossfade (s): the game's switch blend (story-reader.md, "Motions").</summary>
        public const float ActBlend = 0.5f;
        /// <summary>Whether a story motion is playing (or fading in), and how long since it started (s).</summary>
        public bool Acting => acting;
        public double ActTime => actClock;
        /// <summary>Whether the story motion has played its @a and holds its @l.</summary>
        public bool ActInLoop => actSlot >= 0 && slots[actSlot].inLoop;

        /// <summary>
        /// Play a story motion as the scripts do (playType 2): a 0.5 s crossfade from whatever she's doing into its @a,
        /// started `from` s in, then its @l over and over (a held end pose, for most). Without an @l she holds @a's end.
        /// EndAct crossfades back to standing (or walking). Works while she's held.
        /// </summary>
        public void Act(AnimationClip a, AnimationClip l, double from = 0)
        {
            if (!graph.IsValid() || (a == null && l == null)) return;
            int next = actSlot < 0 ? 0 : 1 - actSlot;
            Fill(next, a ?? l, from);
            slots[next].a = a;
            slots[next].l = l;
            slots[next].inLoop = a == null;
            bool fromGait = topWeight <= 0.001f;
            actSlot = next;
            actFade = fromGait ? 1 : 0;
            acting = true;
            actClock = 0;
            ApplyAct();
        }

        /// <summary>Back from the story motion to standing (or walking), over the crossfade.</summary>
        public void EndAct() => acting = false;

        /// <summary>The story motion gone at once (its clips about to be unloaded): back to the gaits, the slots freed.</summary>
        public void ClearAct()
        {
            acting = false;
            topWeight = 0;
            for (int i = 0; i < 2; i++)
            {
                if (!slots[i].p.IsValid()) continue;
                graph.Disconnect(act, i);
                slots[i].p.Destroy();
                slots[i] = default;
            }
            actSlot = -1;
            actFade = 1;
            ApplyAct();
        }

        /// <summary>
        /// Standing, at once: the gaits' blend set to standing and her costume back over her. For someone held from mid-
        /// stride (held freezes the blend, and the walk's loop stands metres ahead of her without KeepOverFeet).
        /// </summary>
        public void Stand()
        {
            weights = new Vector3(1, 0, 0);
            ApplyWeights();
            animator.transform.localPosition = animatorRest;
            graph.Evaluate(0);
        }

        void Fill(int slot, AnimationClip clip, double time)
        {
            if (slots[slot].p.IsValid())
            {
                graph.Disconnect(act, slot);
                slots[slot].p.Destroy();
            }
            var p = AnimationClipPlayable.Create(graph, clip);
            p.SetTime(time);
            graph.Connect(p, 0, act, slot);
            slots[slot].p = p;
        }

        void ApplyAct()
        {
            for (int i = 0; i < 2; i++) act.SetInputWeight(i, i == actSlot ? actFade : 1 - actFade);
            top.SetInputWeight(0, 1 - topWeight);
            top.SetInputWeight(1, topWeight);
            ApplyWeights();
        }

        void UpdateAct(float dt)
        {
            if (actSlot < 0) return;
            actClock += dt;
            topWeight = Mathf.MoveTowards(topWeight, acting ? 1 : 0, dt / ActBlend);
            if (!acting && topWeight <= 0) { ClearAct(); return; }
            actFade = Mathf.MoveTowards(actFade, 1, dt / ActBlend);
            for (int i = 0; i < 2; i++)
            {
                var s = slots[i];
                if (!s.p.IsValid() || s.inLoop || s.a == null) continue;
                double t = s.p.GetTime();
                if (t < s.a.length) continue;
                // @a is over: on into @l (the controller's own state after it), or hold @a's end
                if (s.l != null) Fill(i, s.l, t - s.a.length);
                else { s.p.SetTime(s.a.length); s.p.SetSpeed(0); }
                slots[i].inLoop = true;
            }
            ApplyAct();
        }

        void Update()
        {
            if (!graph.IsValid()) return;
            UpdateAct(Time.deltaTime);
            if (held) return;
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
            // (one pure gait to another is √2 apart in weights: each such change takes BlendTime)
            weights = Vector3.MoveTowards(weights, target, Mathf.Sqrt(2) * dt / BlendTime);
            ApplyWeights();
            if (!walkP.IsValid()) return;
            // the strides in step: one count of cycles, at the rate of each gait's cycles by its share of the two
            float share = weights.y + weights.z;
            float fw = runP.IsValid() && share > 1e-4f ? weights.y / share : 1;
            double rate = fw * walkGait.cycles / walk.Length + (runP.IsValid() ? (1 - fw) * runGait.cycles / run.Length : 0);
            cycle += rate * dt;
            SetStrides();
            // on at the strides' own speed: each one's distance per cycle, at the shared rate, by its weight
            if (body != null && body.enabled)
            {
                float speed = (float)(rate * (weights.y * PerCycle(walkGait, walk) + (runP.IsValid() ? weights.z * PerCycle(runGait, run) : 0)));
                fall = body.isGrounded ? 0.5f : fall + Gravity * dt;
                body.Move(transform.forward * speed * dt + Vector3.down * fall * dt);
            }
        }

        static double PerCycle(Gait g, Stride s) => g.speed * s.Length / g.cycles;

        /// <summary>Each stride's clip at the shared count of cycles: cycle 0 at its first cycle's start.</summary>
        void SetStrides()
        {
            static double Frac(double x) => x - System.Math.Floor(x);
            walkAt = Frac(walkGait.first + cycle / walkGait.cycles);
            walkP.SetTime(walk.from + walkAt * walk.Length);
            if (!runP.IsValid()) return;
            runAt = Frac(runGait.first + cycle / runGait.cycles);
            runP.SetTime(run.from + runAt * run.Length);
        }

        /// <summary>She sits (a seated motion, on a chair, bench or bed): her skirt gets a seat under her once her pose is on.</summary>
        public void Sit()
        {
            if (Seat == null) seatTries = 30;
        }

        /// <summary>She gets up from her seat: it goes. (Not <see cref="Stand"/>, which sets her gaits to standing.)</summary>
        public void GetUp()
        {
            seatTries = 0;
            SeatedCloth.Unseat(this, Seat);
            Seat = null;
            SeatHeight = null;
        }

        /// <summary>
        /// Animation and cloth LOD for NPCs (0 = near: full cloth and every-frame face/helper bones;
        /// 1 = mid: cloth off, every 2nd frame; 2 = far: cloth off, every 4th frame). Never called on the player.
        /// </summary>
        public void SetLod(int level)
        {
            level = Mathf.Clamp(level, 0, 2);
            LodLevel = level;
            rigStride = level == 0 ? 1 : level == 1 ? 2 : 4;
            bool nextCloth = level == 0;
            if (nextCloth != ClothEnabled)
            {
                ClothEnabled = nextCloth;
                if (clothComponents != null)
                {
                    for (int i = 0; i < clothComponents.Length; i++)
                        if (clothComponents[i] != null) clothComponents[i].enabled = nextCloth;
                }
            }
        }

        /// <summary>
        /// After the pose: the costume set back by the strides' travel at their times, so she stays over her feet; then
        /// the helper bones, the face bones and her face, then her SpringBones.
        /// </summary>
        void LateUpdate()
        {
            if (!graph.IsValid()) return;
            clock += Time.deltaTime;
            // (a story motion stays where she stands: its travel, if any, is in its pose as the story has it)
            if (topWeight > 0) animator.transform.localPosition = animatorRest;
            else if (walkP.IsValid() && !held) KeepOverFeet();
            // (the face rig is a sibling put on the body by world position: copied every frame, or her face stays behind
            // as she walks; only the helpers and the face's shapes are thinned out far away)
            faceBones?.Copy();
            if (held || rigStride <= 1 || (Time.frameCount + lodPhase) % rigStride == 0)
            {
                if (helperBones) subBones?.Update();
                else subBones?.Rest();
                if (face != null)
                {
                    int slot = face.SlotOf(expression ?? "expression_normal");
                    face.Apply(slot, slot, 1, FaceRig.RestMouth, BlinkAt(clock));
                }
            }
            // (before her springs step, so they never step seated without it)
            if (seatTries > 0 && Seat == null)
            {
                seatTries = SeatedCloth.HasSkirt(this) ? seatTries - 1 : 0;
                if (seatTries > 0 && SeatedCloth.LowestUnderHer(this, SeatedCloth.Body) is Vector3 bottom)
                {
                    seatTries = 0;
                    SeatHeight = bottom.y;
                    Seat = SeatedCloth.Seat(this, bottom);
                }
            }
            if (ClothEnabled)
                foreach (var m in springs)
                    if (m.isActiveAndEnabled) m.UpdateDynamics();
        }

        /// <summary>
        /// Her hips over her as the poses sway them: the costume set back by where the blended pose put them, less
        /// standing's hips and the strides' sway at their times, by their weights (standing alone is left as it is).
        /// Read off the pose, not added up from each stride's: the humanoid blend doesn't carry hips metres apart (the
        /// walk's 4.2 m) along a straight line, and her hips went 0.48 m ahead of her as she broke into a run.
        /// </summary>
        void KeepOverFeet()
        {
            animator.transform.localPosition = animatorRest;
            if (weights.x >= 0.999f) return;
            var hips = animator.GetBoneTransform(HumanBodyBones.Hips);
            var offset = Vector3.Scale(animator.transform.InverseTransformPoint(hips.position), new Vector3(1, 0, 1)) - weights.x * idleHips;
            if (weights.y > 0) offset -= weights.y * walkGait.SwayAt(walkAt);
            if (runP.IsValid() && weights.z > 0) offset -= weights.z * runGait.SwayAt(runAt);
            // (the offset is in the Animator's space; its local position is in its parent's)
            animator.transform.localPosition = animatorRest - animator.transform.localRotation * offset;
        }

        /// <summary>
        /// Pose her in a clip alone at time t (s), with no breathing and her hips over where she stands, and keep her
        /// there for good: a test's still pose (e.g. the run-out's @a, which the browser's pictures use). The clip takes
        /// the run's place in the graph, so she doesn't walk or run after it.
        /// </summary>
        public void Hold(AnimationClip clip, double t)
        {
            held = true;
            var p = AnimationClipPlayable.Create(graph, clip);
            p.SetSpeed(0);
            graph.Disconnect(mixer, 2);
            if (runP.IsValid()) runP.Destroy();
            graph.Connect(p, 0, mixer, 2);
            runP = p;
            weights = new Vector3(0, 0, 1);
            ApplyWeights();
            var hips = animator.GetBoneTransform(HumanBodyBones.Hips);
            animator.transform.localPosition = animatorRest;
            p.SetTime(0);
            graph.Evaluate(0);
            var origin = animator.transform.InverseTransformPoint(hips.position);
            p.SetTime(t);
            graph.Evaluate(0);
            var travel = Vector3.Scale(animator.transform.InverseTransformPoint(hips.position) - origin, new Vector3(1, 0, 1));
            animator.transform.localPosition = animatorRest - animator.transform.localRotation * travel;
            graph.Evaluate(0);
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
