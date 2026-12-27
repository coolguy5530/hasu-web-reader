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
        const string Speaker = "__sc_ppadv000_ownrromrur_speaker.fbx", Spots = "__moivngspot2501_001.fbx";
        const string Flower = "__sc_bg039_props_flower.mat";
        // Stage 38's own model, unbatched: the show's hills borrow its ring of distant hills.
        const string Scenery = "__sc_bg038_gakuen_all_00.fbx";
        // Whether this set holds the model's group (it shares a file with stage 38's scene).
        static bool sceneryHeld;
        static readonly string[] Groups = { Branches, Petals, Speaker, Spots };
        public HikariPerformance Performance { get; private set; }
        Texture2D lighting, showLighting;
        Renderer venue;
        // The blossom and its show copy (whiter, as the film's), and every spray that wears it.
        Material blossom, showBlossom;
        readonly List<Renderer> sprays = new List<Renderer>();
        // Stage 38's drifting clouds that the show put away, to give back after.
        readonly List<Renderer> clouds = new List<Renderer>();
        // The show's own pieces: the dark hills behind the canopy, and the deeper crimson copy of
        // the blossom some low sprays wear.
        GameObject treeline, stars;
        Material crimson, hills, starMaterial;
        Texture2D starDot;
        Mesh starMesh;
        readonly HashSet<Renderer> crimsonSprays = new HashSet<Renderer>();
        bool inShow;
        Material lens, cabinet, housing, stand;
        GameObject drop;
        // The pieces that show in only some of shots 7-9 (bit n for shot n; shot 7 once its lens
        // has widened is bit 10, each piece switching at its own time over film frames 380-392),
        // and in every other shot.
        const int Shot7 = 1 << 7, Late7 = 1 << 10, Shot8 = 1 << 8, Shot9 = 1 << 9, Shots789 = Shot7 | Late7 | Shot8 | Shot9;
        (GameObject piece, int shots, float late)[] cast = Array.Empty<(GameObject, int, float)>();
        int cued = -2;
        // The hung sprays' lowest points in turn, before Lift: one in seven reaches the film's
        // deepest clumps, the rest stop higher. Seven long, so it doesn't keep step with the
        // two sprays taken in turn.
        static readonly float[] Lowest = { 1.45f, 1.8f, 1.95f, 1.6f, 1.95f, 1.7f, 1.85f };

        /// <summary>How far the deeper canopy is raised in a shot: higher in shots 7 and 9, where
        /// the film's edge is higher, lower in shot 8, where the film's fills the same fifth of a
        /// frame that looks less steeply up.</summary>
        public static float Lift(int take) => take == 7 ? 0.12f : take == 8 ? -0.15f : take == 9 ? 0.05f : 0;

        /// <summary>The show's clock (a negative time once it's over): the deeper canopy of shots
        /// 7-9 is up only during them, raised by Lift. Shot 7 thins it to the film's broken
        /// canopy, shot 8 fills its upper band, shot 9 hangs the film's deep clump mid-frame.</summary>
        public void Cue(float seconds)
        {
            if (!drop) return;
            int take = seconds < 0 ? -1 : HikariCamera.ShotAt(seconds);
            // The hills and stars stand with the outdoor set (film frames before 616), not in shots
            // 3-5, which look out over the campus and the audience.
            bool outdoors = seconds < HikariCamera.Seconds(616) && take is not (3 or 4 or 5);
            if (treeline && inShow) treeline.SetActive(outdoors);
            // (The stars too: in shots 3-5 they'd sit in front of the campus beyond 150 m.)
            if (stars && inShow) stars.SetActive(outdoors);
            // Shot 7 changes film frame by film frame, shots 8 and 9 once each; the rest are alike.
            int part = take == 7 ? 100 + HikariCamera.Frame(seconds) : take is 8 or 9 ? take : -1;
            if (part == cued) return;
            cued = part;
            drop.SetActive(take is >= 7 and <= 9);
            drop.transform.localPosition = Vector3.up * Lift(take);
            foreach (var (piece, shots, late) in cast)
            {
                bool shown = take is < 7 or > 9 || (shots & 1 << (take == 7 && seconds >= late ? 10 : take)) != 0;
                if (piece.activeSelf != shown) piece.SetActive(shown);
            }
        }

        /// <summary>The show's own look while it plays (the film's): the venue's wall and step lit as
        /// the film's, the blossom whiter, no drifting clouds. The walk gets the set's back.</summary>
        public void ShowLook(bool show)
        {
            if (show == inShow) return;
            inShow = show;
            if (venue && showLighting)
            {
                var block = new MaterialPropertyBlock();
                venue.GetPropertyBlock(block);
                block.SetTexture("_Default_LightMap", show ? showLighting : lighting);
                venue.SetPropertyBlock(block);
            }
            if (showBlossom)
                for (int i = 0; i < sprays.Count; i++)
                    if (sprays[i])
                        sprays[i].sharedMaterial = !show ? blossom : crimsonSprays.Contains(sprays[i]) ? crimson : showBlossom;
            if (treeline) treeline.SetActive(show);
            if (stars) stars.SetActive(show);
            // The film's night over the set is clear: stage 38's drifting clouds (FX_Cloud) are
            // put away while it plays; its sky dome stays.
            if (show)
                clouds.AddRange(FindObjectsOfType<ParticleSystemRenderer>().Where(cloud => cloud.enabled && IsCloud(cloud)));
            foreach (var cloud in clouds)
                if (cloud) cloud.enabled = !show;
            if (!show) clouds.Clear();
        }

        /// <summary>Whether a renderer is one of stage 38's drifting clouds (under its FX_Cloud).</summary>
        public static bool IsCloud(Renderer renderer) => renderer.GetComponentsInParent<Transform>(true).Any(t => t.name == "FX_Cloud");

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
            if (sceneryHeld) BundleStore.Release(Scenery);
            sceneryHeld = false;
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
            if (BundleStore.Has(Scenery))
            {
                AssetBundle campus = null;
                yield return BundleStore.LoadGroup(Scenery, b => campus = b);
                sceneryHeld = campus;
                if (!set) yield break;
                var model = campus ? campus.LoadAsset<GameObject>(Scenery) : null;
                if (model) set.Treeline(model);
            }
            set.stars = set.Stars();
            if (set.stars) set.stars.SetActive(false);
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
            void Pool(float u, float v, int radius, float inner, Color centre, Color edge, Texture2D target = null)
            {
                target ??= lighting;
                for (int y = (int)v - radius; y <= v + radius; y++)
                for (int x = (int)u - radius; x <= u + radius; x++)
                {
                    float r = new Vector2(x + 0.5f - u, y + 0.5f - v).magnitude;
                    if (r < inner - 2 || r > radius) continue;
                    target.SetPixel(x, y, Color.Lerp(centre, edge, SmoothStep(0, 1, (r - inner) / (radius - inner))));
                }
            }
            Pool(709.6f, 901.7f, 30, 0, new Color(1, 0.96f, 0.79f), new Color(0.86f, 0.69f, 0.56f));
            Pool(902.1f, 675.7f, 31, 28, new Color(0.93f, 0.74f, 0.54f), new Color(0.7f, 0.53f, 0.38f));
            Pool(903.5f, 244.2f, 43, 30, new Color(0.48f, 0.36f, 0.29f), new Color(0.23f, 0.21f, 0.23f));
            // The show's copy, lit as the film's set (below).
            showLighting = new Texture2D(size, size, TextureFormat.RGBA32, true);
            showLighting.SetPixels32(lighting.GetPixels32());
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
            // In the film the wall is lit warm cream behind the deck and goes a paler grey-lavender
            // toward its ends, with a dark band along its foot; the deck's edge (u 449-472, v 350-700)
            // and the lower step's (u 120-144, v 520-740) are lit cream-white, where the walk's are
            // in shadow.
            // (The wall runs on to v 520-740 in its UV island beyond the walk's wash.)
            for (int y = 520; y < 740; y++)
            for (int x = 208; x < 230; x++)
            {
                float height = (x - 208) / 20f;
                float pools = 0.5f + 0.5f * Cos((y - 631) * PI / 10);
                float wash = (1 - height * 0.55f) * (0.5f + 0.28f * pools);
                float side = SmoothStep(0, 1, (Abs(y - 631) - 16) / 28f);
                var base_ = showLighting.GetPixel(x, y);
                // (v below 631 is the wall's right end from the audience, which the film lights more.)
                var c = base_ * new Color(0.97f, 0.95f, 1.04f) + Color.Lerp(new Color(1, 0.92f, 0.8f) * wash,
                    new Color(0.74f, 0.68f, 0.64f) * ((y < 631 ? 0.95f : 0.58f) * (1 - height * 0.25f)), side);
                if (height < 0.08f) c *= 0.55f;
                c.a = base_.a;
                showLighting.SetPixel(x, y, c);
            }
            for (int y = 350; y < 700; y++)
            for (int x = 449; x < 472; x++)
                showLighting.SetPixel(x, y, new Color(1, 0.9f, 0.75f, showLighting.GetPixel(x, y).a));
            for (int y = 520; y < 740; y++)
            for (int x = 120; x < 144; x++)
                showLighting.SetPixel(x, y, new Color(0.9f, 0.8f, 0.66f, showLighting.GetPixel(x, y).a));
            // The deck's top edge (the rim of its disc, u 709.6 v 901.7, radius 28.1) catches a
            // white highlight in the film.
            Pool(709.6f, 901.7f, 29, 28.6f, new Color(1, 0.98f, 0.92f), new Color(1, 0.98f, 0.92f), showLighting);
            showLighting.Apply(true, true);
            this.venue = venue;
            var block = new MaterialPropertyBlock();
            venue.GetPropertyBlock(block);
            block.SetTexture("_Default_LightMap", lighting);
            block.SetFloat("_BaseColor_intensity", 1.6f);
            venue.SetPropertyBlock(block);
        }

        void Dress(GameObject tree, Material flowers, GameObject speakerBox, GameObject fixture, Shader shader)
        {
            // The film's blossom is near white with deep red in its shade, the game's a flat pink:
            // the show's copy lifts its green and blue.
            blossom = flowers;
            showBlossom = Tinted(flowers, " (show)", new Color(1, 1.15f, 1.08f), 1.1f);
            // The film's deep crimson pockets low in the canopy: a second copy, worn by some low sprays.
            crimson = Tinted(flowers, " (show, crimson)", new Color(0.85f, 0.45f, 0.5f), 0.8f);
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
            var pieces = new List<(GameObject, int, float)>();
            // Shot 7's two gaps once its lens has widened (the wall at x 40-45% and 55-65% of its
            // frame at 390), widened by the few degrees a spray's crown spreads into them.
            static bool Gaps7Late(float angle) => angle >= -19 && angle <= -3 || angle >= 3 && angle <= 20;
            // The order in which shot 7's pieces switch to the wide lens's layout: the gaps open
            // from their middles out while the left fills in outward (turned into times below).
            static float Rank(float angle) => angle < -24 ? (-24 - angle) / 20 : Min(Abs(angle + 11), Abs(angle - 11.5f)) / 16;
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
                // Late in shot 7 its gaps open through this fringe too.
                if (Lean(turn * new Vector3(0, height - 0.15f, 7.3f), turn, i, 0.75f) is { } fringe && Gaps7Late(i * 2))
                    pieces.Add((fringe.gameObject, Shots789 & ~Late7, Rank(i * 2)));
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
                // Shot 7's two gaps (the wall at x 35-45% and 55-75% of its frame at 378), each
                // widened by the few degrees a spray's crown spreads into it from either side, and
                // its thin left edge (x 0-5%); once its lens has widened, Gaps7Late and an open
                // patch at x 15-20%.
                bool early7 = i >= -17 && i <= -5 || i >= 3 && i <= 23 || i <= -33;
                bool late7 = Gaps7Late(i + 0.5f) || i >= -31 && i <= -27;
                // Shot 9's right side (x 85-90% of its frame), as shallow as the film's.
                bool right9 = i >= 20 && i <= 27;
                var turn = Quaternion.Euler(0, i + 0.5f, 0);
                var above = transform.TransformPoint(turn * new Vector3(0, 4, 6.75f));
                if (!Physics.Raycast(above, Vector3.down, out var top, 3)) continue;
                float height = transform.InverseTransformPoint(top.point).y;
                if (height < 1.6f) continue;
                // A denser fringe over the coping, as the arc's but bigger and tipped further,
                // every 2 degrees, every degree in shots 8 and 9. Shot 7 opens it at its gaps,
                // where only the arc's fringe stays: the film's thin band along the top.
                if (Lean(turn * new Vector3(0, height - 0.15f, 7.3f), turn, i % 2 == 0 ? i / 2 : i, 0.95f, 1.45f, drop.transform) is { } lean)
                {
                    if (i % 2 != 0) pieces.Add((lean.gameObject, right9 ? Shot8 : Shot8 | Shot9, 0));
                    else if (early7 || late7) pieces.Add((lean.gameObject, Shots789 & ~(early7 ? Shot7 : 0) & ~(late7 ? Late7 : 0), Rank(i + 0.5f)));
                }
                // Below it, sprays hung upside down at lengths in turn (Lowest): a ragged edge.
                // Shot 7 opens them at its gaps; shot 9 keeps its deepest ones only for its clump
                // (below), and its right side shallower, as the film's.
                int k = ((i % Lowest.Length) + Lowest.Length) % Lowest.Length;
                var hang = Hang(turn, i, Lowest[k]);
                bool middle = i >= -6 && i <= 4;
                int shown = Shots789;
                if (early7) shown &= ~Shot7;
                if (late7) shown &= ~Late7;
                if (k == 0 && !middle || i > 4 && Lowest[k] < 1.85f || right9) shown &= ~Shot9;
                if (shown != Shots789) pieces.Add((hang, shown, Rank(i + 0.5f)));
                // Between them: shot 8's fuller upper band, two rows, and shot 9's deep clump in
                // the middle of its frame (the wall from -6 to 4 degrees).
                var between = Quaternion.Euler(0, i, 0);
                // The first also fills shot 7's block between its gaps and right of gap 2, early on.
                bool block7 = i >= -4 && i <= 2 || i >= 24 && i <= 28;
                pieces.Add((Hang(between, i + 3, 1.8f), block7 ? Shot8 | Shot7 : Shot8, Rank(i)));
                pieces.Add((Hang(Quaternion.Euler(0, i + 0.25f, 0), i + 1, 1.65f), Shot8, 0));
                if (middle) pieces.Add((Hang(between, i + 5, 1.3f), Shot9, 0));
                // Shot 7's deep clump left of the middle (x 25-35% of its frame at 378 and 390).
                if (i >= -24 && i <= -20) pieces.Add((Hang(between, i + 5, 1.22f), Shot7 | Late7, 0));
            }
            // Shot 7's switching pieces take their turns in that order, each at its own time over
            // film frames 380-392, so no two come or go together.
            var turns = Enumerable.Range(0, pieces.Count)
                .Where(n => ((pieces[n].Item2 & Shot7) != 0) != ((pieces[n].Item2 & Late7) != 0))
                .OrderBy(n => pieces[n].Item3).ThenBy(n => n).ToArray();
            var late = new float[pieces.Count];
            for (int turn = 0; turn < turns.Length; turn++)
                late[turns[turn]] = Lerp(HikariCamera.Seconds(380), HikariCamera.Seconds(392), (turn + 0.5f) / turns.Length);
            cast = pieces.Select((cue, n) => (cue.Item1, cue.Item2, late[n])).ToArray();
            // One low spray in five of the standing canopy (not shots 7-9's) wears the crimson.
            for (int i = 0; i < sprays.Count; i += 5)
                if (!sprays[i].transform.IsChildOf(drop.transform) && sprays[i].bounds.center.y - transform.position.y < 3)
                    crimsonSprays.Add(sprays[i]);
            drop.SetActive(false);

            // A spray hung upside down just in front of the wall's face, so its blossom hangs at
            // the bottom, its lowest point at the given height (before Lift).
            GameObject Hang(Quaternion turn, int i, float lowest)
            {
                var hang = Instantiate(i % 2 == 0 ? bushR : bushL, drop.transform, false);
                hang.name = "Hang";
                hang.localScale = Vector3.one * 0.95f;
                hang.localRotation = turn * Quaternion.Euler(180, 0, 0) * Quaternion.Euler(0, i * 29, 0);
                hang.position = transform.TransformPoint(turn * new Vector3(0, 2, 6.3f));
                var box = hang.GetComponent<MeshRenderer>().bounds;
                // Keep its middle no further out than 6.3 m, clear of the wall.
                var outward = transform.TransformDirection(turn * Vector3.forward);
                hang.position += Vector3.up * (transform.position.y + lowest - box.min.y)
                    - outward * Max(0, Vector3.Dot(box.center - hang.position, outward));
                Blossom(hang);
                return hang.gameObject;
            }

            Transform Lean(Vector3 at, Quaternion facing, int i, float scale, float floor = 1.95f, Transform parent = null)
            {
                var lean = Instantiate(i % 2 == 0 ? bushR : bushL, parent ? parent : transform, false);
                lean.name = "Lean";
                lean.position = transform.TransformPoint(at);
                // Tipped past level so it hangs in over the edge, its bounds' lowest corner no
                // lower than the floor: 1.95 m (1.45 m in shots 7-9, before Lift). The film's edge
                // reads 2.0-2.3 m in its wide shots, and its wall stands further back than the
                // game's, so its canopy sits lower in the frame.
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
                    return null;
                }
                Blossom(lean);
                return lean;
            }

            // The blossom is the first slot. The rest (the planter pot and its soil) are cut
            // away: the film's canopy has no pots, and laid over the wall they showed.
            void Blossom(Transform spray)
            {
                var renderer = spray.GetComponent<MeshRenderer>();
                // A submesh past the last material isn't drawn: only the blossom (slot 0) is.
                renderer.sharedMaterials = new[] { flowers };
                sprays.Add(renderer);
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

        // The film's dark hills and trees above the canopy: stage 38's own ring of distant hills
        // (mountain_around, 670 m across), unbatched from its model, drawn with the scene's own
        // distant-scenery material, shrunk to a ring about 40 m out and stretched up so its tops,
        // up to about 15 m, clear the canopy (5.5 m at 11 m) from the deck as the film's do, tinted
        // the film's dark slate-navy. Shots 3 and 5, which look out over the campus, don't have it (Cue).
        void Treeline(GameObject model)
        {
            var source = model.GetComponentsInChildren<MeshFilter>(true).FirstOrDefault(f => f.name == "mountain_around");
            var scene = GameObject.Find("mountain_around");
            var sceneRenderer = scene ? scene.GetComponent<MeshRenderer>() : null;
            var look = sceneRenderer ? sceneRenderer.sharedMaterial : null;
            if (!source || !source.sharedMesh || !look) return;
            var mesh = source.sharedMesh;
            treeline = new GameObject("Hills (show)");
            treeline.transform.SetParent(transform, false);
            const float scale = 0.12f;
            // The scene stands the Z-up model up with a tilt about x (rot (270, 0, 0) in the world);
            // the ring takes that tilt in this set's frame, so its tallest hills stand behind the bank.
            var turn = Quaternion.Euler(scene.transform.eulerAngles.x, 0, 0);
            var centre = turn * mesh.bounds.center;
            float bottom = Min((turn * mesh.bounds.min).y, (turn * mesh.bounds.max).y);
            treeline.transform.localRotation = turn;
            const float stretch = 0.2f;
            // (The model is Z-up: its local z is the height.)
            treeline.transform.localScale = new Vector3(scale, scale, stretch);
            treeline.transform.localPosition = new Vector3(-centre.x, 0, -centre.z) * scale - Vector3.up * (bottom * stretch);
            treeline.AddComponent<MeshFilter>().sharedMesh = mesh;
            hills = Tinted(look, " (show)", new Color(1.9f, 2.3f, 3), 1);
            treeline.AddComponent<MeshRenderer>().sharedMaterial = hills;
            treeline.SetActive(false);
        }

        // The film's night is thick with small stars, more than stage 38's dome shows: soft round
        // points 150 m out, above the horizon, added on top after the sky is drawn (the transparent
        // queue), white to pale blue. (The game's dome is centred on the campus, 150 m away, so its
        // far side is only some 240 m from the stage.)
        GameObject Stars()
        {
            var shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (!shader) return null;
            const int size = 16;
            starDot = new Texture2D(size, size, TextureFormat.RGBA32, true) { wrapMode = TextureWrapMode.Clamp };
            for (int y = 0; y < size; y++)
            for (int x = 0; x < size; x++)
            {
                float r = new Vector2(x + 0.5f - size / 2f, y + 0.5f - size / 2f).magnitude / (size / 2f);
                float glow = Pow(Clamp01(1 - r), 2.2f);
                starDot.SetPixel(x, y, new Color(glow, glow, glow, glow));
            }
            // (Mipmapped, so a star a pixel or two across holds steady as the camera moves.)
            starDot.Apply(true);
            starMaterial = new Material(shader) { name = "Show stars" };
            starMaterial.SetTexture("_BaseMap", starDot);
            starMaterial.SetColor("_BaseColor", new Color(1, 1.05f, 1.15f));
            // Additive and transparent, after the sky, without writing depth.
            starMaterial.SetFloat("_Surface", 1);
            starMaterial.SetFloat("_Blend", 2);
            starMaterial.SetFloat("_SrcBlend", (float)UnityEngine.Rendering.BlendMode.One);
            starMaterial.SetFloat("_DstBlend", (float)UnityEngine.Rendering.BlendMode.One);
            starMaterial.SetFloat("_ZWrite", 0);
            starMaterial.SetFloat("_Cull", 0);
            starMaterial.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
            starMaterial.renderQueue = (int)UnityEngine.Rendering.RenderQueue.Transparent;
            var rng = new System.Random(5);
            var quads = new StageMesh();
            for (int n = 0; n < 5200; n++)
            {
                float azimuth = (float)rng.NextDouble() * 2 * PI;
                float rise = Asin(Lerp(0.05f, 1, (float)rng.NextDouble()));
                var dir = new Vector3(Cos(rise) * Sin(azimuth), Sin(rise), Cos(rise) * Cos(azimuth));
                var right = Vector3.Cross(Vector3.up, dir).normalized;
                var up = Vector3.Cross(dir, right);
                float half = 0.18f + 0.32f * (float)(rng.NextDouble() * rng.NextDouble());
                var centre = dir * 150;
                quads.Patch(centre + (-right - up) * half, centre + (right - up) * half,
                    centre + (right + up) * half, centre + (-right + up) * half, new Rect(0, 0, 1, 1));
            }
            starMesh = quads.Finish("Show stars");
            var go = new GameObject("Stars (show)");
            go.transform.SetParent(transform, false);
            go.transform.rotation = Quaternion.identity;
            go.AddComponent<MeshFilter>().sharedMesh = starMesh;
            var renderer = go.AddComponent<MeshRenderer>();
            renderer.sharedMaterial = starMaterial;
            renderer.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            return go;
        }

        // A copy of a material with its tint and intensity scaled.
        static Material Tinted(Material source, string suffix, Color tint, float intensity)
        {
            var copy = new Material(source) { name = source.name + suffix };
            copy.SetColor("_BaseColor", source.GetColor("_BaseColor") * tint);
            if (copy.HasProperty("_BaseColor_intensity"))
                copy.SetFloat("_BaseColor_intensity", source.GetFloat("_BaseColor_intensity") * intensity);
            return copy;
        }

        void OnDestroy()
        {
            Destroy(lighting);
            Destroy(showLighting);
            Destroy(showBlossom);
            Destroy(crimson);
            Destroy(hills);
            Destroy(starMaterial);
            Destroy(starDot);
            Destroy(starMesh);
            Destroy(lens);
            Destroy(cabinet);
            Destroy(housing);
            Destroy(stand);
        }
    }
}
