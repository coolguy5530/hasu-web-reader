using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using static UnityEngine.Mathf;

namespace HasuCampus
{
    /// <summary>Hikari no Naka de Hana Saite. The stage itself is 02_yagaistage, including its
    /// seating and wall. Only the dressing is ours (docs/data-not-from-the-dump.md).</summary>
    public sealed class HikariStage : MonoBehaviour
    {
        const string Branches = "__sc_bg033_sakura.fbx", Petals = "__sc_bg033_sakura.mat";
        const string Speakers = "__speaker_set.fbx", Spots = "__moivngspot2501_001.fbx";
        static readonly string[] Groups = { Branches, Petals, Speakers, Spots };
        const int LightmapSize = 1024;
        public const float RestingIntensity = 1.6f;
        public static readonly Color RestingLensColor = new Color(1.8f, 1.35f, 0.74f);
        static readonly Color BlueLensColor = new Color(0.46f, 1.42f, 2.15f);
        static readonly Color GoldLensColor = new Color(2.15f, 1.65f, 0.50f);

        /// <summary>What E does at the outdoor theater, as the HUD's button says it.</summary>
        public string Prompt => "Start performance";
        public Shader UnlitShader { get; private set; }

        struct Fixture
        {
            public MeshRenderer bulb;
            public float radial;
        }

        Renderer venue;
        MaterialPropertyBlock venueBlock;
        Texture2D lighting, dynamicLighting;
        Color32[] baseLightmap;
        Color32[] deckPatch, treadPatch, apronPatch, wallPatch;
        Material lens, cabinet, housing;
        Material[] fixtureLensMats;
        readonly List<Fixture> fixtures = new List<Fixture>();

        public static void Release()
        {
            foreach (var name in Groups) BundleStore.Release(name);
        }

        public static IEnumerator Load(Action<HikariStage> ready)
        {
            var venue = GameObject.Find("02_yagaistage")?.GetComponent<MeshRenderer>();
            if (!venue || !Groups.All(BundleStore.Has))
            {
                Debug.LogWarning("[campus] Missing amphitheater or props. Run uv run tools/make_manifest.py.");
                yield break;
            }

            AssetBundle branches = null, petals = null, speakers = null, spots = null;
            yield return BundleStore.LoadGroup(Branches, b => branches = b);
            yield return BundleStore.LoadGroup(Petals, b => petals = b);
            yield return BundleStore.LoadGroup(Speakers, b => speakers = b);
            yield return BundleStore.LoadGroup(Spots, b => spots = b);
            var tree = branches?.LoadAsset<GameObject>(Branches);
            var flowers = petals?.LoadAsset<Material>(Petals);
            var pair = speakers?.LoadAsset<GameObject>(Speakers);
            var fixture = spots?.LoadAsset<GameObject>(Spots);
            var lightmap = venue.sharedMaterial.GetTexture("_Default_LightMap");
            var shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (!tree || !flowers || !pair || !fixture || !lightmap || !shader)
            {
                Debug.LogWarning("[campus] Missing amphitheater assets. Leaving the original stage in place.");
                Release();
                yield break;
            }

            var set = new GameObject("Hikari no Naka de Hana Saite").AddComponent<HikariStage>();
            set.UnlitShader = shader;
            // Centre vertex of the top face. The inner wall spans angles -45.6 to 98.4 from +x.
            set.transform.SetPositionAndRotation(new Vector3(80.08465f, -9.88528f, 123.54494f),
                Quaternion.Euler(0, 64, 0));
            set.Light(venue, lightmap);
            set.Dress(tree, flowers, pair, fixture, shader);
            ready(set);
        }

        /// <summary>Whether the player is on the amphitheater deck, apron or audience terraces.</summary>
        public bool InReach(Vector3 worldPos)
        {
            var local = transform.InverseTransformPoint(worldPos);
            if (local.y < -1.5f || local.y > 5.5f) return false;
            if (local.z < -14.5f || local.z > 6.2f) return false;
            if (Abs(local.x) > 11f) return false;
            return local.z <= 0f || new Vector2(local.x, local.z).magnitude <= 6.5f;
        }

