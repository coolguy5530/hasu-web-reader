using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// A minigame's place (M10, #36): what CampusBootstrap knows of each, so it treats them all alike, and what they share.
    /// A place of kind Minigame (CampusPlaces) is a scene of its own that the game builds in (Load, by its place id in
    /// Games), starts once she's there (Begin: she's held, the game takes the keys), and tidies before the scene goes
    /// (Cleanup: her hand props, her motion, the camera); the bundles it loaded go after the scene (Release). Esc leaves
    /// it, for the disc that led there (CampusBootstrap.LeaveGame).
    /// </summary>
    public abstract class CampusMinigame : MonoBehaviour
    {
        /// <summary>Each minigame's place id and how to build it.</summary>
        static readonly Dictionary<string, Func<CampusBootstrap, Action<CampusMinigame>, IEnumerator>> Games =
            new Dictionary<string, Func<CampusBootstrap, Action<CampusMinigame>, IEnumerator>>
            {
                [TeaParty.PlaceId] = (boot, ready) => Build<TeaParty>("Tea party", boot, ready),
                [BoxParty.PlaceId] = (boot, ready) => Build<BoxParty>("Boxes", boot, ready),
                [FishParty.PlaceId] = (boot, ready) => Build<FishParty>("Fishing", boot, ready),
                [RaftParty.PlaceId] = (boot, ready) => Build<RaftParty>("Rafting", boot, ready),
            };

        /// <summary>What the place loaded (each once per load; Release lets them go). One minigame is loaded at a time.</summary>
        static readonly List<string> Loaded = new List<string>();

        protected CampusBootstrap boot;
        bool menuWas;
        /// <summary>The walk's camera as it was before the game took it (RestoreCamera puts it back).</summary>
        protected Camera cam;
        (float pitch, float distance, CameraClearFlags clear, Color background, float fov, bool follow)? cameraWas;

        /// <summary>Whether a round is under way (or its result is shown).</summary>
        public abstract bool Running { get; }
        /// <summary>Its HUD while it runs (MinigameHud), or null.</summary>
        public abstract MinigameHud Hud { get; }
        /// <summary>Build the place in the active scene (its set, its cast); false if it can't be.</summary>
        protected abstract IEnumerator Build(Action<bool> done);
        public abstract void Begin();
        public abstract void Cleanup();

        /// <summary>Build a minigame's place by its place id in the active scene; null if it has none or it failed.</summary>
        public static IEnumerator Load(string placeId, CampusBootstrap boot, Action<CampusMinigame> ready) =>
            Games.TryGetValue(placeId, out var build) ? build(boot, ready) : Nothing(ready);

        static IEnumerator Nothing(Action<CampusMinigame> ready)
        {
            ready(null);
            yield break;
        }

        static IEnumerator Build<T>(string name, CampusBootstrap boot, Action<CampusMinigame> ready) where T : CampusMinigame
        {
            var game = new GameObject(name).AddComponent<T>();
            game.boot = boot;
            bool ok = false;
            yield return game.Build(b => ok = b);
            if (!ok) { Destroy(game.gameObject); game = null; }
            ready(game);
        }

        /// <summary>Let the minigame's bundles go (its scene gone).</summary>
        public static void Release()
        {
            foreach (var n in Loaded) BundleStore.Release(n);
            Loaded.Clear();
        }

        protected static IEnumerator LoadGroup(string name, Action<AssetBundle> done)
        {
            Loaded.Add(name);
            yield return BundleStore.LoadGroup(name, done);
        }

        /// <summary>A prop's prefab from its bundle (its own name, else the first), loaded once per group by LoadGroup.</summary>
        protected static IEnumerator LoadProp(string id, Dictionary<string, GameObject> into)
        {
            AssetBundle b = null;
            yield return LoadGroup(id, x => b = x);
            into[id] = b == null ? null : b.LoadAsset<GameObject>(id) ?? b.LoadAllAssets<GameObject>().FirstOrDefault();
            if (into[id] == null) Debug.LogWarning($"[campus] {id} didn't load (run tools/make_manifest.py again?)");
        }

        /// <summary>A story motion's @a and @l from its bundle; false (logged) if it has neither.</summary>
        protected static IEnumerator LoadMotion(string motion, Dictionary<string, (AnimationClip a, AnimationClip l)> into, Action<bool> done)
        {
            AssetBundle b = null;
            yield return LoadGroup(motion, x => b = x);
            string c = motion.Replace("mot_", "m_");
            into[motion] = (CampusMember.Clip(b, c + "@a"), CampusMember.Clip(b, c + "@l"));
            bool ok = into[motion].a != null || into[motion].l != null;
            if (!ok) Debug.LogError($"[campus] {motion} didn't load (run tools/make_manifest.py again?)");
            done(ok);
        }

        /// <summary>A member of the cast in her campus costume (its bundles let go with the place's), or null.</summary>
        protected IEnumerator Cast(int cid, Action<GameObject> done)
        {
            var costume = CampusBootstrap.CostumeOf(cid);
            if (!BundleStore.Has(costume)) { done(null); yield break; }
            Loaded.Add(costume);
            GameObject go = null;
            yield return boot.Spawn(costume, g => go = g);
            if (go != null) go.transform.SetParent(transform, true);
            done(go);
        }

        /// <summary>The story's light (StoryScene.directionalLight: white, intensity 1; story-reader.md), as a scene has it.</summary>
        protected Light StoryLight()
        {
            var sun = new GameObject("Story light").AddComponent<Light>();
            sun.transform.SetParent(transform, false);
            sun.type = LightType.Directional;
            sun.intensity = 1;
            sun.color = Color.white;
            return sun;
        }

        /// <summary>
        /// Whether the game's keys are off this frame: while a list or the member menu is open, or she's moving, and on the
        /// frame one closes (its Esc or Enter was its own).
        /// </summary>
        protected bool KeysBlocked()
        {
            bool menu = (boot.Menu != null && boot.Menu.Open) || boot.Hud.MenuOpen || boot.Busy;
            bool blocked = menu || menuWas;
            menuWas = menu;
            return blocked;
        }

        /// <summary>
        /// The walk's camera for the game: following her at a pitch and distance, or held still (follow false) for the
        /// game to place; cleared to a colour. Kept as it was, for RestoreCamera.
        /// </summary>
        protected void TakeCamera(bool follow, float pitch, float distance, Color background)
        {
            cam = boot.Follow.GetComponent<Camera>();
            cameraWas ??= (boot.Follow.pitch, boot.Follow.distance, cam.clearFlags, cam.backgroundColor, cam.fieldOfView, boot.Follow.enabled);
            boot.Follow.enabled = follow;
            if (follow) (boot.Follow.pitch, boot.Follow.distance) = (pitch, distance);
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = background;
        }

        /// <summary>The walk's camera as it was before TakeCamera.</summary>
        protected void RestoreCamera()
        {
            if (cameraWas is var w && w != null && cam != null && boot.Follow != null)
            {
                (boot.Follow.pitch, boot.Follow.distance, boot.Follow.enabled) = (w.Value.pitch, w.Value.distance, true);
                (cam.clearFlags, cam.backgroundColor, cam.fieldOfView) = (w.Value.clear, w.Value.background, w.Value.fov);
            }
            else if (boot.Follow != null) boot.Follow.enabled = true;
            cameraWas = null;
        }

        protected static float Bearing(Vector3 from, Vector3 to) => Mathf.Atan2(to.x - from.x, to.z - from.z) * Mathf.Rad2Deg;

        /// <summary>
        /// A round's score against the best kept under `key` (PlayerPrefs): the best now (int.MaxValue for none yet, when
        /// lower is better), and whether this is it.
        /// </summary>
        protected static (int best, bool isNew) SaveBest(string key, int score, bool lowerIsBetter = false)
        {
            int best = PlayerPrefs.GetInt(key, lowerIsBetter ? int.MaxValue : 0);
            if (lowerIsBetter ? score >= best : score <= best) return (best, false);
            PlayerPrefs.SetInt(key, score);
            PlayerPrefs.Save();
            return (score, true);
        }
    }
}
