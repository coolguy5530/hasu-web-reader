using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// The game's own iOS asset bundles, loaded at run time from the local dump (never part of the project): the
    /// manifest (tools/make_manifest.py → campus_manifest.json, git-ignored) lists each asset's bundle and the bundles
    /// it depends on. The game puts 2 bytes before each bundle's UnityFS header, which the load skips (an offset).
    /// A bundle shared by several assets loads once, and an asset's unload frees only the bundles no other loaded asset
    /// needs (one place at a time: stage 38's 226 bundles go while you're in a room, the costumes' shaders stay).
    /// </summary>
    public static class BundleStore
    {
        [Serializable] class Group { public string name; public string main; public string[] files; }
        [Serializable] class Manifest { public string outDir; public Group[] groups; }

        static Manifest manifest;
        static readonly Dictionary<string, AssetBundle> Loaded = new Dictionary<string, AssetBundle>();
        static readonly HashSet<string> Groups = new HashSet<string>();

        /// <summary>The manifest's path: HASU_CAMPUS_MANIFEST, else campus_manifest.json beside Assets/.</summary>
        public static string ManifestPath =>
            Environment.GetEnvironmentVariable("HASU_CAMPUS_MANIFEST") ?? Path.Combine(Application.dataPath, "..", "campus_manifest.json");

        static Manifest Load()
        {
            if (manifest != null) return manifest;
            if (!File.Exists(ManifestPath)) throw new FileNotFoundException("no bundle manifest: run tools/make_manifest.py", ManifestPath);
            return manifest = JsonUtility.FromJson<Manifest>(File.ReadAllText(ManifestPath));
        }

        /// <summary>Where probes write their pictures and logs.</summary>
        public static string OutDir => Load().outDir;

        public static bool Has(string name) => Array.Exists(Load().groups, g => g.name == name);

        /// <summary>How many bundles are loaded now.</summary>
        public static int LoadedCount => Loaded.Count;

        /// <summary>Load an asset's bundles (its own last), then hand over its own bundle; null if any failed.</summary>
        public static IEnumerator LoadGroup(string name, Action<AssetBundle> done)
        {
            var g = Array.Find(Load().groups, x => x.name == name);
            if (g == null)
            {
                Debug.LogWarning($"[campus] {name}: not in the bundle manifest");
                done(null);
                yield break;
            }
            Groups.Add(name);
            foreach (var f in g.files)
            {
                if (Loaded.ContainsKey(f)) continue;
                var req = AssetBundle.LoadFromFileAsync(f, 0, PrefixOf(f));
                yield return req;
                if (req.assetBundle == null) Debug.LogWarning($"[campus] bundle failed: {f}");
                else Loaded[f] = req.assetBundle;
            }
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
        /// Unload an asset's bundles that no other loaded asset lists, with everything loaded from them (a scene must be
        /// unloaded first, and nothing made from it left).
        /// </summary>
        public static void UnloadGroup(string name)
        {
            if (!Groups.Remove(name)) return;
            var keep = new HashSet<string>();
            foreach (var other in Groups) keep.UnionWith(Array.Find(Load().groups, x => x.name == other).files);
            foreach (var f in Array.Find(Load().groups, x => x.name == name).files)
            {
                if (keep.Contains(f) || !Loaded.TryGetValue(f, out var b)) continue;
                if (b != null) b.Unload(true);
                Loaded.Remove(f);
            }
        }

        public static void UnloadAll()
        {
            foreach (var b in Loaded.Values) if (b != null) b.Unload(true);
            Loaded.Clear();
            Groups.Clear();
        }
    }
}