        // RS_LightBake_Add reads the baked map on UV1. Light only this renderer, leaving
        // other buildings sharing the same atlas and material alone. The bundle is GPU-only.
        void Light(Renderer targetVenue, Texture source)
        {
            venue = targetVenue;
            venueBlock = new MaterialPropertyBlock();
            var previous = RenderTexture.active;
            var copy = RenderTexture.GetTemporary(LightmapSize, LightmapSize, 0);
            try
            {
                Graphics.Blit(source, copy);
                RenderTexture.active = copy;
                lighting = new Texture2D(LightmapSize, LightmapSize, TextureFormat.RGBA32, true);
                lighting.ReadPixels(new Rect(0, 0, LightmapSize, LightmapSize), 0, 0, false);
                baseLightmap = lighting.GetPixels32();
            }
            finally
            {
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(copy);
            }

            // Stage 38 UV1 in texels. The deck is a disc of radius 28.1. The lower
            // tread (28.1–29.6) and the apron (29.6–42.1) have separate UV islands.
            void Pool(float u, float v, int radius, float inner, Color centre, Color edge)
            {
                for (int y = (int)v - radius; y <= v + radius; y++)
                for (int x = (int)u - radius; x <= u + radius; x++)
                {
                    float r = new Vector2(x + 0.5f - u, y + 0.5f - v).magnitude;
                    if (r < inner - 2 || r > radius) continue;
                    lighting.SetPixel(x, y, Color.Lerp(centre, edge, SmoothStep(0, 1, (r - inner) / (radius - inner))));
                }
            }
            Pool(709.6f, 901.7f, 30, 0, new Color(1, 0.96f, 0.79f), new Color(0.86f, 0.69f, 0.56f));
            Pool(902.1f, 675.7f, 31, 28, new Color(0.93f, 0.74f, 0.54f), new Color(0.7f, 0.53f, 0.38f));
            Pool(903.5f, 244.2f, 43, 30, new Color(0.48f, 0.36f, 0.29f), new Color(0.23f, 0.21f, 0.23f));
            // The inside wall unwraps to u 208.6–228.6 (bottom to top), v 579–684.
            for (int y = 578; y < 685; y++)
            for (int x = 208; x < 230; x++)
            {
                float height = (x - 208) / 20f;
                float pools = 0.5f + 0.5f * Cos((y - 631) * PI / 10);
                float wash = (1 - height * 0.48f) * (0.54f + 0.33f * pools);
                float fade = SmoothStep(0, 1, (53 - Abs(y - 631)) / 10f);
                lighting.SetPixel(x, y, lighting.GetPixel(x, y) + new Color(1, 0.8f, 0.55f) * (wash * fade));
            }
            lighting.Apply(true, true);
            ApplyRestingVenueBlock();
        }

        void ApplyRestingVenueBlock()
        {
            if (venue == null || lighting == null) return;
            if (venueBlock == null) venueBlock = new MaterialPropertyBlock();
            venue.GetPropertyBlock(venueBlock);
            venueBlock.SetTexture("_Default_LightMap", lighting);
            venueBlock.SetFloat("_BaseColor_intensity", RestingIntensity);
            venue.SetPropertyBlock(venueBlock);
        }

