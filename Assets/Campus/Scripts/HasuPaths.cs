using System;
using System.IO;

namespace HasuCampus
{
    /// <summary>
    /// Where the campus walk finds what it shares with hasu-web-reader (github.com/coolguy5530/hasu-web-reader): its main
    /// checkout (HASU_WEB_READER, else ~/github/hasu-web-reader: the game dump, the bundle index, the asset store) and
    /// the campus walk's data (npcs.json and the per-player npcs-&lt;cid&gt;.json: HASU_CAMPUS_DATA, else this repo's own
    /// data/campus, made by tools/make_campus_npcs.py).
    /// </summary>
    public static class HasuPaths
    {
        /// <summary>This project's folder, read once on the main thread at start (Application.dataPath can't be read off it).</summary>
        static string project = Directory.GetCurrentDirectory();

        [UnityEngine.RuntimeInitializeOnLoadMethod(UnityEngine.RuntimeInitializeLoadType.BeforeSceneLoad)]
        static void Init() => project = Path.GetFullPath(Path.Combine(UnityEngine.Application.dataPath, ".."));

        public static string Checkout =>
            Environment.GetEnvironmentVariable("HASU_WEB_READER")
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "github", "hasu-web-reader");

        /// <summary>HASU_CAMPUS_DATA, else this repo's data/campus (editor runs: a player build has no project folder).</summary>
        public static string CampusData =>
            Environment.GetEnvironmentVariable("HASU_CAMPUS_DATA") ?? Path.Combine(project, "data", "campus");

        /// <summary>A local recording or folder of shots takes precedence over the private
        /// copy shared by the walk's worktrees on this machine.</summary>
        internal static string PerformanceMedia(string name)
        {
            var local = Path.Combine(project, "Local", name);
            if (File.Exists(local) || Directory.Exists(local)) return local;
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                ".cache", "hasu-campus", name);
        }
    }
}
