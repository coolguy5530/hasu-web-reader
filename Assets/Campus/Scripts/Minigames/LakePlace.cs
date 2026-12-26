using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// 蓮ノ湖, its shores, reeds and the lakeside's pier, from the private backup of the 蓮を散歩 mirror (tools/make_lake.py →
    /// Local/lake.bin, git-ignored; never committed). Not the game's: the game has the lake only as 2D story backgrounds,
    /// so by the user's source order (CLAUDE.md) it comes from the mirror (docs/data-not-from-the-dump.md, "outside the
    /// game"). In Unity's space, beyond stage 38's track (x 100 to 305, z −265 to −40). Drawn with each vertex's colour (the
    /// site's lake material's `tone`) under the scene's light, by URP's Particles/Simple Lit, the water and the trees
    /// tinted by the colours the site's shaders give them (WaterBed, Leaves); its shaders themselves (procedural stone,
    /// leaves and water bed) aren't ported. Ground meshes get colliders, for her feet on the pier.
    /// </summary>
    public static class LakePlace
    {
        public static string PathOf => Path.Combine(Application.dataPath, "..", "Local", "lake.bin");
        /// <summary>The lake's surface (its water mesh, flat at this height).</summary>
        public const float WaterY = -19.4f;

        /// <summary>The site's daylight (its m3 material's uniforms), mirrored into Unity's space: sun direction and colour, sky, horizon.</summary>
        public static readonly Vector3 SunDir = new Vector3(0.5618f, 0.7249f, 0.3987f);
        public static readonly Color Sun = new Color(0.86f, 0.8f, 0.66f), Sky = new Color(0.325f, 0.426f, 0.57f), Horizon = new Color(0.694f, 0.855f, 0.956f);
        /// <summary>
        /// The colours the site's shaders give what its vertex colours don't: the water's bed (its m3 shader's `bed`, the
        /// deep teal it shades the lake from) and the trees' leaves (its leaf shader's greens, between dark and light).
        /// They tint those meshes' vertex colours, which are a near-white blue and a grey.
        /// </summary>
        public static readonly Color WaterBed = new Color(0.060f, 0.205f, 0.255f) * 2.2f, Leaves = Color.Lerp(new Color(0.085f, 0.255f, 0.030f), new Color(0.270f, 0.520f, 0.070f), 0.5f) * 2.2f;

        public sealed class Built
        {
            public GameObject root;
            public readonly List<Mesh> meshes = new List<Mesh>();
            public Material ground, water, leaves;
            public void Destroy()
            {
                foreach (var m in meshes) Object.Destroy(m);
                if (ground != null) Object.Destroy(ground);
                if (water != null) Object.Destroy(water);
                if (leaves != null) Object.Destroy(leaves);
                if (root != null) Object.Destroy(root);
            }
        }

        /// <summary>The lake built under `parent`, or null (logged) without Local/lake.bin.</summary>
        public static Built Build(Transform parent)
        {
            var path = Path.GetFullPath(PathOf);
            if (!File.Exists(path)) { Debug.LogWarning($"[campus] no {path}: run tools/make_lake.py"); return null; }
            // (both draw each vertex's colour; the unlit one only if the lit one is missing)
            var shader = Shader.Find("Universal Render Pipeline/Particles/Simple Lit") ?? Shader.Find("Universal Render Pipeline/Particles/Unlit");
            if (shader == null) { Debug.LogWarning("[campus] no URP particles shader for the lake"); return null; }
            var built = new Built { root = new GameObject("Lake (蓮を散歩 mirror)") };
            built.root.transform.SetParent(parent, false);
            built.ground = new Material(shader) { name = "Lake ground" };
            built.water = new Material(shader) { name = "Lake water" };
            built.water.SetColor("_BaseColor", new Color(WaterBed.r, WaterBed.g, WaterBed.b, 1));
            built.leaves = new Material(shader) { name = "Lake leaves" };
            built.leaves.SetColor("_BaseColor", new Color(Leaves.r, Leaves.g, Leaves.b, 1));
            // (the site's lake material draws both sides, side 2: so its faces wind either way)
            foreach (var m in new[] { built.ground, built.water, built.leaves }) m.SetFloat("_Cull", 0);
            try
            {
                Read(path, built);
            }
            catch (System.Exception e)
            {
                // (cut short or another layout: the place fails, as without the file)
                Debug.LogWarning($"[campus] {path} can't be read ({e.Message}): run tools/make_lake.py again");
                built.Destroy();
                return null;
            }
            return built;
        }

        static void Read(string path, Built built)
        {
            using (var r = new BinaryReader(File.OpenRead(path)))
            {
                if (Encoding.ASCII.GetString(r.ReadBytes(4)) != "LAKE") throw new InvalidDataException("not a lake file");
                int count = r.ReadInt32();
                for (int k = 0; k < count; k++)
                {
                    var name = Encoding.UTF8.GetString(r.ReadBytes(r.ReadUInt16()));
                    bool water = r.ReadByte() == 1;
                    int n = r.ReadInt32();
                    var v = new Vector3[n];
                    var nr = new Vector3[n];
                    for (int i = 0; i < n; i++) v[i] = new Vector3(r.ReadSingle(), r.ReadSingle(), r.ReadSingle());
                    for (int i = 0; i < n; i++) nr[i] = new Vector3(r.ReadSingle(), r.ReadSingle(), r.ReadSingle());
                    var c = new Color32[n];
                    for (int i = 0; i < n; i++) c[i] = new Color32(r.ReadByte(), r.ReadByte(), r.ReadByte(), r.ReadByte());
                    int ni = r.ReadInt32();
                    var tris = new int[ni];
                    for (int i = 0; i < ni; i++) tris[i] = (int)r.ReadUInt32();
                    var mesh = new Mesh { name = name, indexFormat = n > 65000 ? UnityEngine.Rendering.IndexFormat.UInt32 : UnityEngine.Rendering.IndexFormat.UInt16 };
                    mesh.vertices = v;
                    mesh.normals = nr;
                    mesh.colors32 = c;
                    mesh.triangles = tris;
                    mesh.RecalculateBounds();
                    built.meshes.Add(mesh);
                    var go = new GameObject(name);
                    go.transform.SetParent(built.root.transform, false);
                    go.AddComponent<MeshFilter>().sharedMesh = mesh;
                    bool trees = name == "forest" || name == "leaf";
                    go.AddComponent<MeshRenderer>().sharedMaterial = water ? built.water : trees ? built.leaves : built.ground;
                    // (her feet on the ground and the pier; not in the water or the trees)
                    if (!water && !trees) go.AddComponent<MeshCollider>().sharedMesh = mesh;
                }
            }
        }

        /// <summary>The site's sun on a light, and its sky as the ambient light.</summary>
        public static void Light(Light sun)
        {
            sun.transform.rotation = Quaternion.LookRotation(-SunDir);
            sun.color = Sun;
            RenderSettings.ambientMode = UnityEngine.Rendering.AmbientMode.Flat;
            RenderSettings.ambientLight = Sky;
        }
    }
}