        /// <summary>Drive the stage's lightmap pools and floor fixture lenses across the warm,
        /// blue flower field and radial gold-spread phases.</summary>
        public void ApplyPerformanceLighting(float blueWeight, float goldProgress)
        {
            blueWeight = Clamp01(blueWeight);
            goldProgress = Clamp01(goldProgress);

            if (blueWeight <= 0.0001f && goldProgress <= 0.0001f)
            {
                ApplyRestingVenueBlock();
                ApplyRestingFixtures();
                return;
            }

            if (venue != null && baseLightmap != null)
            {
                if (dynamicLighting == null)
                {
                    dynamicLighting = new Texture2D(LightmapSize, LightmapSize, TextureFormat.RGBA32, false);
                    dynamicLighting.SetPixels32(baseLightmap);
                    deckPatch = new Color32[61 * 61];
                    treadPatch = new Color32[63 * 63];
                    apronPatch = new Color32[87 * 87];
                    wallPatch = new Color32[22 * 107];
                }

                float LocalGold(float normR) => goldProgress <= 0f
                    ? 0f
                    : SmoothStep(normR - 0.14f, normR + 0.10f, goldProgress * 1.16f - 0.02f);

                void PaintPool(Color32[] patch, float u, float v, int radius, float inner,
                    float rStart, float rEnd,
                    Color warmC, Color warmE, Color blueC, Color blueE, Color goldC, Color goldE)
                {
                    int x0 = (int)u - radius;
                    int y0 = (int)v - radius;
                    int w = radius * 2 + 1;
                    int h = radius * 2 + 1;
                    float span = Max(1f, radius - inner);
                    for (int py = 0; py < h; py++)
                    {
                        int y = y0 + py;
                        int rowBase = y * LightmapSize;
                        int patchRow = py * w;
                        for (int px = 0; px < w; px++)
                        {
                            int x = x0 + px;
                            float r = new Vector2(x + 0.5f - u, y + 0.5f - v).magnitude;
                            if (r < inner - 2 || r > radius)
                            {
                                patch[patchRow + px] = baseLightmap[rowBase + x];
                                continue;
                            }
                            float edgeT = SmoothStep(0, 1, (r - inner) / span);
                            float normR = Lerp(rStart, rEnd, Clamp01((r - inner) / span));
                            var warm = Color.Lerp(warmC, warmE, edgeT);
                            var blue = Color.Lerp(blueC, blueE, edgeT);
                            var gold = Color.Lerp(goldC, goldE, edgeT);
                            var c = Color.Lerp(Color.Lerp(warm, blue, blueWeight), gold, LocalGold(normR));
                            patch[patchRow + px] = (Color32)c;
                        }
                    }
                    dynamicLighting.SetPixels32(x0, y0, w, h, patch);
                }

                PaintPool(deckPatch, 709.6f, 901.7f, 30, 0, 0.00f, 0.36f,
                    new Color(1f, 0.96f, 0.79f), new Color(0.86f, 0.69f, 0.56f),
                    new Color(0.32f, 0.78f, 1.00f), new Color(0.13f, 0.42f, 0.92f),
                    new Color(1.00f, 0.93f, 0.50f), new Color(0.98f, 0.76f, 0.26f));
                PaintPool(treadPatch, 902.1f, 675.7f, 31, 28, 0.36f, 0.42f,
                    new Color(0.93f, 0.74f, 0.54f), new Color(0.70f, 0.53f, 0.38f),
                    new Color(0.22f, 0.58f, 0.96f), new Color(0.11f, 0.32f, 0.76f),
                    new Color(1.00f, 0.80f, 0.30f), new Color(0.88f, 0.62f, 0.20f));
                PaintPool(apronPatch, 903.5f, 244.2f, 43, 30, 0.42f, 0.62f,
                    new Color(0.48f, 0.36f, 0.29f), new Color(0.23f, 0.21f, 0.23f),
                    new Color(0.14f, 0.36f, 0.78f), new Color(0.08f, 0.20f, 0.50f),
                    new Color(0.78f, 0.56f, 0.22f), new Color(0.44f, 0.32f, 0.16f));

                var warmWall = new Color(1f, 0.8f, 0.55f);
                var blueWall = new Color(0.22f, 0.64f, 1f);
                var goldWall = new Color(1f, 0.84f, 0.36f);
                for (int y = 578; y < 685; y++)
                {
                    float pools = 0.5f + 0.5f * Cos((y - 631) * PI / 10);
                    float fade = SmoothStep(0, 1, (53 - Abs(y - 631)) / 10f);
                    float wallNormR = 0.38f + Clamp01(Abs(y - 631f) / 53f) * 0.34f;
                    var washTint = Color.Lerp(Color.Lerp(warmWall, blueWall, blueWeight), goldWall, LocalGold(wallNormR));
                    int rowBase = y * LightmapSize;
                    int patchRow = (y - 578) * 22;
                    for (int x = 208; x < 230; x++)
                    {
                        float height = (x - 208) / 20f;
                        float wash = (1 - height * 0.48f) * (0.54f + 0.33f * pools);
                        Color baseColor = baseLightmap[rowBase + x];
                        Color lit = baseColor + washTint * (wash * fade);
                        wallPatch[patchRow + (x - 208)] = (Color32)new Color(
                            Clamp01(lit.r), Clamp01(lit.g), Clamp01(lit.b), 1f);
                    }
                }
                dynamicLighting.SetPixels32(208, 578, 22, 107, wallPatch);
                dynamicLighting.Apply(false, false);

                if (venueBlock == null) venueBlock = new MaterialPropertyBlock();
                venue.GetPropertyBlock(venueBlock);
                venueBlock.SetTexture("_Default_LightMap", dynamicLighting);
                float intensity = Lerp(Lerp(RestingIntensity, 1.75f, blueWeight), 1.95f, goldProgress);
                venueBlock.SetFloat("_BaseColor_intensity", intensity);
                venue.SetPropertyBlock(venueBlock);
            }

            if (fixtures.Count > 0 && UnlitShader != null)
            {
                if (fixtureLensMats == null || fixtureLensMats.Length != fixtures.Count)
                {
                    DestroyFixtureLensMats();
                    fixtureLensMats = new Material[fixtures.Count];
                    for (int i = 0; i < fixtures.Count; i++)
                    {
                        fixtureLensMats[i] = new Material(UnlitShader);
                        if (fixtures[i].bulb != null) fixtures[i].bulb.sharedMaterial = fixtureLensMats[i];
                    }
                }
                for (int i = 0; i < fixtures.Count; i++)
                {
                    float g = goldProgress <= 0f
                        ? 0f
                        : SmoothStep(fixtures[i].radial - 0.16f, fixtures[i].radial + 0.12f, goldProgress * 1.16f - 0.02f);
                    var c = Color.Lerp(Color.Lerp(RestingLensColor, BlueLensColor, blueWeight), GoldLensColor, g);
                    fixtureLensMats[i].SetColor("_BaseColor", c);
                }
            }
        }

