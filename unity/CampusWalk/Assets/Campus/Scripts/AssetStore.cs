using System;
using System.IO;

namespace HasuCampus
{
    /// <summary>
    /// The shared local store of our exports (the bucket's layout; CLAUDE.md "Work from local copies of the bucket"): the
    /// main checkout's public/assets, git-ignored, read at run time and never copied into the project.
    /// </summary>
    public static class AssetStore
    {
        /// <summary>HASU_ASSET_STORE, else ~/github/hasu-web-reader/public/assets (where tools/make_manifest.py finds the main checkout).</summary>
        public static string Root =>
            Environment.GetEnvironmentVariable("HASU_ASSET_STORE")
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "github", "hasu-web-reader", "public", "assets");
    }
}
