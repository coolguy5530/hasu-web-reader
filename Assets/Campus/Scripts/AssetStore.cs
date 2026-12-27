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
        /// <summary>HASU_ASSET_STORE, else the hasu-web-reader checkout's public/assets (HasuPaths.Checkout, as tools/make_manifest.py finds it).</summary>
        public static string Root =>
            (HasuPaths.Packaged ? null : Environment.GetEnvironmentVariable("HASU_ASSET_STORE")) ?? Path.Combine(HasuPaths.Checkout, "public", "assets");
    }
}
