using UnityEngine;
using static UnityEngine.Mathf;

namespace HasuCampus
{
    /// <summary>Batch flowers, glows, stars and strips into one mesh per independently lit group.
    /// The sprites share an additive atlas, so the field needs no sorting or object per stem.</summary>
    sealed class HikariLights
    {
        public enum Tile { Flower, Halo, Star, Line }
        readonly StageMesh mesh = new StageMesh();

        public static Texture2D Atlas(Texture flowers)
        {
            // Upper left blossom on Sc_bg039_Props_Flower. Read just that square. The
            // iOS texture stays on the GPU and the new tint never touches the venue.
            const int n = 128;
            var atlas = new Texture2D(n * 4, n, TextureFormat.RGBA32, true) { wrapMode = TextureWrapMode.Clamp };
            var previous = RenderTexture.active;
            var rt = RenderTexture.GetTemporary(n, n, 0);
            try
            {
                Graphics.Blit(flowers, rt, new Vector2(0.241f, 0.241f), new Vector2(0.009f, 0.741f));
                RenderTexture.active = rt;
                atlas.ReadPixels(new Rect(0, 0, n, n), 0, 0, false);
            }
            finally
            {
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(rt);
            }

            for (int y = 0; y < n; y++)
            for (int x = 0; x < n; x++)
            {
                float u = Abs((x + 0.5f) * 2 / n - 1), v = Abs((y + 0.5f) * 2 / n - 1);
                float r = Sqrt(u * u + v * v);
                Color petal = atlas.GetPixel(x, y);
                float detail = Pow(petal.g, 2) * petal.a * Clamp01((1 - r) * 10);
                float haze = Pow(Clamp01(1 - r), 3);
                float glint = Max(u, v) + 12 * Min(u, v);
                atlas.SetPixel(x, y, Color.white * detail);
                atlas.SetPixel(n + x, y, Color.white * (haze * 0.5f));
                atlas.SetPixel(2 * n + x, y, Color.white * Clamp01(haze + 1.5f * Clamp01(1 - glint)));
                atlas.SetPixel(3 * n + x, y, Color.white * Pow(1 - v, 2));
            }
            atlas.Apply(true, true);
            return atlas;
        }

        void Quad(Vector3 a, Vector3 b, Vector3 c, Vector3 d, Tile tile)
        {
            float u = (int)tile * 0.25f;
            mesh.Patch(a, b, c, d, new Rect(u + 0.005f, 0.02f, 0.24f, 0.96f));
        }

        public void Light(Vector3 p, float radius, Tile tile, float angle = 0)
        {
            // Audience looks towards +z. Tip the heads up towards higher views of the deck.
            Vector3 right = Vector3.right * radius, up = new Vector3(0, 0.89f, 0.46f) * radius;
            var x = right * Cos(angle) + up * Sin(angle);
            var y = up * Cos(angle) - right * Sin(angle);
            Quad(p - x - y, p + x - y, p + x + y, p - x + y, tile);
        }

        public void OnDeck(Vector3 p, float radius, Tile tile, float angle)
        {
            var x = new Vector3(Cos(angle), 0, Sin(angle)) * radius;
            var y = new Vector3(-x.z, 0, x.x);
            Quad(p - x - y, p + x - y, p + x + y, p - x + y, tile);
        }

        public void Strip(Vector3 from, Vector3 to, Vector3 halfWidth) => Strip(from, to, halfWidth, halfWidth);

        public void Glow(Vector3 p, Vector3 right, Vector3 up) =>
            Quad(p - right - up, p + right - up, p + right + up, p - right + up, Tile.Halo);

        public void Strip(Vector3 from, Vector3 to, Vector3 startWidth, Vector3 endWidth) =>
            Quad(from - startWidth, to - endWidth, to + endWidth, from + startWidth, Tile.Line);

        public Mesh Finish(string name) => mesh.Finish(name);
    }
}
