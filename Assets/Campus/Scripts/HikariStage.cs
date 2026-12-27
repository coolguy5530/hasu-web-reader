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
        const string Speaker = "__sc_ppadv000_ownrromrur_speaker.fbx", Spots = "__moivngspot2501_001.fbx";
        const string Flower = "__sc_bg039_props_flower.mat";
        static readonly string[] Groups = { Branches, Petals, Speaker, Spots };
        public HikariPerformance Performance { get; private set; }
        Texture2D lighting;
        Material lens, cabinet, housing, stand;
        GameObject drop;
        // The hung sprays' lowest points in turn, before Lift: one in seven reaches the film's
        // deepest clumps, the rest stop higher. Seven long, so it doesn't keep step with the
        // two sprays taken in turn.
        static readonly float[] Lowest = { 1.45f, 1.8f, 1.95f, 1.6f, 1.95f, 1.7f, 1.85f };

        /// <summary>How far the deeper canopy is raised in a shot: higher in shot 7, where the
        /// film's is thinner, lower in shot 8, where the film's fills the same fifth of a frame
        /// that looks less steeply up.</summary>
        public static float Lift(int take) => take == 7 ? 0.1f : take == 8 ? -0.15f : 0;

        /// <summary>The show's clock (a negative time once it's over): the deeper canopy of shots
        /// 7-9 is up only during them, raised by Lift.</summary>
        public void Cue(float seconds)
        {
            if (!drop) return;
            int take = seconds < 0 ? -1 : HikariCamera.ShotAt(seconds);
            drop.SetActive(take is >= 7 and <= 9);
            drop.transform.localPosition = Vector3.up * Lift(take);
        }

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
            yield return BundleStore.LoadGroup(Speaker, b => speakers = b);
            yield return BundleStore.LoadGroup(Spots, b => spots = b);
            var tree = branches?.LoadAsset<GameObject>(Branches);
            var flowers = petals?.LoadAsset<Material>(Petals);
            var speaker = speakers?.LoadAsset<GameObject>(Speaker);
            var fixture = spots?.LoadAsset<GameObject>(Spots);
            var lightmap = venue.sharedMaterial.GetTexture("_Default_LightMap");
            var shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (!tree || !flowers || !speaker || !fixture || !lightmap || !shader)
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
            set.Dress(tree, flowers, speaker, fixture, shader);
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
                    set.Performance.Stage = set;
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

        void Dress(GameObject tree, Material flowers, GameObject speakerBox, GameObject fixture, Shader shader)
        {
            // The film's set: one dense canopy of blossom behind the deck, its crown 5-6 m up and
            // its lower edge 2.1-2.3 m above the deck, hiding the top of the wall (wall top ~2.75 m).
            // Each spray reaches up to 1.51 m from its pivot before scaling. The bank's sprays keep
            // their whole crown behind the wall (outer radius 6.95 m) and the side walls.
            var left = tree.transform.Find("Sakura_L2");
            var right = tree.transform.Find("Sakura_R2");
            for (int i = -10; i <= 10; i++)
            {
                var turn = Quaternion.Euler(0, i * 5.5f, 0);
                // The bank slopes from 0.81 to 0.90 m above the deck along this arc.
                var above = transform.TransformPoint(turn * new Vector3(0, 1.5f, 10));
                if (!Physics.Raycast(above, Vector3.down, out var bank, 1)) continue;
                var branch = Instantiate(i % 2 == 0 ? left : right, transform, false);
                branch.position = bank.point;
                branch.localRotation = turn * Quaternion.Euler(0, i * 71, 0);
                branch.localScale = Vector3.one * (i % 2 == 0 ? 1.6f : 1.5f);
                Blossom(branch);
            }
            // Two staggered middle rows and a crown row of the dense bushes further back close
            // the canopy into one mass up to its 5-5.5 m crown.
            var bushL = tree.transform.Find("Sakura_L1");
            var bushR = tree.transform.Find("Sakura_R1");
            foreach (var (radius, step, scale, offset) in new[] { (8.6f, 2f, 1.6f, 0f), (9.4f, 2f, 1.6f, 1f), (11f, 3f, 1.55f, 0.75f) })
                for (int i = -(int)(68 / step); i <= (int)(68 / step); i++)
                {
                    var turn = Quaternion.Euler(0, i * step + offset, 0);
                    var above = transform.TransformPoint(turn * new Vector3(0, 8, radius));
                    if (!Physics.Raycast(above, Vector3.down, out var ground, 12)) continue;
                    var crown = Instantiate(i % 2 == 0 ? bushR : bushL, transform, false);
                    crown.name = "Crown";
                    crown.position = ground.point;
                    // The middle rows lean toward the stage to fill the space above the wall.
                    crown.localRotation = turn * Quaternion.Euler(radius < 10 ? -6 : 0, 0, 0) * Quaternion.Euler(0, i * 53, 0);
                    crown.localScale = Vector3.one * scale;
                    Blossom(crown);
                }
            // Blossom over the wall's top edge, as the film's canopy hangs to 2.1-2.3 m: dense
            // bushes rooted just behind the wall's coping, tipped past level over the edge
            // toward the stage, every 2 degrees along the arc. (The game's meshes can't be read
            // by scripts, so the pots can't be cut away: rooted there, the coping hides them.)
            for (int i = -45; i <= 45; i++)
            {
                var turn = Quaternion.Euler(0, i * 2, 0);
                var above = transform.TransformPoint(turn * new Vector3(0, 4, 6.75f));
                if (!Physics.Raycast(above, Vector3.down, out var top, 3)) continue;
                float height = transform.InverseTransformPoint(top.point).y;
                if (height < 1.6f) continue;
                Lean(turn * new Vector3(0, height - 0.15f, 7.3f), turn, i, 0.75f);
            }
            // The straight side wings, which the arc's probe misses, take the same fringe.
            // The two wings run out sideways from the arc's ends, their tops 2.8 m up, the back
            // faces from (8.39, 2.01) to (10.13, 1.66) on the left and (8.11, 2.17) to (10.18, 1.78)
            // on the right (stage 38's collision mesh, in this set's frame). Root the fringe just
            // behind them, below the top, tipped toward the audience side.
            foreach (int side in new[] { -1, 1 })
            {
                var (near, far) = side < 0 ? (new Vector2(-8.39f, 2.01f), new Vector2(-10.13f, 1.66f))
                    : (new Vector2(8.11f, 2.17f), new Vector2(10.18f, 1.78f));
                for (int i = 0; i <= 10; i++)
                {
                    float x = side * (6.7f + i * 0.34f);
                    float z = LerpUnclamped(near.y, far.y, (x - near.x) / (far.x - near.x));
                    Lean(new Vector3(x, 2.65f, z + 0.3f), Quaternion.identity, i * side, 0.7f);
                }
            }

            // The film hangs its canopy lower in shots 7-9 (the tracks along the canopy, film
            // frames 358-472) than its wide shots show: there, behind the middle of the arc, it
            // reaches about 1.3-1.55 m on the wall's face (shot 8's frame top meets the wall at 2 m,
            // and the film's canopy fills a fifth of it). It shows only during those shots (Cue),
            // built here at 1.45 m and raised per shot by Lift.
            drop = new GameObject("Canopy in shots 7-9");
            drop.transform.SetParent(transform, false);
            for (int i = -44; i <= 44; i++)
            {
                var turn = Quaternion.Euler(0, i + 0.5f, 0);
                var above = transform.TransformPoint(turn * new Vector3(0, 4, 6.75f));
                if (!Physics.Raycast(above, Vector3.down, out var top, 3)) continue;
                float height = transform.InverseTransformPoint(top.point).y;
                if (height < 1.6f) continue;
                // A denser fringe over the coping, as the arc's but bigger and tipped further.
                if (i % 2 == 0) Lean(turn * new Vector3(0, height - 0.15f, 7.3f), turn, i / 2, 0.95f, 1.45f, drop.transform);
                // Below it, sprays hung upside down just in front of the wall's face, so their
                // blossom hangs at the bottom, at lengths in turn (Lowest): a ragged edge.
                var hang = Instantiate(i % 2 == 0 ? bushR : bushL, drop.transform, false);
                hang.name = "Hang";
                hang.localScale = Vector3.one * 0.95f;
                hang.localRotation = turn * Quaternion.Euler(180, 0, 0) * Quaternion.Euler(0, i * 29, 0);
                hang.position = transform.TransformPoint(turn * new Vector3(0, height, 6.3f));
                var box = hang.GetComponent<MeshRenderer>().bounds;
                // Keep its middle no further out than 6.3 m, clear of the wall.
                var outward = transform.TransformDirection(turn * Vector3.forward);
                hang.position += Vector3.up * (transform.position.y + Lowest[((i % Lowest.Length) + Lowest.Length) % Lowest.Length] - box.min.y)
                    - outward * Max(0, Vector3.Dot(box.center - hang.position, outward));
                Blossom(hang);
            }
            drop.SetActive(false);

            void Lean(Vector3 at, Quaternion facing, int i, float scale, float floor = 1.95f, Transform parent = null)
            {
                var lean = Instantiate(i % 2 == 0 ? bushR : bushL, parent ? parent : transform, false);
                lean.name = "Lean";
                lean.position = transform.TransformPoint(at);
                // Tipped past level so it hangs in over the edge, its bounds' lowest corner no
                // lower than the floor: 1.95 m (1.45 m in shots 7-9, before Lift). The film's edge reads 2.0-2.3 m
                // in its wide shots, and its wall stands further back than the game's, so its
                // canopy sits lower in the frame.
                lean.localScale = Vector3.one * scale;
                var bounds = lean.GetComponent<MeshRenderer>();
                for (float tip = -108; tip <= -84; tip += 3)
                {
                    lean.localRotation = facing * Quaternion.Euler(tip, 0, 0) * Quaternion.Euler(0, i * 29, 0);
                    if (bounds.bounds.min.y - transform.position.y >= floor) break;
                }
                // Where even the least tip hangs too low, leave the bush out.
                if (bounds.bounds.min.y - transform.position.y < floor)
                {
                    Destroy(lean.gameObject);
                    return;
                }
                Blossom(lean);
            }

            // The blossom is the first slot. The rest (the planter pot and its soil) are cut
            // away: the film's canopy has no pots, and laid over the wall they showed.
            void Blossom(Transform spray)
            {
                var renderer = spray.GetComponent<MeshRenderer>();
                // A submesh past the last material isn't drawn: only the blossom (slot 0) is.
                renderer.sharedMaterials = new[] { flowers };
            }

            // Two small box speakers on thin black stands on the grass, where the film has them
            // (audience side = 0 degrees, positive to the audience's right): about -140 at 5.7 m
            // and +97 at 5.4 m, the box from 0.65 to 1.15 m above the grass (the grass is 0.393 m
            // below the deck). The box is Rurino's desk speaker's shape, scaled up and in black.
            cabinet = new Material(shader);
            cabinet.SetColor("_BaseColor", new Color(0.06f, 0.06f, 0.07f));
            housing = Unlit(fixture);
            stand = new Material(shader);
            stand.SetColor("_BaseColor", new Color(0.04f, 0.04f, 0.05f));
            foreach (var (angle, radius) in new[] { (-140f, 5.7f), (97f, 5.4f) })
            {
                var at = new Vector3(Sin(angle * Deg2Rad) * radius, -0.393f, -Cos(angle * Deg2Rad) * radius);
                var speaker = Instantiate(speakerBox, transform, false);
                speaker.transform.localPosition = at + Vector3.up * 0.65f;
                speaker.transform.localRotation = Quaternion.LookRotation(-new Vector3(at.x, 0, at.z));
                speaker.transform.localScale = new Vector3(2.1f, 1.8f, 2.1f);
                foreach (var part in speaker.GetComponentsInChildren<MeshRenderer>()) part.sharedMaterial = cabinet;
                var box = speaker.AddComponent<BoxCollider>();
                box.center = Vector3.up * 0.12f;
                box.size = new Vector3(0.14f, 0.24f, 0.13f);   // the box is 0.29 x 0.43 m
                var pole = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
                pole.name = "Speaker stand";
                Destroy(pole.GetComponent<Collider>());
                pole.transform.SetParent(transform, false);
                pole.transform.localPosition = at + Vector3.up * 0.325f;
                pole.transform.localScale = new Vector3(0.035f, 0.325f, 0.035f);
                pole.GetComponent<MeshRenderer>().sharedMaterial = stand;
            }

            // Floor spots on the grass just outside the lower step, where the film shows them:
            // about +8 and +42 degrees at 5-5.2 m, -50 and -114 degrees at 5-5.5 m.
            lens = new Material(shader);
            lens.SetColor("_BaseColor", new Color(1.8f, 1.35f, 0.74f));
            // Their lenses face out and up, as the film's do: bright from the audience side
            // (frame 40) and from the side camera (552).
            foreach (var (angle, radius) in new[] { (8f, 5.2f), (42f, 5f), (-50f, 5f), (-114f, 5.5f) })
            {
                var turn = Quaternion.Euler(0, 180 - angle, 0);
                Spot(fixture, turn * new Vector3(0, -0.393f, radius), turn, 40);
            }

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
            Destroy(stand);
        }
    }
}