        void ApplyRestingFixtures()
        {
            if (lens != null) lens.SetColor("_BaseColor", RestingLensColor);
            for (int i = 0; i < fixtures.Count; i++)
                if (fixtures[i].bulb != null && lens != null) fixtures[i].bulb.sharedMaterial = lens;
        }

        void DestroyFixtureLensMats()
        {
            if (fixtureLensMats == null) return;
            for (int i = 0; i < fixtureLensMats.Length; i++)
                if (fixtureLensMats[i] != null) Destroy(fixtureLensMats[i]);
            fixtureLensMats = null;
        }

        /// <summary>Restore the M15 resting warm lightmap and fixture lenses verbatim, freeing any
        /// dynamic performance textures and materials.</summary>
        public void RestoreRestingVisuals()
        {
            ApplyRestingVenueBlock();
            ApplyRestingFixtures();
            DestroyFixtureLensMats();
            if (dynamicLighting != null)
            {
                Destroy(dynamicLighting);
                dynamicLighting = null;
            }
        }

        void Dress(GameObject tree, Material flowers, GameObject pair, GameObject fixture, Shader shader)
        {
            // Each spray reaches up to 1.51 m from its pivot before scaling. Keep the whole
            // crown behind the wall (outer radius 6.95 m), including the returns at each end.
            var left = tree.transform.Find("Sakura_L2");
            var right = tree.transform.Find("Sakura_R2");
            for (int i = -5; i <= 5; i++)
            {
                var turn = Quaternion.Euler(0, i * 11, 0);
                // The bank slopes from 0.81 to 0.90 m above the deck along this arc.
                var above = transform.TransformPoint(turn * new Vector3(0, 1.5f, 10));
                if (!Physics.Raycast(above, Vector3.down, out var bank, 1)) continue;
                var branch = Instantiate(i % 2 == 0 ? left : right, transform, false);
                branch.position = bank.point;
                branch.localRotation = turn * Quaternion.Euler(0, i * 71, 0);
                branch.localScale = Vector3.one * (i % 2 == 0 ? 1.88f : 1.68f);
                branch.GetComponent<MeshRenderer>().sharedMaterial = flowers;
                var pot = branch.gameObject.AddComponent<CapsuleCollider>();
                pot.center = Vector3.up * 0.45f;
                pot.radius = 0.32f;
                pot.height = 0.9f;
            }

            // Both stacks' offsets are baked into their vertices, relative to the hall's centre.
            var stacks = Instantiate(pair, transform, false);
            cabinet = Unlit(pair);
            housing = Unlit(fixture);
            stacks.transform.localScale = Vector3.one * 0.52f;
            stacks.transform.localPosition = new Vector3(0, -0.393f, 0.35f);
            foreach (Transform side in stacks.transform.Find("hall_main/speaker"))
                side.localPosition = Vector3.right * (side.name == "L_speaker" ? 3.3f : -3.3f);
            foreach (var stack in stacks.GetComponentsInChildren<MeshRenderer>())
            {
                stack.sharedMaterial = cabinet;
                if (!stack.name.EndsWith("_off", StringComparison.Ordinal)) continue;
                var box = stack.gameObject.AddComponent<BoxCollider>();
                box.center = stack.localBounds.center;
                box.size = stack.localBounds.size;
            }

            lens = new Material(shader);
            lens.SetColor("_BaseColor", RestingLensColor);
            for (int i = -2; i <= 2; i++)
            {
                var turn = Quaternion.Euler(0, 27.5f * i, 0);
                Spot(fixture, turn * new Vector3(0, -0.393f, 5.95f), turn, 17, 0.32f + Abs(i) * 0.18f);
            }
            foreach (int side in new[] { -1, 1 })
                Spot(fixture, new Vector3(3.2f * side, -0.393f, -4.6f), Quaternion.Euler(0, -35 * side, 0), 61, 0.56f);

            // The FBX materials expect scene lights, while the campus uses lightmaps.
            Material Unlit(GameObject model) => new Material(shader)
            {
                mainTexture = model.GetComponentInChildren<MeshRenderer>().sharedMaterial.GetTexture("_BaseMap")
            };
        }

