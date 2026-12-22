using System.IO;
using UnityEngine;
using UnityEngine.Rendering;

namespace HasuCampus
{
    /// <summary>
    /// The campus's collider. Stage 38 ships without colliders, and its meshes come out of the game's bundles unreadable
    /// to scripts (91 of them, 2026-12-22), so the collision mesh is made from our own export of the same scene, cut
    /// down as the browser's floor is (tools/make_collision.py → Local/campus_collision.bin, git-ignored). It's in
    /// glTF space: x is mirrored here, and every triangle gets both sides.
    /// </summary>
    public static class CampusColliders
    {
        public static string FilePath => Path.Combine(Application.dataPath, "..", "Local", "campus_collision.bin");

        public static GameObject Load(out string report)
        {
            if (!File.Exists(FilePath))
            {
                report = $"no collision mesh: run tools/make_collision.py ({FilePath})";
                return null;
            }
            using var r = new BinaryReader(File.OpenRead(FilePath));
            int nv = (int)r.ReadUInt32(), ni = (int)r.ReadUInt32();
            var verts = new Vector3[nv];
            for (int i = 0; i < nv; i++) verts[i] = new Vector3(-r.ReadSingle(), r.ReadSingle(), r.ReadSingle());
            // both sides of every triangle: PhysX collides with a triangle's front only, and the campus has single planes
            // drawn from both sides (the gate road's hedge: crossed cards, which the browser's rays meet from either side)
            var tris = new int[ni * 2];
            for (int i = 0; i < ni; i += 3)
            {
                int a = (int)r.ReadUInt32(), b = (int)r.ReadUInt32(), c = (int)r.ReadUInt32();
                // mirrored, so each triangle's winding turned round; then its back
                tris[i] = a; tris[i + 1] = c; tris[i + 2] = b;
                tris[ni + i] = a; tris[ni + i + 1] = b; tris[ni + i + 2] = c;
            }
            var mesh = new Mesh { name = "campus collision", indexFormat = IndexFormat.UInt32 };
            mesh.vertices = verts;
            mesh.triangles = tris;
            var go = new GameObject("Campus collision");
            go.AddComponent<MeshCollider>().sharedMesh = mesh;
            report = $"collision: {nv} vertices, {ni / 3} triangles";
            return go;
        }
    }
}
