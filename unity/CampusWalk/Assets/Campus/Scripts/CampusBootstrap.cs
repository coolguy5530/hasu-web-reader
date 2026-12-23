using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace HasuCampus
{
    /// <summary>
    /// The campus walk in Unity (docs/campus-roadmap.md M12): stage 38 as the game ships it, the member you walk (Kaho
    /// in her winter uniform with loafers by default), and The Buds' members standing where the browser's version puts
    /// them (public/data/campus/npcs.json). WASD or the arrow keys move her relative to the camera, Shift walks (keys
    /// run), a mouse drag turns the view, the wheel zooms.
    ///
    /// Space: the browser's stage space is glTF's (x mirrored), so a point (x, y, z) there is (−x, y, z) here and a
    /// facing of `yaw` degrees there is −yaw here.
    /// </summary>
    public class CampusBootstrap : MonoBehaviour
    {
        public string playerCostume = "3d_costume_1006103101";
        /// <summary>Where you start: on the road in from the main gate, beside its hedge, facing the school (CampusGame.tsx START).</summary>
        public Vector3 start = new Vector3(-4f, -1.22f, 30f);
        public float startYaw = 180f;
        public bool spawnMembers = true;

        public enum State { Loading, Ready, Failed }
        public State state = State.Loading;
        public CampusMember Player { get; private set; }
        public readonly List<CampusMember> Members = new List<CampusMember>();
        public FollowCamera Follow { get; private set; }

        /// <summary>Movement asked for by a test instead of the keys (x right, y forward, 0-1), and whether it runs.</summary>
        public static Vector2? VirtualStick;
        public static bool VirtualRun;

        const string Standing = "mot_00_00010"; // 通常立ち

        IEnumerator Start()
        {
            AssetBundle stage = null;
            yield return BundleStore.LoadGroup("3d_stage_38", b => stage = b);
            if (stage == null) { Fail("stage 38 didn't load"); yield break; }
            var path = stage.GetAllScenePaths()[0];
            var op = SceneManager.LoadSceneAsync(path, LoadSceneMode.Additive);
            while (!op.isDone) yield return null;
            var scene = SceneManager.GetSceneByPath(path);
            SceneManager.SetActiveScene(scene); // its lighting and render settings
            foreach (var c in scene.GetRootGameObjects().SelectMany(r => r.GetComponentsInChildren<Camera>(true))) c.gameObject.SetActive(false);
            if (CampusColliders.Load(out var report) == null) { Fail(report); yield break; }
            Debug.Log("[campus] " + report);
            StandInSky(scene);

            // the gaits and the standing motion
            AssetBundle standing = null, walkB = null, runB = null;
            yield return BundleStore.LoadGroup(Standing, b => standing = b);
            yield return BundleStore.LoadGroup(CampusMember.Walk.motion, b => walkB = b);
            yield return BundleStore.LoadGroup(CampusMember.Run.motion, b => runB = b);
            var idle = CampusMember.Clip(standing, "m_00_00010@l");
            var breathing = CampusMember.Clip(standing, "m_breathing@l");
            var walkClip = CampusMember.Clip(walkB, CampusMember.Walk.clip);
            var runClip = CampusMember.Clip(runB, CampusMember.Run.clip);
            if (idle == null || walkClip == null) { Fail("the standing motion or the walk didn't load"); yield break; }

            // her
            GameObject me = null;
            yield return Spawn(playerCostume, g => me = g);
            if (me == null) { Fail($"{playerCostume} didn't load"); yield break; }
            Player = me.AddComponent<CampusMember>();
            Player.Init(playerCostume, idle, breathing,
                new CampusMember.Stride { clip = walkClip, from = CampusMember.Walk.from, to = CampusMember.Walk.to },
                runClip ? new CampusMember.Stride { clip = runClip, from = CampusMember.Run.from, to = CampusMember.Run.to } : (CampusMember.Stride?)null,
                moves: true);
            Player.PlaceAt(Floor(start), startYaw);
            var cam = Camera.main != null ? Camera.main : new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
            cam.nearClipPlane = 0.05f;
            cam.farClipPlane = 1500f;
            cam.fieldOfView = 45f;
            Follow = cam.gameObject.GetComponent<FollowCamera>();
            if (Follow == null) Follow = cam.gameObject.AddComponent<FollowCamera>(); // (not ??: Unity's missing components aren't C# null)
            Follow.target = me.transform;
            Follow.yaw = startYaw;

            if (spawnMembers) yield return SpawnMembers(breathing);
            state = State.Ready;
            Debug.Log($"[campus] ready: {Members.Count} members");
        }

        /// <summary>The browser's members (npcs.json): each in her uniform, in her standing motion, at her spot.</summary>
        IEnumerator SpawnMembers(AnimationClip breathing)
        {
            var file = Path.Combine(Application.dataPath, "..", "..", "..", "public", "data", "campus", "npcs.json");
            if (!File.Exists(file)) { Debug.LogWarning($"[campus] no {file}"); yield break; }
            var data = JObject.Parse(File.ReadAllText(file));
            int me = CharacterOf(playerCostume);
            foreach (var n in data["npcs"])
            {
                int cid = (int)n["cid"];
                if (cid == me) continue;
                var at = n["at"].Select(v => (float)v).ToArray();
                AssetBundle motion = null;
                yield return BundleStore.LoadGroup((string)n["idle"], b => motion = b);
                var idle = CampusMember.Clip(motion, ((string)n["idle"]).Replace("mot_", "m_") + "@l");
                if (idle == null) { yield return BundleStore.LoadGroup(Standing, b => motion = b); idle = CampusMember.Clip(motion, "m_00_00010@l"); }
                GameObject go = null;
                yield return Spawn(CostumeOf(cid), g => go = g);
                if (go == null) continue;
                var m = go.AddComponent<CampusMember>();
                m.Init(CostumeOf(cid), idle, breathing, null, null, moves: false);
                m.PlaceAt(OpenSpot(new Vector3(-at[0], at[1], at[2])), -(float)n["yaw"]);
                go.name = (string)n["name"];
                Members.Add(m);
            }
        }

        /// <summary>A costume's prefab, made.</summary>
        IEnumerator Spawn(string costume, System.Action<GameObject> done)
        {
            AssetBundle b = null;
            yield return BundleStore.LoadGroup(costume, x => b = x);
            var prefab = b == null ? null : b.GetAllAssetNames().Select(n => b.LoadAsset<GameObject>(n)).FirstOrDefault(g => g != null);
            done(prefab == null ? null : Instantiate(prefab));
        }

        /// <summary>The character of a costume, 3d_costume_&lt;series&gt;&lt;cid&gt;&lt;nn&gt; (wardrobe.ts characterOf), or 0 for another name.</summary>
        public static int CharacterOf(string costume) =>
            costume.Length >= "3d_costume_".Length + 8 && int.TryParse(costume.Substring("3d_costume_".Length + 4, 4), out var cid) ? cid : 0;

        /// <summary>The campus costume of a member: series 1006 (src/campus/npcs.ts campusCostume).</summary>
        public static string CostumeOf(int cid) => $"3d_costume_1006{cid}{(cid == 1021 || cid == 1032 ? "02" : "01")}";

        /// <summary>
        /// The nearest open floor to p within 8 m, at about its height (within a step): room for her to stand 0.6 m
        /// clear each way, not in a flower bed or a hedge (the browser's Ground.openSpotNear), searched in rings 0.5 m
        /// apart; else the floor under p.
        /// </summary>
        static Vector3 OpenSpot(Vector3 p)
        {
            for (float r = 0; r <= 8f; r += 0.5f)
            {
                int n = r == 0 ? 1 : Mathf.CeilToInt(2 * Mathf.PI * r / 0.5f);
                for (int k = 0; k < n; k++)
                {
                    float a = k * 2 * Mathf.PI / n;
                    var q = new Vector3(p.x + r * Mathf.Cos(a), p.y, p.z + r * Mathf.Sin(a));
                    if (!Physics.Raycast(q + Vector3.up * 0.45f, Vector3.down, out var hit, 1.35f, ~0, QueryTriggerInteraction.Ignore)) continue;
                    if (hit.normal.y < 0.7f) continue;
                    var f = hit.point;
                    if (!Physics.CheckCapsule(f + Vector3.up * 0.95f, f + Vector3.up * 1.5f, 0.6f, ~0, QueryTriggerInteraction.Ignore)
                        && !Physics.CheckCapsule(f + Vector3.up * 0.65f, f + Vector3.up * 1.5f, 0.3f, ~0, QueryTriggerInteraction.Ignore))
                        return f;
                }
            }
            return Floor(p);
        }

        /// <summary>
        /// The sky dome's Shader Graph (RS_SkyDomeRepeat_MultiTex) has no compiled variant for this project's renderer
        /// settings (Unity falls back to its magenta error shader: the bundle holds only the variants the game's own
        /// settings used), so for now it's drawn with URP's Unlit and its own first texture. A stand-in, not the game's
        /// sky: docs/campus-roadmap.md, M12.
        /// </summary>
        static void StandInSky(Scene scene)
        {
            var unlit = Shader.Find("Universal Render Pipeline/Unlit");
            foreach (var r in scene.GetRootGameObjects().SelectMany(g => g.GetComponentsInChildren<Renderer>(true)))
                foreach (var m in r.sharedMaterials)
                {
                    if (m == null || m.shader == null || !m.shader.name.Contains("SkyDome")) continue;
                    var tex = m.GetTexturePropertyNames().Select(m.GetTexture).FirstOrDefault(t => t != null);
                    m.shader = unlit;
                    if (tex) m.SetTexture("_BaseMap", tex);
                    m.SetColor("_BaseColor", Color.white);
                    Debug.Log($"[campus] sky {r.name}: stand-in Unlit with {(tex ? tex.name : "no texture")}");
                }
        }

        /// <summary>The floor under a point (within 1.5 m above and below), or the point.</summary>
        static Vector3 Floor(Vector3 p) =>
            Physics.Raycast(p + Vector3.up * 1.5f, Vector3.down, out var hit, 3f, ~0, QueryTriggerInteraction.Ignore) ? hit.point : p;

        void Update()
        {
            if (state != State.Ready || Player == null) return;
            Vector2 push;
            bool runs;
            if (VirtualStick is Vector2 v) { push = v; runs = VirtualRun; }
            else
            {
                push = new Vector2(
                    (Input.GetKey(KeyCode.D) || Input.GetKey(KeyCode.RightArrow) ? 1 : 0) - (Input.GetKey(KeyCode.A) || Input.GetKey(KeyCode.LeftArrow) ? 1 : 0),
                    (Input.GetKey(KeyCode.W) || Input.GetKey(KeyCode.UpArrow) ? 1 : 0) - (Input.GetKey(KeyCode.S) || Input.GetKey(KeyCode.DownArrow) ? 1 : 0));
                runs = !(Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift));
            }
            if (push.sqrMagnitude > 0.0025f)
            {
                push = Vector2.ClampMagnitude(push, 1);
                Player.wantYaw = Follow.yaw + Mathf.Atan2(push.x, push.y) * Mathf.Rad2Deg;
                float walk = Player.WalkSpeed > 0 ? Player.WalkSpeed : 0.70f;
                float run = Player.RunSpeed > 0 ? Player.RunSpeed : 1.6f;
                Player.wantSpeed = runs && Player.HasRun ? run : walk * push.magnitude;
            }
            else Player.wantSpeed = 0;
        }

        void Fail(string why)
        {
            state = State.Failed;
            Debug.LogError("[campus] " + why);
        }
    }
}