        void Spot(GameObject prefab, Vector3 at, Quaternion turn, float tilt, float radialOrder)
        {
            // The hanging fixture points down in its FBX. Invert it for a floor mount.
            var spot = Instantiate(prefab, transform, false);
            foreach (var part in spot.GetComponentsInChildren<MeshRenderer>()) part.sharedMaterial = housing;
            var body = spot.AddComponent<CapsuleCollider>();
            body.center = Vector3.down * 0.2f;
            body.radius = 0.16f;
            body.height = 0.4f;
            spot.transform.localPosition = at;
            spot.transform.localRotation = turn * Quaternion.Euler(0, 0, 180);
            var head = spot.transform.Find("MovingSpot_Base/MovingSpot_RotY/MovingSpot_RotX");
            head.localRotation = Quaternion.Euler(-tilt, 0, 0);
            var bulb = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            bulb.name = "Lens";
            bulb.GetComponent<SphereCollider>().enabled = false;
            bulb.transform.SetParent(head, false);
            bulb.transform.localPosition = Vector3.down * 0.175f;
            bulb.transform.localScale = new Vector3(0.15f, 0.02f, 0.15f);
            var bulbRenderer = bulb.GetComponent<MeshRenderer>();
            bulbRenderer.sharedMaterial = lens;
            fixtures.Add(new Fixture { bulb = bulbRenderer, radial = radialOrder });
        }

        void OnDestroy()
        {
            DestroyFixtureLensMats();
            Destroy(dynamicLighting);
            Destroy(lighting);
            Destroy(lens);
            Destroy(cabinet);
            Destroy(housing);
        }
    }
}
