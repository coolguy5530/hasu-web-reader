using System;
using System.Collections;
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
        const string Flower = "__sc_bg039_props_flower.mat";
        static readonly string[] Groups = { Branches, Petals, Speakers, Spots };
        public HikariPerformance Performance { get; private set; }
        Texture2D lighting;
        Material lens, cabinet, housing;

        public bool InReach(Vector3 at)
        {
            // 02_yagaistage's lower step, then the audience side out to the first
            // terrace's outer edge. Exclude the bank and both sides behind the wall.
            var p = transform.InverseTransformPoint(at);
            float radius = p.z <= 0 ? 8.72f : 4.73f;
            return p.y >= -0.5f && p.y <= 0.12f && p.x * p.x + p.z * p.z <= radius * radius;
        }

        public static void Release()
        {
            BundleStore.Release(Flower);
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
            // Centre vertex of the top face. The inner wall spans angles -45.6 to 98.4 from +x.
            set.transform.SetPositionAndRotation(new Vector3(80.08465f, -9.88528f, 123.54494f),
                Quaternion.Euler(0, 64, 0));
            set.Light(venue, lightmap);
            set.Dress(tree, flowers, pair, fixture, shader);
            // A pre-performance manifest still gives the player the walkable M15 set.
            if (BundleStore.Has(Flower))
            {
                AssetBundle bundle = null;
                yield return BundleStore.LoadGroup(Flower, b => bundle = b);
                var material = bundle ? bundle.LoadAsset<Material>(Flower) : null;
                var texture = material ? material.GetTexture("_Base_color") : null;
                if (texture)
                {
                    set.Performance = set.gameObject.AddComponent<HikariPerformance>();
                    set.Performance.Flowers = texture;
                }
            }
            if (!set.Performance) Debug.LogWarning("[campus] No Hikari flowers. Run uv run tools/make_manifest.py.");
            ready(set);
        }

        // RS_LightBake_Add reads the baked map on UV1. Light only this renderer, leaving
        // other buildings sharing the same atlas and material alone. The bundle is GPU-only.
        void Light(Renderer venue, Texture source)
        {
            const int size = 1024;
            var previous = RenderTexture.active;
            var copy = RenderTexture.GetTemporary(size, size, 0);
            try
            {
                Graphics.Blit(source, copy);
                RenderTexture.active = copy;
                lighting = new Texture2D(size, size, TextureFormat.RGBA32, true);
                lighting.ReadPixels(new Rect(0, 0, size, size), 0, 0, false);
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
            var block = new MaterialPropertyBlock();
            venue.GetPropertyBlock(block);
            block.SetTexture("_Default_LightMap", lighting);
            block.SetFloat("_BaseColor_intensity", 1.6f);
            venue.SetPropertyBlock(block);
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
            lens.SetColor("_BaseColor", new Color(1.8f, 1.35f, 0.74f));
            for (int i = -2; i <= 2; i++)
            {
                var turn = Quaternion.Euler(0, 27.5f * i, 0);
                Spot(fixture, turn * new Vector3(0, -0.393f, 5.95f), turn, 17);
            }
            foreach (int side in new[] { -1, 1 })
                Spot(fixture, new Vector3(3.2f * side, -0.393f, -4.6f), Quaternion.Euler(0, -35 * side, 0), 61);

            // The FBX materials expect scene lights, while the campus uses lightmaps.
            Material Unlit(GameObject model) => new Material(shader)
            {
                mainTexture = model.GetComponentInChildren<MeshRenderer>().sharedMaterial.GetTexture("_BaseMap")
            };
        }

        void Spot(GameObject prefab, Vector3 at, Quaternion turn, float tilt)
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
            bulb.GetComponent<MeshRenderer>().sharedMaterial = lens;
        }

        void OnDestroy()
        {
            Destroy(lighting);
            Destroy(lens);
            Destroy(cabinet);
            Destroy(housing);
        }
    }
}
