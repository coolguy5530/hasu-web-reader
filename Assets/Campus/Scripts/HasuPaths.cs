using System;
using System.IO;

namespace HasuCampus
{
    /// <summary>
    /// Where the campus walk finds what it shares with hasu-web-reader (github.com/coolguy5530/hasu-web-reader): its main
    /// checkout (HASU_WEB_READER, else ~/github/hasu-web-reader: the game dump, the bundle index, the asset store) and
    /// the campus walk's data (npcs.json and the per-player npcs-&lt;cid&gt;.json: HASU_CAMPUS_DATA, else this repo's own
    /// data/campus, made by tools/make_campus_npcs.py).
    ///
    /// A player build (the Mac app, README "Building the Mac app") has no project folder, checkout or cache: it reads
    /// copies of the pieces it uses from its StreamingAssets, laid out as on this machine (tools/package_mac.py):
    /// project/ (Local/, data/campus, the manifest), hasu-web-reader/ and cache/. It ignores the environment.
    /// </summary>
    public static class HasuPaths
    {
#if UNITY_EDITOR
        public static readonly bool Packaged = false;
#else
        public static readonly bool Packaged = true;
#endif

        /// <summary>This project's folder, read once on the main thread at start (Application.dataPath can't be read off it).</summary>
        static string project = Directory.GetCurrentDirectory();
        /// <summary>A player's StreamingAssets, and a folder it may write to.</summary>
        static string packed = "", writable = "";

        [UnityEngine.RuntimeInitializeOnLoadMethod(UnityEngine.RuntimeInitializeLoadType.BeforeSceneLoad)]
        static void Init()
        {
            packed = UnityEngine.Application.streamingAssetsPath;
            writable = UnityEngine.Application.persistentDataPath;
            project = Packaged ? Path.Combine(packed, "project")
                : Path.GetFullPath(Path.Combine(UnityEngine.Application.dataPath, ".."));
        }

        /// <summary>This project's folder (a player: its copy in StreamingAssets).</summary>
        public static string Project => project;

        /// <summary>A file in the project's git-ignored Local/ (the setup tools' output, README "Setting up").</summary>
        public static string Local(params string[] parts) => Path.Combine(project, "Local", Path.Combine(parts));

        /// <summary>A path a player's manifest names relative to its StreamingAssets, made whole; others as they are.</summary>
        public static string Unpack(string path) => Path.IsPathRooted(path) ? path : Path.Combine(packed, path);

        /// <summary>Where a player writes what the editor writes to out/ (its pictures and logs).</summary>
        public static string Writable => writable;

        public static string Checkout =>
            Packaged ? Path.Combine(packed, "hasu-web-reader")
            : Environment.GetEnvironmentVariable("HASU_WEB_READER")
              ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "github", "hasu-web-reader");

        /// <summary>HASU_CAMPUS_DATA, else this repo's data/campus.</summary>
        public static string CampusData =>
            (Packaged ? null : Environment.GetEnvironmentVariable("HASU_CAMPUS_DATA")) ?? Path.Combine(project, "data", "campus");

        /// <summary>The private copies shared by the walk's worktrees on this machine (a player: its own copy).</summary>
        static string Cache => Packaged ? Path.Combine(packed, "cache")
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".cache", "hasu-campus");

        /// <summary>A local recording or folder of shots takes precedence over the private
        /// copy shared by the walk's worktrees on this machine.</summary>
        internal static string PerformanceMedia(string name)
        {
            var local = Local(name);
            if (File.Exists(local) || Directory.Exists(local)) return local;
            return Path.Combine(Cache, name);
        }
    }
}
