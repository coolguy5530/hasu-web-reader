using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.SceneManagement;
using UnityEngine.Timeline;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>
    /// A segment's own timeline from the game's bundles (3d_timeline_*, M17b, #65), played on the venue: the prefab's
    /// Root PlayableDirector, whose ControlTracks start the sub-timelines (the song camera, CharacterLighting, Effect,
    /// FixtureSequence, BG, Wind, Screen, PinSpot ...), driven by hand at the show's time. Unity's own tracks play natively:
    /// the camera rigs' and gobos' AnimationTracks, the ActivationTracks (gobos, the shadow wall, the finale's snow
    /// emitters, the screens), the AnimationTracks on venue objects (the reflection probes' intensity, the snow's emission).
    /// The game's own tracks load as field-only stubs (GameScripts/TimelineTracks.cs, DmxTypes.cs) which TimelineLighting,
    /// DmxConsole, LightAim, SongCamera and SongScreens read.
    ///
    /// Binding (TimelineBinding.SetupBindPlayable, 5.1.0 0x4FE7800): a track's object isn't serialized when it's the
    /// venue's; the track is named after its scene path and bound by name at run time, the timeline's own objects first
    /// (Root/...), then the stage scene's roots. An AnimationTrack's object gets an Animator if it has none, as the game's
    /// BindingAnimatorSetupper does. Dispose puts back everything a binding touched on the venue (the objects' active
    /// state, transforms, the probes' intensity, the snow's emission) and removes what it added, so the campus walk
    /// carries on as it was; the venue's materials are TimelineLighting's to restore.
    /// </summary>
    public sealed class SongTimeline : IDisposable
    {
        /// <summary>A sub-timeline: its director, and where it sits in the Root's time (its ControlTrack clip).</summary>
        public sealed class Sub
        {
            public PlayableDirector Director;
            public TimelineAsset Asset;
            /// <summary>Root time of the sub-timeline's time 0 (clip start − clipIn).</summary>
            public double Offset;
            /// <summary>The Root-time window it plays in.</summary>
            public double Begin, End = double.PositiveInfinity;
        }

        public readonly string Name;
        public readonly GameObject Instance;
        public readonly PlayableDirector Director;
        public readonly Scene Stage;
        public readonly IReadOnlyList<Sub> Subs;
        /// <summary>Tracks bound by name, and those whose object wasn't found (logged).</summary>
        public int BoundByName { get; private set; }
        public readonly List<string> Unbound = new List<string>();

        readonly List<(GameObject go, bool active)> activeStates = new List<(GameObject, bool)>();
        readonly List<(Transform t, Vector3 p, Quaternion r, Vector3 s)> transforms = new List<(Transform, Vector3, Quaternion, Vector3)>();
        readonly List<(ReflectionProbe probe, float intensity)> probes = new List<(ReflectionProbe, float)>();
        readonly List<ParticleSnapshot> particles = new List<ParticleSnapshot>();
        /// <summary>The bound venue objects' scripts (the snow's wind zone), as JSON, for an AnimationTrack's field curves.</summary>
        readonly List<(MonoBehaviour script, string json)> scripts = new List<(MonoBehaviour, string)>();
        readonly List<Component> added = new List<Component>();
        readonly Dictionary<string, GameObject> found = new Dictionary<string, GameObject>();
        bool disposed;

        SongTimeline(string name, GameObject instance, Scene stage)
        {
            Name = name;
            Instance = instance;
            Stage = stage;
            var directors = instance.GetComponentsInChildren<PlayableDirector>(true);
            foreach (var d in directors)
            {
                d.playOnAwake = false;
                d.timeUpdateMode = DirectorUpdateMode.Manual;
                d.extrapolationMode = DirectorWrapMode.None;
            }
            Director = directors.FirstOrDefault(d => d.name == "Root") ?? directors.FirstOrDefault(d => d.transform.parent == instance.transform);
            if (Director == null || !(Director.playableAsset is TimelineAsset root)) throw new InvalidOperationException($"{name}: no Root timeline");
            var subs = new List<Sub> { new Sub { Director = Director, Asset = root, Offset = 0, Begin = 0 } };
            foreach (var track in root.GetOutputTracks().OfType<ControlTrack>())
            {
                if (track.muted) continue;
                foreach (var clip in track.GetClips())
                {
                    if (!(clip.asset is ControlPlayableAsset control)) continue;
                    var go = control.sourceGameObject.Resolve(Director);
                    var sub = go ? go.GetComponent<PlayableDirector>() : null;
                    if (sub == null || !(sub.playableAsset is TimelineAsset asset)) continue;
                    subs.Add(new Sub { Director = sub, Asset = asset, Offset = clip.start - clip.clipIn, Begin = clip.start, End = clip.end });
                }
            }
            Subs = subs;
            foreach (var d in directors) Bind(d);
            // the cameras and audio of the prefab: the session's camera shows the shot, the show's own audio plays
            foreach (var c in instance.GetComponentsInChildren<Camera>(true)) c.enabled = false;
            foreach (var a in instance.GetComponentsInChildren<AudioSource>(true)) a.enabled = false;
            foreach (var l in instance.GetComponentsInChildren<AudioListener>(true)) l.enabled = false;
        }

        /// <summary>Load a timeline's bundles and its prefab into the stage scene (stopped, at time 0 until evaluated).</summary>
        public static IEnumerator Load(string name, Scene stage, Action<SongTimeline, Exception> done)
        {
            AssetBundle bundle = null;
            yield return BundleStore.LoadGroup(name, b => bundle = b);
            GameObject prefab = bundle ? bundle.GetAllAssetNames().Select(p => bundle.LoadAsset<GameObject>(p)).FirstOrDefault(g => g) : null;
            if (!prefab)
            {
                BundleStore.Release(name);
                done(null, new System.IO.IOException($"{name} didn't load (run tools/make_manifest.py?)"));
                yield break;
            }
            SongTimeline result = null;
            Exception error = null;
            var holder = new GameObject(name + " (loading)");
            holder.SetActive(false);
            try
            {
                var go = Object.Instantiate(prefab, holder.transform, false);
                go.name = name;
                // inactive while bound, so nothing in it wakes before its time is set
                result = new SongTimeline(name, go, stage);
                go.transform.SetParent(null, false);
                if (stage.IsValid() && stage.isLoaded) SceneManager.MoveGameObjectToScene(go, stage);
                // at its time 0 at once, so what its tracks keep off (the snow's emitters, the screens) never shows for a frame
                result.Evaluate(0);
            }
            catch (Exception e)
            {
                error = e;
                BundleStore.Release(name);
            }
            Object.Destroy(holder);
            done(result, error);
        }

        /// <summary>
        /// The object at a scene path, as the game binds a track named after it: under the timeline's prefab first, then
        /// the stage scene's roots (inactive ones too), or null.
        /// </summary>
        public GameObject Find(string path)
        {
            if (string.IsNullOrEmpty(path)) return null;
            if (found.TryGetValue(path, out var hit)) return hit;
            GameObject go = null;
            var t = Instance.transform.Find(path);
            if (t) go = t.gameObject;
            else if (Stage.IsValid() && Stage.isLoaded)
            {
                int slash = path.IndexOf('/');
                string head = slash < 0 ? path : path.Substring(0, slash);
                foreach (var r in Stage.GetRootGameObjects())
                {
                    if (r.name != head) continue;
                    if (slash < 0) { go = r; break; }
                    var c = r.transform.Find(path.Substring(slash + 1));
                    if (c) { go = c.gameObject; break; }
                }
            }
            found[path] = go;
            return go;
        }

        /// <summary>Whether an object belongs to the timeline's own prefab (gone with it), not the venue.</summary>
        public bool Owns(GameObject go) => go && go.transform.IsChildOf(Instance.transform);

        void Bind(PlayableDirector director)
        {
            if (!(director.playableAsset is TimelineAsset asset)) return;
            foreach (var track in asset.GetOutputTracks())
            {
                if (track.muted || director.GetGenericBinding(track) != null) continue;
                if (!(track is ActivationTrack) && !(track is AnimationTrack)) continue;
                var go = Find(track.name);
                if (go == null)
                {
                    Unbound.Add($"{director.name}: {track.GetType().Name} '{track.name}'");
                    continue;
                }
                if (!Owns(go)) Remember(go);
                Object target = go;
                if (track is AnimationTrack)
                {
                    var animator = go.GetComponent<Animator>();
                    if (animator == null)
                    {
                        animator = go.AddComponent<Animator>();
                        if (!Owns(go)) added.Add(animator);
                    }
                    target = animator;
                }
                director.SetGenericBinding(track, target);
                BoundByName++;
            }
        }

        /// <summary>What a venue object's tracks may change, to put back on Dispose.</summary>
        void Remember(GameObject go)
        {
            if (activeStates.Any(a => a.go == go)) return;
            activeStates.Add((go, go.activeSelf));
            var t = go.transform;
            transforms.Add((t, t.localPosition, t.localRotation, t.localScale));
            foreach (var p in go.GetComponentsInChildren<ReflectionProbe>(true)) probes.Add((p, p.intensity));
            foreach (var ps in go.GetComponentsInChildren<ParticleSystem>(true)) particles.Add(new ParticleSnapshot(ps));
            foreach (var mb in go.GetComponents<MonoBehaviour>()) if (mb) scripts.Add((mb, JsonUtility.ToJson(mb)));
        }

        /// <summary>Every unmuted track of a type in the sub-timelines, with its sub-timeline, in track order.</summary>
        public IEnumerable<(Sub sub, T track)> Tracks<T>() where T : TrackAsset
        {
            foreach (var sub in Subs)
                foreach (var track in sub.Asset.GetOutputTracks())
                    if (track is T t && !track.muted && !ParentMuted(track)) yield return (sub, t);
        }

        static bool ParentMuted(TrackAsset track)
        {
            for (var p = track.parent as TrackAsset; p != null; p = p.parent as TrackAsset)
                if (p.muted) return true;
            return false;
        }

        /// <summary>The Root at time t (seconds from the segment's start): the native tracks evaluated.</summary>
        public void Evaluate(double t)
        {
            if (disposed) return;
            Director.time = Math.Max(0, t);
            Director.Evaluate();
        }

        /// <summary>Stop it, put back the venue, free the prefab and its bundles.</summary>
        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            foreach (var d in Instance ? Instance.GetComponentsInChildren<PlayableDirector>(true) : Array.Empty<PlayableDirector>())
                if (d.playableGraph.IsValid()) d.Stop();
            foreach (var c in added) if (c) Object.DestroyImmediate(c);
            added.Clear();
            foreach (var (go, active) in activeStates) if (go && go.activeSelf != active) go.SetActive(active);
            foreach (var (t, p, r, s) in transforms) if (t) Restore(t, p, r, s);
            foreach (var (probe, intensity) in probes) if (probe) probe.intensity = intensity;
            foreach (var ps in particles) ps.Restore();
            foreach (var (script, json) in scripts) if (script && JsonUtility.ToJson(script) != json) JsonUtility.FromJsonOverwrite(json, script);
            // (destroyed now, not at the frame's end: releasing the bundles unloads what the prefab is made of)
            if (Instance) Object.DestroyImmediate(Instance);
            BundleStore.Release(Name);
        }

        /// <summary>
        /// A transform back to its own values, written only where they differ bit for bit (setting a rotation normalizes it,
        /// which can move its last bit).
        /// </summary>
        internal static void Restore(Transform t, Vector3 p, Quaternion r, Vector3 s)
        {
            if (!Same(t.localPosition, p)) t.localPosition = p;
            var q = t.localRotation;
            if (!(Same(q.x, r.x) && Same(q.y, r.y) && Same(q.z, r.z) && Same(q.w, r.w))) t.localRotation = r;
            if (!Same(t.localScale, s)) t.localScale = s;
        }

        static bool Same(float a, float b) => BitConverter.SingleToInt32Bits(a) == BitConverter.SingleToInt32Bits(b);
        static bool Same(Vector3 a, Vector3 b) => Same(a.x, b.x) && Same(a.y, b.y) && Same(a.z, b.z);

        /// <summary>The snow's module values the venue tracks animate (export_live_lighting.py's PARTICLE_PROPS).</summary>
        sealed class ParticleSnapshot
        {
            readonly ParticleSystem ps;
            readonly ParticleSystem.MinMaxCurve rate, lifetime, gravity, noise, speed;
            readonly Vector3 shapePosition;
            readonly bool playing;

            public ParticleSnapshot(ParticleSystem ps)
            {
                this.ps = ps;
                rate = ps.emission.rateOverTime;
                lifetime = ps.main.startLifetime;
                gravity = ps.main.gravityModifier;
                noise = ps.noise.strength;
                speed = ps.velocityOverLifetime.speedModifier;
                shapePosition = ps.shape.position;
                playing = ps.isPlaying;
            }

            public void Restore()
            {
                if (!ps) return;
                var e = ps.emission; e.rateOverTime = rate;
                var m = ps.main; m.startLifetime = lifetime; m.gravityModifier = gravity;
                var n = ps.noise; n.strength = noise;
                var v = ps.velocityOverLifetime; v.speedModifier = speed;
                var s = ps.shape; s.position = shapePosition;
                if (playing && !ps.isPlaying) ps.Play();
            }
        }
    }
}
