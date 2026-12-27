using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace HasuCampus
{
    /// <summary>
    /// The game's own iOS asset bundles, loaded at run time from the local dump (never part of the project): the
    /// manifest (tools/make_manifest.py → campus_manifest.json, git-ignored) lists each asset's bundle and the bundles
    /// it depends on. The game puts 2 bytes before each bundle's UnityFS header, which the load skips (an offset).
    /// A bundle shared by several assets loads once, and is counted: Release unloads what no loaded asset still uses
    /// (one place at a time: stage 38's 226 bundles go while you're in a room, the costumes' shaders stay).
    /// </summary>
    public static class BundleStore
    {
        [Serializable] class Group { public string name; public string main; public string[] files; }
        [Serializable] class Manifest { public string outDir; public Group[] groups; }

        static Manifest manifest;
        static readonly Dictionary<string, AssetBundle> Loaded = new Dictionary<string, AssetBundle>();
        /// <summary>How many LoadGroup calls not yet released use each bundle file.</summary>
        static readonly Dictionary<string, int> Users = new Dictionary<string, int>();
        /// <summary>
        /// Loads under way. The request, not the coroutine that started it, says when one's done: a coroutine stopped
        /// mid-load (its object destroyed, as a test's teardown does) leaves its load to finish, and the next caller takes it.
        /// </summary>
        static readonly Dictionary<string, AssetBundleCreateRequest> Pending = new Dictionary<string, AssetBundleCreateRequest>();

        /// <summary>The manifest's path: HASU_CAMPUS_MANIFEST, else campus_manifest.json beside Assets/ (HasuPaths.Project).</summary>
        public static string ManifestPath =>
            (HasuPaths.Packaged ? null : Environment.GetEnvironmentVariable("HASU_CAMPUS_MANIFEST"))
            ?? Path.Combine(HasuPaths.Project, "campus_manifest.json");

        static Manifest Load()
        {
            if (manifest != null) return manifest;
            if (!File.Exists(ManifestPath)) throw new FileNotFoundException("no bundle manifest: run tools/make_manifest.py", ManifestPath);
            manifest = JsonUtility.FromJson<Manifest>(File.ReadAllText(ManifestPath));
            // (a player's names its bundles relative to its StreamingAssets, and has no out/ of its own)
            if (HasuPaths.Packaged)
            {
                foreach (var g in manifest.groups)
                {
                    g.main = HasuPaths.Unpack(g.main);
                    for (int i = 0; i < g.files.Length; i++) g.files[i] = HasuPaths.Unpack(g.files[i]);
                }
                manifest.outDir = Path.Combine(HasuPaths.Writable, "out");
            }
            return manifest;
        }

        /// <summary>Where probes write their pictures and logs.</summary>
        public static string OutDir => Load().outDir;

        public static bool Has(string name) => Array.Exists(Load().groups, g => g.name == name);

        /// <summary>How many bundles are loaded now.</summary>
        public static int LoadedCount => Loaded.Count;

        /// <summary>Load an asset's bundles (its own last), then hand over its own bundle; null if any failed.</summary>
        public static IEnumerator LoadGroup(string name, Action<AssetBundle> done, Scene owner = default)
        {
            var g = Array.Find(Load().groups, x => x.name == name);
            if (g == null)
            {
                Debug.LogWarning($"[campus] {name}: not in the bundle manifest");
                done(null);
                yield break;
            }
            // A generated scene may disappear during a load, on failure, or when the walk is
            // destroyed. Give it exactly the references it acquired, including a partial group.
            int acquired = 0;
            void Unloaded(Scene scene)
            {
                if (scene != owner) return;
                SceneManager.sceneUnloaded -= Unloaded;
                Release(g, acquired);
            }
            bool scoped = owner.IsValid();
            if (scoped) SceneManager.sceneUnloaded += Unloaded;
            foreach (var f in g.files)
            {
                if (scoped && !File.Exists(f)) { done(null); yield break; }
                Users[f] = Users.TryGetValue(f, out var n) ? n + 1 : 1;
                acquired++;
                if (Loaded.ContainsKey(f)) continue;
                // (one load per file: Unity refuses a second copy of a bundle, so a load under way is waited for)
                if (!Pending.TryGetValue(f, out var req)) Pending[f] = req = AssetBundle.LoadFromFileAsync(f, 0, PrefixOf(f));
                while (!req.isDone) yield return null;
                if (!Pending.Remove(f)) continue; // (another caller took it)
                if (req.assetBundle == null) Debug.LogWarning($"[campus] bundle failed: {f}");
                else Loaded[f] = req.assetBundle;
            }
            if (scoped && !Array.TrueForAll(g.files, Loaded.ContainsKey)) { done(null); yield break; }
            done(Loaded.TryGetValue(g.main, out var b) ? b : null);
        }

        /// <summary>How many bytes come before the UnityFS header (the game's 2-byte prefix, or none).</summary>
        static ulong PrefixOf(string file)
        {
            var head = new byte[9];
            using (var s = File.OpenRead(file)) s.Read(head, 0, head.Length);
            return Encoding.ASCII.GetString(head, 2, 7) == "UnityFS" ? 2UL : 0UL;
        }

        /// <summary>
        /// Done with an asset loaded by LoadGroup (once per load): its bundles that nothing else loaded uses any more are
        /// unloaded with everything made from them, so destroy its instances first (at least a frame before: Destroy
        /// waits for the frame's end).
        /// </summary>
        public static void Release(string name)
        {
            var g = Array.Find(Load().groups, x => x.name == name);
            if (g != null) Release(g, g.files.Length);
        }

        static void Release(Group g, int count)
        {
            for (int i = 0; i < count; i++)
            {
                var f = g.files[i];
                if (!Users.TryGetValue(f, out var n)) continue;
                if (n > 1) { Users[f] = n - 1; continue; }
                Users.Remove(f);
                if (Loaded.TryGetValue(f, out var b) && b != null) b.Unload(true);
                Loaded.Remove(f);
            }
        }

        public static void UnloadAll()
        {
            foreach (var b in Loaded.Values) if (b != null) b.Unload(true);
            Loaded.Clear();
            Users.Clear();
        }
    }
}
