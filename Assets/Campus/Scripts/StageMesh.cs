using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using static UnityEngine.Mathf;

namespace HasuCampus
{
    /// <summary>Batch the stage's panels, piping and flowers. All three meshes share one URP
    /// Unlit material. Each row of its texture is a pair of colours for a gradient.</summary>
    sealed class StageMesh
    {
        readonly List<Vector3> points = new List<Vector3>();
        readonly List<Vector2> uv = new List<Vector2>();
        const int Rows = 64;
        readonly Dictionary<(int, int), int> rows = new Dictionary<(int, int), int>();
        readonly List<int> triangles = new List<int>();

        public Mesh Finish(string name)
        {
            var mesh = ToMesh(name);
            points.Clear();
            uv.Clear();
            triangles.Clear();
            return mesh;
        }

        // A room can keep the vertex buffers between visits without retaining a Unity object.
        public Mesh ToMesh(string name)
        {
            var mesh = new Mesh { name = name };
            if (points.Count > ushort.MaxValue) mesh.indexFormat = IndexFormat.UInt32;
            mesh.SetVertices(points);
            mesh.SetUVs(0, uv);
            mesh.SetTriangles(triangles, 0);
            return mesh;
        }

        public Texture2D Palette()
        {
            var tex = new Texture2D(2, Rows, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            Color32 Colour(int rgb) => new Color32((byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb, 255);
            foreach (var entry in rows)
            {
                var (a, b) = entry.Key;
                tex.SetPixel(0, entry.Value, Colour(a));
                tex.SetPixel(1, entry.Value, b < 0 ? (Color)Colour(a) * 0.67f : Colour(b));
            }
            tex.Apply(false, true);
            return tex;
        }

        void Vertex(Vector3 p, int rgb, float shade = 0, int to = -1)
        {
            var pair = (rgb, to);
            if (!rows.TryGetValue(pair, out int row))
            {
                row = rows.Count;
                if (row >= Rows) throw new System.InvalidOperationException("Field stage palette is full");
                rows.Add(pair, row);
            }
            points.Add(p);
            uv.Add(new Vector2(0.25f + shade * 0.5f, (row + 0.5f) / Rows));
        }

        void Triangle(int a, int b, int c)
        {
            triangles.Add(a);
            triangles.Add(b);
            triangles.Add(c);
        }

        // The first edge can have a different colour for a wash across the face.
        public void Quad(Vector3 a, Vector3 b, Vector3 c, Vector3 d, int colour, int to = -1)
        {
            int i = points.Count;
            var normal = Vector3.Cross(b - a, d - a).normalized;
            float shade = to < 0 ? 0.6f * Abs(normal.x) + 0.2f * Abs(normal.z) : 0;
            Vertex(a, colour, shade, to);
            Vertex(b, colour, shade, to);
            Vertex(c, colour, to < 0 ? shade : 1, to);
            Vertex(d, colour, to < 0 ? shade : 1, to);
            Triangle(i, i + 1, i + 2);
            Triangle(i, i + 2, i + 3);
        }

        // A patch of a story texture, for a mesh drawn separately from the colour palette.
        public void Patch(Vector3 a, Vector3 b, Vector3 c, Vector3 d, Rect region)
        {
            int i = points.Count;
            points.Add(a); points.Add(b); points.Add(c); points.Add(d);
            uv.Add(region.min);
            uv.Add(new Vector2(region.xMax, region.yMin));
            uv.Add(region.max);
            uv.Add(new Vector2(region.xMin, region.yMax));
            Triangle(i, i + 1, i + 2);
            Triangle(i, i + 2, i + 3);
        }

        public void Panel(float x, float y, float z, float width, float height, int bottom, int top = -1)
        {
            var p = new Vector3(x - width / 2, y, z);
            var w = Vector3.right * width;
            var h = Vector3.up * height;
            Quad(p, p + w, p + w + h, p + h, bottom, top);
        }

        public void Box(Vector3 centre, Vector3 size, int side, int top = -1)
        {
            var p = centre - size / 2;
            var w = Vector3.right * size.x;
            var h = Vector3.up * size.y;
            var d = Vector3.forward * size.z;
            Quad(p, p + h, p + h + w, p + w, side);
            Quad(p + d, p + w + d, p + w + d + h, p + d + h, side);
            Quad(p, p + d, p + d + h, p + h, side);
            Quad(p + w, p + w + h, p + w + d + h, p + w + d, side);
            Quad(p + h, p + h + d, p + h + d + w, p + h + w, top < 0 ? side : top);
            Quad(p, p + w, p + w + d, p + d, side);
        }

        // A straight length of rail, trim or stem.
        public void Rod(Vector3 a, Vector3 b, float radius, int colour, int sides = 6)
        {
            var axis = (b - a).normalized;
            var u = Vector3.Cross(axis, Abs(axis.y) > 0.9f ? Vector3.right : Vector3.up).normalized;
            var v = Vector3.Cross(axis, u);
            int first = points.Count;
            for (int k = 0; k < sides; k++)
            {
                float t = k * 2 * PI / sides;
                var offset = radius * (u * Cos(t) + v * Sin(t));
                float shade = 0.5f - 0.5f * Cos(t);
                Vertex(a + offset, colour, shade);
                Vertex(b + offset, colour, shade);
                int i = first + k * 2, j = first + (k + 1) % sides * 2;
                Triangle(i, j, j + 1);
                Triangle(i, j + 1, i + 1);
            }
        }

        // Rosettes and roundels face the audience. The alternating outline gives each petal
        // its own facet, with the heart of the flower standing proud of its rim.
        public void Rosette(Vector3 p, float radius, int colour, int petals = 0, float height = 1)
        {
            int n = petals == 0 ? 36 : petals * 2;
            int first = points.Count;
            Vertex(p + Vector3.forward * (petals == 0 ? 0 : radius * 0.3f), colour);
            for (int k = 0; k < n; k++)
            {
                float t = k * 2 * PI / n;
                float r = petals > 0 && k % 2 == 0 ? radius * 0.58f : radius;
                Vertex(p + new Vector3(Cos(t), Sin(t) * height, 0) * r, colour, 0.48f - 0.34f * Sin(t));
                Triangle(first, first + 1 + k, first + 1 + (k + 1) % n);
            }
        }

        // The three round runway ends share one convex collision mesh and render mesh.
        public Mesh RoundDeck(float radius, float height, int gold, int red)
        {
            const int count = 48;
            Vertex(Vector3.zero, red);
            for (int k = 0; k < count; k++)
            {
                float t = k * 2 * PI / count;
                var p = new Vector3(Cos(t), 0, Sin(t)) * radius;
                Vertex(p, red, 0.34f);
                Triangle(0, 1 + (k + 1) % count, 1 + k);
            }
            for (int k = 0; k < count; k++)
            {
                var a = points[1 + k];
                var b = points[1 + (k + 1) % count];
                var down = Vector3.down * height;
                Quad(a, b, b + down, a + down, gold, 0x9e5826);
            }
            return Finish("Round runway end");
        }
    }
}
