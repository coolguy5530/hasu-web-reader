using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace HasuCampus
{
    /// <summary>
    /// A stage's audience: stage 38's ("The Buds' crowd" on the road in from the main gate, M7 #7), and since M17c (#66)
    /// the 2nd music hall's in each of its versions (26, 33, 35, 37, 39). Reads the game's exported crowd layout
    /// (live/crowd/3d_stage_NN_audience.json, format live-audience-stage/1) from AssetStore.Root and clones the 7 base
    /// character Animator rigs directly from the loaded 3d_stage_NN scene.
    ///
    /// Follows the game's AudienceRenderer / AudienceCullingAndLODComputeShader pipeline:
    /// - Frustum-cull each seat's 1.0 x 3.6 x 1.0 m bounds against the camera.
    /// - Every visible seat draws left and right penlights anchored to the base rig's animated hand bones
    ///   (CalculateRelativeMatrix, RVA 0x501D34C) with Custom/IndirectUnlit/AudiencePenlight's exact hash01.
    /// - Projected height picks LOD0 (baked SkinnedMeshRenderer), LOD1 (static cutout card), or far penlights only.
    ///
    /// Presence & mobile rules (user-approved 2026-12-24):
    ///   Visible == Available && (UserEnabled || (PerformanceActive && !IsMobile))
    /// Off by default while roaming (and off by default on phones even during performances), walk-through (zero
    /// colliders), and zero CPU/GPU cost when hidden.
    /// </summary>
    public sealed class CampusCrowd : MonoBehaviour
    {
        /// <summary>The Buds' stage, the campus's crowd.</summary>
        public const string Campus = "3d_stage_38";
        const string ExpectedFormat = "live-audience-stage/1";
        const int BatchSize = 1023;
        const int MaxColors = 128;
        const int MaxAreas = 16;
        const int MaxColorsPerArea = 20;
        const float SaltLeft = 3210f;  // 0xc8a
        const float SaltRight = 1234f; // 0x4d2

        static readonly Color DefaultBodyColor = new Color(0.149f, 0.149f, 0.149f, 1f);
        static readonly Vector3 CullBoxSize = new Vector3(1f, 3.6f, 1f);

        static readonly int MainTexId = Shader.PropertyToID("_MainTex");
        static readonly int BaseColorId = Shader.PropertyToID("_BaseColor");
        static readonly int CutoffId = Shader.PropertyToID("_Cutoff");
        static readonly int CullId = Shader.PropertyToID("_Cull");
        static readonly int EmissionTextureId = Shader.PropertyToID("_EmissionTexture");
        static readonly int EmissionStrengthId = Shader.PropertyToID("_EmissionStrength");
        static readonly int SaltId = Shader.PropertyToID("_Salt");
        static readonly int RelativeMatrixId = Shader.PropertyToID("_PenlightRelativeMatrix");
        static readonly int ColorsId = Shader.PropertyToID("_Colors");
        static readonly int OffsetId = Shader.PropertyToID("_Offset");
        static readonly int LengthId = Shader.PropertyToID("_Length");
        static readonly int NextOffsetId = Shader.PropertyToID("_NextOffset");
        static readonly int NextLengthId = Shader.PropertyToID("_NextLength");
        static readonly int TransitionRateId = Shader.PropertyToID("_TransitionRate");
        static readonly int SeatIndexId = Shader.PropertyToID("_SeatIndex");
        static readonly int AreaIndexId = Shader.PropertyToID("_AreaIndex");

        /// <summary>Override for tests; null uses Application.isMobilePlatform.</summary>
        public static bool? MobileOverride;

        public bool Available { get; private set; }
        public bool UserEnabled { get; private set; }
        public bool PerformanceActive { get; private set; }
        public bool IsMobile => MobileOverride ?? Application.isMobilePlatform;
        public bool Visible => Available && (UserEnabled || (PerformanceActive && !IsMobile));
        public int SeatCount { get; private set; }
        public int BaseCount { get; private set; }
        public int DrawnLod0 { get; private set; }
        public int DrawnLod1 { get; private set; }
        public int DrawnPenlights { get; private set; }
        public Color BodyColor { get; private set; } = DefaultBodyColor;

        struct Seat
        {
            public Matrix4x4 matrix;
            public Vector3 pos;
            public int areaIndex;
            public int seatIndex;
        }

        sealed class BaseRig
        {
            public Transform root;
            public Animator animator;
            public SkinnedMeshRenderer skinned;
            public Mesh bakedMesh;
            public Mesh lod1Mesh;
            public Material bodyMat;
            public Material cardMat;
            public Transform handL;
            public Transform handR;
            public Mesh penMeshL;
            public Mesh penMeshR;
            public Material penMatL;
            public Material penMatR;
            public readonly List<Seat> seats = new List<Seat>();
            public readonly List<Matrix4x4> lod0Matrices = new List<Matrix4x4>();
            public readonly List<Matrix4x4> lod1Matrices = new List<Matrix4x4>();
            public readonly List<Matrix4x4> penMatrices = new List<Matrix4x4>();
            public readonly List<float> penSeats = new List<float>();
            public readonly List<float> penAreas = new List<float>();
        }

        readonly List<BaseRig> bases = new List<BaseRig>();
        readonly List<Material> bodyMaterials = new List<Material>();
        readonly List<Material> penlightMaterials = new List<Material>();
        readonly List<Material> ownedMaterials = new List<Material>();
        readonly List<Mesh> ownedMeshes = new List<Mesh>();
        readonly List<Texture2D> ownedTextures = new List<Texture2D>();
        readonly List<Vector4[]> defaultAreaColors = new List<Vector4[]>();
        readonly List<int> areaIds = new List<int>();
        Vector3[] allSeatPositions = Array.Empty<Vector3>();

        GameObject rigHolder;
        float lod0Threshold = 0.08f;
        float lod1Threshold = 0.01f;
        bool lastVisible;

        // Pre-allocated scratch buffers so culling and DrawMeshInstanced allocate zero GC per frame.
        readonly Plane[] frustumPlanes = new Plane[6];
        readonly Matrix4x4[] batchMatrices = new Matrix4x4[BatchSize];
        readonly float[] batchSeatIndices = new float[BatchSize];
        readonly float[] batchAreaIndices = new float[BatchSize];
        MaterialPropertyBlock penlightMpb;

        readonly Vector4[] packedColors = new Vector4[MaxColors];
        readonly float[] packedOffset = new float[MaxAreas];
        readonly float[] packedLength = new float[MaxAreas];
        readonly float[] packedNextOffset = new float[MaxAreas];
        readonly float[] packedNextLength = new float[MaxAreas];

        // The parsed crowd JSONs by path, kept across visits (each return to the campus or a hall builds its crowd again).
        static readonly Dictionary<string, (DateTime time, JObject json)> cachedJson = new Dictionary<string, (DateTime, JObject)>();

        /// <summary>The stage the crowd stands at ("3d_stage_38").</summary>
        public string Stage { get; private set; } = Campus;

        /// <summary>A stage's crowd layout (3d_stage_NN_audience.json), or null without it (the venues' reach reads its seats too).</summary>
        internal static JObject Layout(string stage = Campus)
        {
            string path = Path.Combine(AssetStore.Root, "live", "crowd", $"{stage}_audience.json");
            try { return File.Exists(path) ? ReadJson(path) : null; }
            catch (Exception e) { Debug.LogWarning($"[campus] {path}: {e.Message}"); return null; }
        }

        static JObject ReadJson(string path)
        {
            var time = File.GetLastWriteTimeUtc(path);
            if (!cachedJson.TryGetValue(path, out var c) || c.time != time)
                cachedJson[path] = c = (time, JObject.Parse(File.ReadAllText(path)));
            return c.json;
        }

        /// <summary>
        /// An area's seats' footprint (x, z) with their axis offsets and a margin round them, and the seats' mean floor
        /// height: where a venue's Start performance is (The Buds' and the 2nd hall's front block, area 0); false without it.
        /// </summary>
        internal static bool AreaBounds(JObject layout, int area, float margin, out Rect bounds, out float y)
        {
            bounds = default;
            y = 0;
            var a = (layout?["areas"] as JArray)?.FirstOrDefault(x => (int?)x["area"] == area);
            if (!(a?["seats"] is JArray seats) || seats.Count == 0) return false;
            float x0 = float.MaxValue, x1 = float.MinValue, z0 = float.MaxValue, z1 = float.MinValue, ys = 0;
            foreach (var s in seats)
            {
                float x = (float)s[0], z = (float)s[2];
                x0 = Mathf.Min(x0, x); x1 = Mathf.Max(x1, x); z0 = Mathf.Min(z0, z); z1 = Mathf.Max(z1, z);
                ys += (float)s[1];
            }
            var ax = a["axisOffset"] as JArray;
            float Off(int k, int end) => ax != null && ax.Count > k ? (float)ax[k][end] : 0;
            y = ys / seats.Count;
            bounds = Rect.MinMaxRect(x0 + Off(0, 0) - margin, z0 + Off(2, 0) - margin, x1 + Off(0, 1) + margin, z1 + Off(2, 1) + margin);
            return true;
        }

        /// <summary>
        /// Build a stage's crowd (stage 38's by default) from AssetStore.Root/live/crowd/&lt;stage&gt;_audience.json and the
        /// loaded scene's base character Animators. Returns a dormant component (Available == false) if the crowd JSON is missing.
        /// </summary>
        public static CampusCrowd Load(Scene placeScene, bool initialUserEnabled = false, string stage = Campus)
        {
            var go = new GameObject(stage == Campus ? "The Buds Crowd" : $"Crowd ({stage})");
            if (placeScene.IsValid() && placeScene.isLoaded) SceneManager.MoveGameObjectToScene(go, placeScene);
            var crowd = go.AddComponent<CampusCrowd>();
            crowd.Stage = stage;
            crowd.UserEnabled = initialUserEnabled;
            crowd.Initialize(placeScene);
            return crowd;
        }

        void Initialize(Scene placeScene)
        {
            penlightMpb = new MaterialPropertyBlock();

            string jsonPath = Path.Combine(AssetStore.Root, "live", "crowd", $"{Stage}_audience.json");
            if (!File.Exists(jsonPath))
            {
                Debug.LogWarning($"[campus] Crowd data missing at {jsonPath}; staying dormant.");
                return;
            }

            JObject json;
            try
            {
                json = ReadJson(jsonPath);
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[campus] Failed to parse {jsonPath} ({e.Message}); staying dormant.");
                return;
            }

            string format = (string)json["format"];
            if (format != ExpectedFormat)
            {
                Debug.LogWarning($"[campus] Unexpected crowd format '{format}' in {jsonPath} (expected '{ExpectedFormat}'); staying dormant.");
                return;
            }

            var bodyShader = Shader.Find("HasuCampus/AudienceBody");
            var penShader = Shader.Find("HasuCampus/AudiencePenlight");
            if (bodyShader == null || penShader == null)
            {
                Debug.LogWarning("[campus] Missing HasuCampus/AudienceBody or HasuCampus/AudiencePenlight shader; crowd staying dormant.");
                return;
            }

            var lodArr = json["lod"] as JArray;
            if (lodArr != null && lodArr.Count >= 2)
            {
                lod0Threshold = (float)lodArr[0];
                lod1Threshold = (float)lodArr[1];
            }

            string stagePrefix = ((string)json["stage"] ?? Stage) + "_audience_";
            var loadedTextures = Resources.FindObjectsOfTypeAll<Texture2D>();
            var bodyTex = ResolveTexture((string)json["body"]?["textures"]?["_MainTex"], stagePrefix, loadedTextures);
            var cardTex = ResolveTexture((string)json["card"]?["textures"]?["_MainTex"], stagePrefix, loadedTextures) ?? bodyTex;
            var penTexL = ResolveTexture((string)json["penlightL"]?["textures"]?["_EmissionTexture"], stagePrefix, loadedTextures);
            var penTexR = ResolveTexture((string)json["penlightR"]?["textures"]?["_EmissionTexture"], stagePrefix, loadedTextures) ?? penTexL;

            float cardCutoff = ReadFloat(json["card"]?["floats"], "_Cutoff", 0.5f);
            float emitStrengthL = ReadFloat(json["penlightL"]?["floats"], "_EmissionStrength", 2f);
            float emitStrengthR = ReadFloat(json["penlightR"]?["floats"], "_EmissionStrength", 2f);

            var sharedBodyMat = CreateBodyMaterial(bodyShader, bodyTex, -1f, CullMode.Back, "AudienceBody_LOD0");
            var sharedCardMat = CreateBodyMaterial(bodyShader, cardTex, cardCutoff, CullMode.Off, "AudienceBody_LOD1");

            var penlightMeshes = BuildPenlightMeshes(json["penlightMeshes"] as JArray);

            // Collect all scene Animators once; match bases[i].root in order (consuming matched objects).
            var sceneAnimators = new List<Animator>();
            if (placeScene.IsValid() && placeScene.isLoaded)
            {
                foreach (var rootGo in placeScene.GetRootGameObjects())
                    sceneAnimators.AddRange(rootGo.GetComponentsInChildren<Animator>(true));
            }

            rigHolder = new GameObject("BaseRigs");
            rigHolder.transform.SetParent(transform, false);

            var basesArr = json["bases"] as JArray;
            var ownMatCache = new Dictionary<string, Material>();
            int resolvedBases = 0;

            if (basesArr != null)
            {
                for (int i = 0; i < basesArr.Count; i++)
                {
                    var bToken = basesArr[i] as JObject;
                    var rig = new BaseRig { bodyMat = sharedBodyMat, cardMat = sharedCardMat };
                    bases.Add(rig);
                    if (bToken == null) continue;

                    string rootName = (string)bToken["root"];
                    int matchIdx = FindAnimatorIndex(sceneAnimators, rootName);
                    if (matchIdx < 0)
                    {
                        Debug.LogWarning($"[campus] Crowd base {i} ('{rootName}') not found in {placeScene.name}.");
                        continue;
                    }

                    var origAnim = sceneAnimators[matchIdx];
                    sceneAnimators.RemoveAt(matchIdx);

                    var clone = Instantiate(origAnim.gameObject, rigHolder.transform, false);
                    clone.name = $"Base_{i}_{rootName}";
                    clone.SetActive(true);

                    // Strip any colliders immediately so the crowd is strictly walk-through.
                    foreach (var col in clone.GetComponentsInChildren<Collider>(true)) DestroyImmediate(col);

                    foreach (var r in clone.GetComponentsInChildren<Renderer>(true))
                    {
                        r.enabled = false;
                        if (r is SkinnedMeshRenderer smr) smr.updateWhenOffscreen = true;
                    }

                    var anim = clone.GetComponent<Animator>();
                    foreach (var a in clone.GetComponentsInChildren<Animator>(true))
                    {
                        a.fireEvents = false;
                        a.cullingMode = AnimatorCullingMode.AlwaysAnimate;
                        a.enabled = false;
                    }

                    rig.root = clone.transform;
                    rig.animator = anim;

                    string lod0Name = (string)bToken["lod0"];
                    string lod1Name = (string)bToken["lod1"];
                    string handLName = (string)bToken["handL"];
                    string handRName = (string)bToken["handR"];
                    bool ownTexture = (bool?)bToken["ownTexture"] == true;

                    var lod0Tr = FindDescendant(clone.transform, lod0Name);
                    var skinned = lod0Tr != null ? lod0Tr.GetComponent<SkinnedMeshRenderer>() : clone.GetComponentInChildren<SkinnedMeshRenderer>(true);
                    if (skinned != null)
                    {
                        ActivateChain(skinned.transform, clone.transform);
                        skinned.enabled = false;
                        skinned.updateWhenOffscreen = true;
                        rig.skinned = skinned;
                        rig.bakedMesh = new Mesh { name = $"CrowdBaked_{i}" };
                        rig.bakedMesh.MarkDynamic();
                        ownedMeshes.Add(rig.bakedMesh);
                        if (ownTexture)
                        {
                            var ownTex = MainTextureOf(skinned.sharedMaterial);
                            if (ownTex != null) rig.bodyMat = GetOrCreateOwnMaterial(ownMatCache, bodyShader, ownTex, -1f, CullMode.Back, "LOD0");
                        }
                    }

                    var lod1Tr = FindDescendant(clone.transform, lod1Name);
                    var lod1Filter = lod1Tr != null ? lod1Tr.GetComponent<MeshFilter>() : null;
                    if (lod1Filter != null && lod1Filter.sharedMesh != null)
                    {
                        rig.lod1Mesh = lod1Filter.sharedMesh;
                        if (ownTexture)
                        {
                            var lod1Renderer = lod1Tr.GetComponent<MeshRenderer>();
                            var ownTex = lod1Renderer != null ? MainTextureOf(lod1Renderer.sharedMaterial) : null;
                            if (ownTex != null) rig.cardMat = GetOrCreateOwnMaterial(ownMatCache, bodyShader, ownTex, cardCutoff, CullMode.Off, "LOD1");
                        }
                    }

                    rig.handL = FindHandBone(skinned, clone.transform, handLName);
                    rig.handR = FindHandBone(skinned, clone.transform, handRName);

                    int penLIdx = bToken["penlightL"] != null && bToken["penlightL"].Type != JTokenType.Null ? (int)bToken["penlightL"] : -1;
                    int penRIdx = bToken["penlightR"] != null && bToken["penlightR"].Type != JTokenType.Null ? (int)bToken["penlightR"] : -1;
                    if (rig.handL != null && penLIdx >= 0 && penLIdx < penlightMeshes.Count)
                    {
                        rig.penMeshL = penlightMeshes[penLIdx];
                        rig.penMatL = CreatePenlightMaterial(penShader, penTexL, emitStrengthL, SaltLeft, $"AudiencePenlightL_{i}");
                    }
                    if (rig.handR != null && penRIdx >= 0 && penRIdx < penlightMeshes.Count)
                    {
                        rig.penMeshR = penlightMeshes[penRIdx];
                        rig.penMatR = CreatePenlightMaterial(penShader, penTexR, emitStrengthR, SaltRight, $"AudiencePenlightR_{i}");
                    }

                    resolvedBases++;
                }
            }

            // Parse areas, default penlight palettes, and seats (all in Unity left-handed space).
            var seatPosList = new List<Vector3>();
            var areasArr = json["areas"] as JArray;
            int seatNo = 0;
            if (areasArr != null)
            {
                for (int ai = 0; ai < areasArr.Count; ai++)
                {
                    var areaObj = areasArr[ai] as JObject;
                    if (areaObj == null) continue;

                    int areaSlot = defaultAreaColors.Count;
                    if (areaSlot == MaxAreas)
                        Debug.LogWarning($"[campus] Crowd has more than {MaxAreas} areas; the ones past it take area {MaxAreas - 1}'s penlight colours.");
                    float xMin = 0f, xMax = 0f, yMin = 0f, yMax = 0f, zMin = 0f, zMax = 0f;
                    var ax = areaObj["axisOffset"] as JArray;
                    if (ax != null && ax.Count >= 3)
                    {
                        ReadRange(ax[0] as JArray, out xMin, out xMax);
                        ReadRange(ax[1] as JArray, out yMin, out yMax);
                        ReadRange(ax[2] as JArray, out zMin, out zMax);
                    }

                    defaultAreaColors.Add(ReadPenlightColors(areaObj["penlightColors"] as JArray));
                    areaIds.Add((int?)areaObj["area"] ?? ai);

                    var seatsArr = areaObj["seats"] as JArray;
                    if (seatsArr == null) continue;
                    var perBase = new int[bases.Count];

                    for (int si = 0; si < seatsArr.Count; si++)
                    {
                        var s = seatsArr[si] as JArray;
                        seatNo++;
                        if (s == null || s.Count < 5) continue;
                        int bi = (int)s[4];
                        if (bi < 0 || bi >= bases.Count || bases[bi].root == null) continue;

                        float x = (float)s[0];
                        float y = (float)s[1];
                        float z = (float)s[2];
                        float ry = (float)s[3];
                        float rx = s.Count > 5 && s[5].Type != JTokenType.Null ? (float)s[5] : 0f;
                        float rz = s.Count > 6 && s[6].Type != JTokenType.Null ? (float)s[6] : 0f;

                        float ox = xMin + (xMax - xMin) * DeterministicRand(seatNo, 0);
                        float oy = yMin + (yMax - yMin) * DeterministicRand(seatNo, 1);
                        float oz = zMin + (zMax - zMin) * DeterministicRand(seatNo, 2);

                        var pos = new Vector3(x, y, z);
                        var worldPos = new Vector3(x + ox, y + oy, z + oz);
                        var mat = Matrix4x4.TRS(worldPos, Quaternion.Euler(rx, ry, rz), Vector3.one);

                        int localIndex = perBase[bi]++;
                        bases[bi].seats.Add(new Seat
                        {
                            matrix = mat,
                            pos = pos,
                            areaIndex = areaSlot,
                            seatIndex = localIndex,
                        });
                        seatPosList.Add(worldPos);
                    }
                }
            }

            allSeatPositions = seatPosList.ToArray();
            SeatCount = allSeatPositions.Length;
            BaseCount = resolvedBases;

            if (SeatCount == 0 || BaseCount == 0)
            {
                Debug.LogWarning($"[campus] Crowd had {BaseCount} bases and {SeatCount} seats; staying dormant.");
                return;
            }

            ResetPenlightColors();
            SetBodyColor(null);
            Available = true;
            lastVisible = !Visible; // force ApplyVisibility on initial setup
            ApplyVisibility(Visible);

            Debug.Log($"[campus] crowd ({Stage}) ready: {BaseCount} bases, {SeatCount} seats across {defaultAreaColors.Count} areas (visible: {Visible})");
        }

        // ------------------------------------------------------------------ public API & M17 #34 hooks

        public void ToggleUserEnabled() => SetUserEnabled(!UserEnabled);

        public void SetUserEnabled(bool enabled)
        {
            UserEnabled = enabled;
            SyncVisibility();
        }

        /// <summary>Hook for the stage's performances (#34 / #6): shows crowd on non-mobile unless user opted in.</summary>
        public void SetPerformanceActive(bool active)
        {
            PerformanceActive = active;
            SyncVisibility();
        }

        /// <summary>Hook for AudienceBodyColorTrack (#34): sets body & card tint, or restores default 0.149 grey.</summary>
        public void SetBodyColor(Color? color)
        {
            BodyColor = color ?? DefaultBodyColor;
            for (int i = 0; i < bodyMaterials.Count; i++)
                bodyMaterials[i].SetColor(BaseColorId, BodyColor);
        }

        /// <summary>Hook for AudiencePenlightTrack (#34): applies one uniform color list to all areas (null restores venue defaults).</summary>
        public void SetPenlightColors(IReadOnlyList<Color> colors, float transitionRate = 1f)
        {
            if (colors == null)
            {
                ResetPenlightColors();
                return;
            }
            var vecs = new Vector4[Mathf.Min(colors.Count, MaxColorsPerArea)];
            for (int i = 0; i < vecs.Length; i++) vecs[i] = colors[i];
            SetPenlightColors(vecs, vecs, transitionRate);
        }

        /// <summary>Hook for AudiencePenlightTrack (#34): transitions all areas from one HDR color list to another.</summary>
        public void SetPenlightColors(IReadOnlyList<Vector4> fromColors, IReadOnlyList<Vector4> toColors, float transitionRate)
        {
            int areaCount = Mathf.Min(defaultAreaColors.Count, MaxAreas);
            var fromPerArea = new IReadOnlyList<Vector4>[areaCount];
            var toPerArea = new IReadOnlyList<Vector4>[areaCount];
            for (int i = 0; i < areaCount; i++)
            {
                fromPerArea[i] = fromColors ?? defaultAreaColors[i];
                toPerArea[i] = toColors ?? defaultAreaColors[i];
            }
            SetPenlightColors(fromPerArea, toPerArea, transitionRate);
        }

        /// <summary>Hook for AudiencePenlightTrack (#34): transitions per-area HDR color lists with the game's _TransitionRate.</summary>
        public void SetPenlightColors(IReadOnlyList<IReadOnlyList<Vector4>> fromPerArea, IReadOnlyList<IReadOnlyList<Vector4>> toPerArea, float transitionRate)
        {
            Array.Clear(packedColors, 0, packedColors.Length);
            Array.Clear(packedOffset, 0, packedOffset.Length);
            Array.Clear(packedLength, 0, packedLength.Length);
            Array.Clear(packedNextOffset, 0, packedNextOffset.Length);
            Array.Clear(packedNextLength, 0, packedNextLength.Length);

            var shared = new Dictionary<string, (int offset, int length)>();
            int cursor = 0;
            PackAreaColors(fromPerArea, packedOffset, packedLength, shared, ref cursor);
            PackAreaColors(toPerArea, packedNextOffset, packedNextLength, shared, ref cursor);

            float rate = Mathf.Clamp01(transitionRate);
            for (int i = 0; i < penlightMaterials.Count; i++)
            {
                var mat = penlightMaterials[i];
                mat.SetVectorArray(ColorsId, packedColors);
                mat.SetFloatArray(OffsetId, packedOffset);
                mat.SetFloatArray(LengthId, packedLength);
                mat.SetFloatArray(NextOffsetId, packedNextOffset);
                mat.SetFloatArray(NextLengthId, packedNextLength);
                mat.SetFloat(TransitionRateId, rate);
            }
        }

        /// <summary>Restore the venue's default per-area HDR penlight palettes from its 3d_stage_NN_audience.json.</summary>
        public void ResetPenlightColors()
        {
            var perArea = new IReadOnlyList<Vector4>[defaultAreaColors.Count];
            for (int i = 0; i < defaultAreaColors.Count; i++) perArea[i] = defaultAreaColors[i];
            SetPenlightColors(perArea, perArea, 1f);
        }

        /// <summary>The areas' ids (the JSON's `area`, which a penlight clip in area mode names), in the order the colour lists take.</summary>
        public IReadOnlyList<int> AreaIds => areaIds;

        /// <summary>An area's own HDR penlight palette (its 3d_stage_NN_audience.json), by its index in AreaIds.</summary>
        public IReadOnlyList<Vector4> DefaultAreaColors(int area) => defaultAreaColors[area];

        /// <summary>How many base rigs the JSON lists (a trigger's base index; those not found in the scene do nothing).</summary>
        public int BaseSlots => bases.Count;

        /// <summary>The penlights' _TransitionRate alone (AudiencePenlightMixerBehaviour each frame), the lists left as set.</summary>
        public void SetPenlightTransition(float rate)
        {
            rate = Mathf.Clamp01(rate);
            for (int i = 0; i < penlightMaterials.Count; i++) penlightMaterials[i].SetFloat(TransitionRateId, rate);
        }

        /// <summary>The base rigs back in their controller's default state at normal speed (a segment's timeline stopping).</summary>
        public void ResetAnimation()
        {
            foreach (var rig in bases)
            {
                if (rig.animator == null) continue;
                rig.animator.speed = 1;
                if (!rig.animator.isActiveAndEnabled) continue;
                rig.animator.Rebind();
                rig.animator.Update(0);
            }
        }

        /// <summary>Hook for AudienceAnimationTrack (#34): fires an Animator trigger on a base rig at the given speed.</summary>
        public void TriggerAnimation(int baseIndex, string triggerName, float speed = 1f)
        {
            if (baseIndex < 0 || baseIndex >= bases.Count || string.IsNullOrEmpty(triggerName)) return;
            var anim = bases[baseIndex].animator;
            if (anim == null) return;
            anim.speed = speed;
            anim.SetTrigger(triggerName);
        }

        /// <summary>Deterministic world position of seat `index` (for tests and camera framing).</summary>
        public Vector3 SampleSeatWorldPosition(int index)
        {
            if (allSeatPositions.Length == 0) return Vector3.zero;
            return allSeatPositions[Mathf.Clamp(index, 0, allSeatPositions.Length - 1)];
        }

        /// <summary>Current relative hand-to-character matrix of a base rig (for animation verification in tests).</summary>
        public Matrix4x4 GetPenlightRelativeMatrix(int baseIndex, bool rightHand = false)
        {
            if (baseIndex < 0 || baseIndex >= bases.Count) return Matrix4x4.identity;
            var rig = bases[baseIndex];
            var hand = rightHand ? rig.handR : rig.handL;
            if (rig.root == null || hand == null) return Matrix4x4.identity;
            return CalculateRelativeMatrix(rig.root, hand);
        }

        /// <summary>Current baked LOD0 vertex sample for a base rig (for animation verification in tests).</summary>
        public Vector3 SampleBakedVertex(int baseIndex, int vertexIndex = 0)
        {
            if (baseIndex < 0 || baseIndex >= bases.Count) return Vector3.zero;
            var mesh = bases[baseIndex].bakedMesh;
            if (mesh == null || mesh.vertexCount == 0) return Vector3.zero;
            var verts = mesh.vertices;
            return verts[Mathf.Clamp(vertexIndex, 0, verts.Length - 1)];
        }

        // ------------------------------------------------------------------ lifecycle & rendering

        void OnEnable() => RenderPipelineManager.beginCameraRendering += BeforeCamera;
        void OnDisable() => RenderPipelineManager.beginCameraRendering -= BeforeCamera;

        // (MobileOverride, a test's, can change behind the setters' backs)
        void LateUpdate() => SyncVisibility();

        /// <summary>
        /// Every render of the main camera (its own each frame, and a test's picture): culled and drawn for where the
        /// camera is now, after FollowCamera's LateUpdate has moved it, as the game culls each frame on the GPU.
        /// </summary>
        void BeforeCamera(ScriptableRenderContext context, Camera cam)
        {
            if (cam.cameraType == CameraType.Game && cam == Camera.main) Submit(cam);
        }

        /// <summary>
        /// Cull seats against `cam`, bake visible LOD0 rigs, update penlight hand matrices, and submit chunked
        /// Graphics.DrawMeshInstanced batches for `cam`.
        /// </summary>
        void Submit(Camera cam)
        {
            SyncVisibility();
            if (!Visible || cam == null) return;

            GeometryUtility.CalculateFrustumPlanes(cam, frustumPlanes);
            Vector3 camPos = cam.transform.position;
            float tanHalfFov = Mathf.Max(Mathf.Tan(cam.fieldOfView * 0.5f * Mathf.Deg2Rad), 1e-4f);
            float projFactor = 1.6f / (2f * tanHalfFov);

            int totalLod0 = 0;
            int totalLod1 = 0;
            int totalPenlights = 0;

            for (int bi = 0; bi < bases.Count; bi++)
            {
                var rig = bases[bi];
                if (rig.root == null || rig.seats.Count == 0) continue;

                rig.lod0Matrices.Clear();
                rig.lod1Matrices.Clear();
                rig.penMatrices.Clear();
                rig.penSeats.Clear();
                rig.penAreas.Clear();

                for (int si = 0; si < rig.seats.Count; si++)
                {
                    var seat = rig.seats[si];
                    if (!GeometryUtility.TestPlanesAABB(frustumPlanes, new Bounds(seat.pos, CullBoxSize))) continue;

                    rig.penMatrices.Add(seat.matrix);
                    rig.penSeats.Add(seat.seatIndex);
                    rig.penAreas.Add(seat.areaIndex);

                    float dist = Mathf.Max(Vector3.Distance(seat.pos, camPos), 0.01f);
                    float size = projFactor / dist;
                    if (size >= lod0Threshold && rig.skinned != null && rig.bakedMesh != null)
                        rig.lod0Matrices.Add(seat.matrix);
                    else if (size >= lod1Threshold && rig.lod1Mesh != null)
                        rig.lod1Matrices.Add(seat.matrix);
                }

                if (rig.lod0Matrices.Count > 0 && rig.skinned != null && rig.bakedMesh != null)
                {
                    rig.skinned.BakeMesh(rig.bakedMesh);
                    DrawBatched(rig.bakedMesh, rig.bodyMat, rig.lod0Matrices, cam);
                    totalLod0 += rig.lod0Matrices.Count;
                }

                if (rig.lod1Matrices.Count > 0 && rig.lod1Mesh != null)
                {
                    DrawBatched(rig.lod1Mesh, rig.cardMat, rig.lod1Matrices, cam);
                    totalLod1 += rig.lod1Matrices.Count;
                }

                if (rig.penMatrices.Count > 0)
                {
                    if (rig.handL != null && rig.penMeshL != null && rig.penMatL != null)
                    {
                        rig.penMatL.SetMatrix(RelativeMatrixId, CalculateRelativeMatrix(rig.root, rig.handL));
                        DrawPenlightsBatched(rig.penMeshL, rig.penMatL, rig.penMatrices, rig.penSeats, rig.penAreas, cam);
                        totalPenlights += rig.penMatrices.Count;
                    }
                    if (rig.handR != null && rig.penMeshR != null && rig.penMatR != null)
                    {
                        rig.penMatR.SetMatrix(RelativeMatrixId, CalculateRelativeMatrix(rig.root, rig.handR));
                        DrawPenlightsBatched(rig.penMeshR, rig.penMatR, rig.penMatrices, rig.penSeats, rig.penAreas, cam);
                        totalPenlights += rig.penMatrices.Count;
                    }
                }
            }

            DrawnLod0 = totalLod0;
            DrawnLod1 = totalLod1;
            DrawnPenlights = totalPenlights;
        }

        void SyncVisibility()
        {
            if (!Available) return;
            bool vis = Visible;
            if (vis != lastVisible) ApplyVisibility(vis);
        }

        void ApplyVisibility(bool vis)
        {
            lastVisible = vis;
            for (int i = 0; i < bases.Count; i++)
            {
                if (bases[i].animator != null) bases[i].animator.enabled = vis;
            }
            if (!vis)
            {
                DrawnLod0 = 0;
                DrawnLod1 = 0;
                DrawnPenlights = 0;
            }
        }

        void DrawBatched(Mesh mesh, Material mat, List<Matrix4x4> matrices, Camera cam)
        {
            if (mesh == null || mat == null || mesh.subMeshCount == 0) return;
            int total = matrices.Count;
            for (int offset = 0; offset < total; offset += BatchSize)
            {
                int count = Mathf.Min(BatchSize, total - offset);
                matrices.CopyTo(offset, batchMatrices, 0, count);
                Graphics.DrawMeshInstanced(mesh, 0, mat, batchMatrices, count, null, ShadowCastingMode.Off, false, 0, cam);
            }
        }

        void DrawPenlightsBatched(Mesh mesh, Material mat, List<Matrix4x4> matrices, List<float> seatIndices, List<float> areaIndices, Camera cam)
        {
            if (mesh == null || mat == null || mesh.subMeshCount == 0) return;
            int total = matrices.Count;
            for (int offset = 0; offset < total; offset += BatchSize)
            {
                int count = Mathf.Min(BatchSize, total - offset);
                matrices.CopyTo(offset, batchMatrices, 0, count);
                seatIndices.CopyTo(offset, batchSeatIndices, 0, count);
                areaIndices.CopyTo(offset, batchAreaIndices, 0, count);
                penlightMpb.Clear();
                penlightMpb.SetFloatArray(SeatIndexId, batchSeatIndices);
                penlightMpb.SetFloatArray(AreaIndexId, batchAreaIndices);
                Graphics.DrawMeshInstanced(mesh, 0, mat, batchMatrices, count, penlightMpb, ShadowCastingMode.Off, false, 0, cam);
            }
        }

        void OnDestroy()
        {
            if (rigHolder != null) Destroy(rigHolder);
            for (int i = 0; i < ownedMeshes.Count; i++) if (ownedMeshes[i] != null) Destroy(ownedMeshes[i]);
            for (int i = 0; i < ownedMaterials.Count; i++) if (ownedMaterials[i] != null) Destroy(ownedMaterials[i]);
            for (int i = 0; i < ownedTextures.Count; i++) if (ownedTextures[i] != null) Destroy(ownedTextures[i]);
            ownedMeshes.Clear();
            ownedMaterials.Clear();
            ownedTextures.Clear();
            bodyMaterials.Clear();
            penlightMaterials.Clear();
            bases.Clear();
        }

        // ------------------------------------------------------------------ helpers

        /// <summary>AudienceRenderer.CalculateRelativeMatrix (RVA 0x501D34C).</summary>
        static Matrix4x4 CalculateRelativeMatrix(Transform chara, Transform hand)
        {
            var parent = chara.parent;
            Matrix4x4 invP = parent != null ? parent.worldToLocalMatrix : Matrix4x4.identity;
            Quaternion invQp = parent != null ? Quaternion.Inverse(parent.rotation) : Quaternion.identity;
            Vector3 relPos = invP.MultiplyPoint3x4(hand.position) - invP.MultiplyPoint3x4(chara.position);
            Quaternion relRot = (invQp * hand.rotation) * Quaternion.Inverse(invQp * chara.rotation);
            return Matrix4x4.TRS(relPos, relRot, Vector3.one);
        }

        /// <summary>Deterministic [0, 1) per seat and axis salt, matching src/live/audience.ts rand().</summary>
        static float DeterministicRand(int seatNo, int salt)
        {
            unchecked
            {
                uint h = (uint)seatNo * 0x9e3779b1u + (uint)salt * 0x85ebca6bu;
                h = (h ^ (h >> 16)) * 0x7feb352du;
                h = (h ^ (h >> 15)) * 0x846ca68bu;
                return (h ^ (h >> 16)) / 4294967296f;
            }
        }

        Material CreateBodyMaterial(Shader shader, Texture tex, float cutoff, CullMode cull, string matName)
        {
            var mat = new Material(shader) { name = matName, enableInstancing = true };
            mat.SetTexture(MainTexId, tex != null ? tex : Texture2D.whiteTexture);
            mat.SetColor(BaseColorId, BodyColor);
            mat.SetFloat(CutoffId, cutoff);
            mat.SetFloat(CullId, (float)cull);
            ownedMaterials.Add(mat);
            bodyMaterials.Add(mat);
            return mat;
        }

        Material GetOrCreateOwnMaterial(Dictionary<string, Material> cache, Shader shader, Texture tex, float cutoff, CullMode cull, string tag)
        {
            string key = $"{tag}:{tex.GetInstanceID()}";
            if (!cache.TryGetValue(key, out var mat))
            {
                mat = CreateBodyMaterial(shader, tex, cutoff, cull, $"AudienceBody_{tag}_{tex.name}");
                cache[key] = mat;
            }
            return mat;
        }

        Material CreatePenlightMaterial(Shader shader, Texture emitTex, float strength, float salt, string matName)
        {
            var mat = new Material(shader) { name = matName, enableInstancing = true };
            mat.SetTexture(EmissionTextureId, emitTex != null ? emitTex : Texture2D.whiteTexture);
            mat.SetFloat(EmissionStrengthId, strength);
            mat.SetFloat(SaltId, salt);
            mat.SetMatrix(RelativeMatrixId, Matrix4x4.identity);
            mat.SetFloat(TransitionRateId, 1f);
            ownedMaterials.Add(mat);
            penlightMaterials.Add(mat);
            return mat;
        }

        void PackAreaColors(
            IReadOnlyList<IReadOnlyList<Vector4>> perArea,
            float[] offsets,
            float[] lengths,
            Dictionary<string, (int offset, int length)> shared,
            ref int cursor)
        {
            if (perArea == null) return;
            int count = Mathf.Min(perArea.Count, MaxAreas);
            for (int i = 0; i < count; i++)
            {
                var list = perArea[i];
                if (list == null || list.Count == 0) continue;
                int take = Mathf.Min(list.Count, MaxColorsPerArea);
                string key = ColorListKey(list, take);
                if (!shared.TryGetValue(key, out var slot))
                {
                    int avail = Mathf.Min(take, MaxColors - cursor);
                    slot = (cursor, avail);
                    for (int k = 0; k < avail; k++) packedColors[cursor + k] = list[k];
                    cursor += avail;
                    shared[key] = slot;
                }
                offsets[i] = slot.offset;
                lengths[i] = slot.length;
            }
        }

        static string ColorListKey(IReadOnlyList<Vector4> list, int count)
        {
            var inv = System.Globalization.CultureInfo.InvariantCulture;
            var sb = new System.Text.StringBuilder(count * 24);
            for (int i = 0; i < count; i++)
            {
                var c = list[i];
                sb.Append(c.x.ToString("R", inv)).Append(',')
                  .Append(c.y.ToString("R", inv)).Append(',')
                  .Append(c.z.ToString("R", inv)).Append(',')
                  .Append(c.w.ToString("R", inv)).Append(';');
            }
            return sb.ToString();
        }

        List<Mesh> BuildPenlightMeshes(JArray meshesArr)
        {
            var result = new List<Mesh>();
            if (meshesArr == null) return result;
            for (int i = 0; i < meshesArr.Count; i++)
            {
                var obj = meshesArr[i] as JObject;
                if (obj == null) { result.Add(null); continue; }
                var posArr = obj["position"] as JArray;
                var uvArr = obj["uv"] as JArray;
                var idxArr = obj["index"] as JArray;
                if (posArr == null || idxArr == null || posArr.Count < 3 || idxArr.Count < 3)
                {
                    result.Add(null);
                    continue;
                }

                int vCount = posArr.Count / 3;
                var verts = new Vector3[vCount];
                for (int v = 0; v < vCount; v++)
                    verts[v] = new Vector3((float)posArr[v * 3], (float)posArr[v * 3 + 1], (float)posArr[v * 3 + 2]);

                var indices = new int[idxArr.Count];
                for (int k = 0; k < idxArr.Count; k++) indices[k] = (int)idxArr[k];

                var mesh = new Mesh { name = $"CrowdPenlight_{i}" };
                if (vCount > 65535) mesh.indexFormat = IndexFormat.UInt32;
                mesh.vertices = verts;
                if (uvArr != null && uvArr.Count >= vCount * 2)
                {
                    var uvs = new Vector2[vCount];
                    for (int v = 0; v < vCount; v++)
                        uvs[v] = new Vector2((float)uvArr[v * 2], (float)uvArr[v * 2 + 1]);
                    mesh.uv = uvs;
                }
                mesh.triangles = indices;
                mesh.RecalculateBounds();
                ownedMeshes.Add(mesh);
                result.Add(mesh);
            }
            return result;
        }

        Texture2D ResolveTexture(string jsonTexName, string stagePrefix, Texture2D[] loaded)
        {
            if (string.IsNullOrEmpty(jsonTexName)) return null;
            string nativeName = jsonTexName.StartsWith(stagePrefix, StringComparison.Ordinal)
                ? jsonTexName.Substring(stagePrefix.Length)
                : jsonTexName;

            for (int i = 0; i < loaded.Length; i++)
            {
                var t = loaded[i];
                if (t != null && (t.name == nativeName || t.name == jsonTexName)) return t;
            }
            for (int i = 0; i < loaded.Length; i++)
            {
                var t = loaded[i];
                if (t != null && string.Equals(t.name, nativeName, StringComparison.OrdinalIgnoreCase)) return t;
            }

            // PNG fallback in AssetStore.Root/live/crowd/ (never pass .webp to Texture2D.LoadImage).
            string crowdDir = Path.Combine(AssetStore.Root, "live", "crowd");
            foreach (string candidate in new[] { jsonTexName + ".png", nativeName + ".png" })
            {
                string pngPath = Path.Combine(crowdDir, candidate);
                if (!File.Exists(pngPath)) continue;
                var tex = new Texture2D(2, 2, TextureFormat.RGBA32, false) { name = nativeName };
                if (tex.LoadImage(File.ReadAllBytes(pngPath)))
                {
                    ownedTextures.Add(tex);
                    return tex;
                }
                Destroy(tex);
            }

            Debug.LogWarning($"[campus] Crowd texture '{nativeName}' not found in loaded Texture2Ds or PNG fallback.");
            return null;
        }

        static Texture MainTextureOf(Material mat)
        {
            if (mat == null) return null;
            if (mat.HasProperty("_MainTex"))
            {
                var t = mat.GetTexture("_MainTex");
                if (t != null) return t;
            }
            if (mat.HasProperty("_BaseMap"))
            {
                var t = mat.GetTexture("_BaseMap");
                if (t != null) return t;
            }
            return mat.mainTexture;
        }

        static int FindAnimatorIndex(List<Animator> list, string name)
        {
            if (string.IsNullOrEmpty(name)) return -1;
            for (int i = 0; i < list.Count; i++)
                if (list[i] != null && list[i].gameObject.name == name) return i;
            return -1;
        }

        static Transform FindDescendant(Transform root, string name)
        {
            if (root == null || string.IsNullOrEmpty(name)) return null;
            if (root.name == name) return root;
            for (int i = 0; i < root.childCount; i++)
            {
                var found = FindDescendant(root.GetChild(i), name);
                if (found != null) return found;
            }
            return null;
        }

        static Transform FindHandBone(SkinnedMeshRenderer skinned, Transform root, string name)
        {
            if (string.IsNullOrEmpty(name)) return null;
            if (skinned != null && skinned.bones != null)
            {
                var bones = skinned.bones;
                for (int i = 0; i < bones.Length; i++)
                    if (bones[i] != null && bones[i].name == name) return bones[i];
            }
            return FindDescendant(root, name);
        }

        static void ActivateChain(Transform leaf, Transform stopAt)
        {
            for (var t = leaf; t != null; t = t.parent)
            {
                if (!t.gameObject.activeSelf) t.gameObject.SetActive(true);
                if (t == stopAt) break;
            }
        }

        static float ReadFloat(JToken floatsObj, string key, float fallback)
        {
            var token = floatsObj?[key];
            return token != null && token.Type != JTokenType.Null ? (float)token : fallback;
        }

        static void ReadRange(JArray arr, out float min, out float max)
        {
            min = arr != null && arr.Count > 0 ? (float)arr[0] : 0f;
            max = arr != null && arr.Count > 1 ? (float)arr[1] : min;
        }

        static Vector4[] ReadPenlightColors(JArray arr)
        {
            if (arr == null || arr.Count == 0) return Array.Empty<Vector4>();
            int count = Mathf.Min(arr.Count, MaxColorsPerArea);
            var list = new Vector4[count];
            for (int i = 0; i < count; i++)
            {
                var c = arr[i] as JArray;
                if (c != null && c.Count >= 4)
                    list[i] = new Vector4((float)c[0], (float)c[1], (float)c[2], (float)c[3]);
                else
                    list[i] = Vector4.one;
            }
            return list;
        }
    }
}
