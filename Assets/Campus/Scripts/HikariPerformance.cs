using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.Rendering;
using static UnityEngine.Mathf;

namespace HasuCampus
{
    /// <summary>
    /// Spectator performance controller for Hikari no Naka de Hana Saite at the Stage 38 amphitheater (M16).
    /// Drives three lighting and flower-field phases (warm set -> blue flower field -> radial gold spread)
    /// and a composed spectator camera arc. Optional private local audio plays via UnityWebRequestMultimedia;
    /// without private audio (or in silent demo/test mode) cues advance on a deterministic Time.deltaTime clock.
    /// Music, lighting cues, flower field and camera framing are composed (docs/data-not-from-the-dump.md).
    /// </summary>
    public sealed class HikariPerformance : MonoBehaviour
    {
        public enum ShowPhase { Idle, Warm, BlueField, GoldSpread }
        public enum EndReason { None, UserExit, TrackEnd, LoadFailed, Aborted }

        public struct CueConfig
        {
            public float cueBlue;
            public float cueGold;
            public float duration;
            public float blueFade;

            public static readonly CueConfig DefaultSilent = new CueConfig
            {
                cueBlue = 3.0f,
                cueGold = 7.0f,
                duration = 12.0f,
                blueFade = 1.4f,
            };
        }

        const int BandCount = 12;
        const float MaxFieldRadius = 13.8f;
        const float HideDepth = 0.45f;
        const float SpectatorFov = 45f;
        static readonly string[] AudioExtensions = { ".wav", ".ogg", ".mp3", ".m4a" };

        static readonly Color StemBlue = new Color(0.08f, 0.22f, 0.40f);
        static readonly Color StemGold = new Color(0.42f, 0.36f, 0.14f);
        static readonly Color BlueInner = new Color(0.26f, 0.68f, 1.18f);
        static readonly Color BlueOuter = new Color(0.16f, 0.46f, 1.02f);
        static readonly Color GoldInner = new Color(1.22f, 0.94f, 0.30f);
        static readonly Color GoldOuter = new Color(1.12f, 0.78f, 0.22f);
        static readonly Color GoldCrest = new Color(1.30f, 1.12f, 0.62f);

        public bool IsRunning { get; private set; }
        public bool IsLoadingAudio { get; private set; }
        public bool IsSilent { get; private set; }
        public ShowPhase Phase { get; private set; }
        public EndReason LastEndReason { get; private set; }
        public float Elapsed { get; private set; }
        public float Duration { get; private set; }
        public float CueBlue { get; private set; }
        public float CueGold { get; private set; }
        public float BlueBlend { get; private set; }
        public float GoldProgress { get; private set; }
        public int FlowerCount { get; private set; }

        HikariStage stage;
        Camera cam;
        Action<EndReason> finishedCallback;
        Coroutine loadRoutine;
        AudioSource audioSource;
        AudioClip loadedClip;
        bool audioStarted;
        float lastAudioTime;
        float blueFade;

        GameObject flowerRoot;
        Transform[] bandRoots;
        Material[] blossomMaterials;
        Material[] stemMaterials;
        readonly List<Mesh> ownedMeshes = new List<Mesh>();
        Texture2D petalTexture;

        /// <summary>Resolve optional private local audio. Returns null for silent mode.</summary>
        public static string ResolveAudioPath(bool forceSilent, string pathOverride = null)
        {
            if (!string.IsNullOrEmpty(pathOverride)) return pathOverride;
            if (forceSilent || Environment.GetEnvironmentVariable("HASU_HIKARI_SILENT") == "1") return null;

            var envPath = Environment.GetEnvironmentVariable("HASU_HIKARI_AUDIO");
            if (!string.IsNullOrWhiteSpace(envPath)) return envPath.Trim();

            var localDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "Local", "audio"));
            foreach (var ext in AudioExtensions)
            {
                var candidate = Path.Combine(localDir, "hikari" + ext);
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }

        /// <summary>Start the performance on the given stage and camera.</summary>
        public void Begin(HikariStage targetStage, Camera targetCamera, string audioPath, CueConfig? customCues, Action<EndReason> onFinished)
        {
            if (IsRunning || IsLoadingAudio) StopShow(EndReason.Aborted);
            if (targetStage == null || targetCamera == null)
            {
                LastEndReason = EndReason.Aborted;
                onFinished?.Invoke(EndReason.Aborted);
                return;
            }

            stage = targetStage;
            cam = targetCamera;
            finishedCallback = onFinished;
            IsRunning = true;
            IsLoadingAudio = false;
            audioStarted = false;
            lastAudioTime = 0f;
            LastEndReason = EndReason.None;
            Elapsed = 0f;
            BlueBlend = 0f;
            GoldProgress = 0f;
            Phase = ShowPhase.Warm;

            ApplyCueConfig(customCues ?? CueConfig.DefaultSilent);
            BuildFlowerField();
            stage.ApplyPerformanceLighting(0f, 0f);
            UpdateFlowerField(0f, 0f);
            UpdateSpectatorCamera();

            if (string.IsNullOrEmpty(audioPath))
            {
                IsSilent = true;
                Debug.Log($"[campus] Hikari performance started (silent, {Duration:F1} s, {FlowerCount} flowers)");
                return;
            }

            IsSilent = false;
            IsLoadingAudio = true;
            loadRoutine = StartCoroutine(LoadAndPlayAudio(audioPath, customCues));
        }

        void ApplyCueConfig(CueConfig cfg)
        {
            Duration = Max(0.5f, cfg.duration);
            CueBlue = Clamp(cfg.cueBlue, 0.05f, Duration * 0.6f);
            CueGold = Clamp(cfg.cueGold, CueBlue + 0.05f, Duration * 0.9f);
            blueFade = Clamp(cfg.blueFade, 0.05f, Max(0.05f, CueGold - CueBlue));
        }

        void ApplyClipCues(float clipLength, CueConfig? customCues)
        {
            if (customCues is CueConfig explicitCfg)
            {
                ApplyCueConfig(explicitCfg);
                Duration = Min(Duration, Max(0.5f, clipLength));
                CueBlue = Clamp(CueBlue, 0.05f, Duration * 0.6f);
                CueGold = Clamp(CueGold, CueBlue + 0.05f, Duration * 0.9f);
                blueFade = Clamp(blueFade, 0.05f, Max(0.05f, CueGold - CueBlue));
                return;
            }

            float duration = Max(0.5f, clipLength);
            float cueBlue = duration >= 30f ? duration * 0.28f : duration * 0.25f;
            float cueGold = duration >= 30f ? duration * 0.65f : duration * 0.58f;
            float fade = duration >= 30f ? 2.5f : Min(1.4f, duration * 0.12f);

            if (TryEnvFloat("HASU_HIKARI_CUE_BLUE", out float envBlue)) cueBlue = envBlue;
            if (TryEnvFloat("HASU_HIKARI_CUE_GOLD", out float envGold)) cueGold = envGold;

            ApplyCueConfig(new CueConfig
            {
                cueBlue = cueBlue,
                cueGold = cueGold,
                duration = duration,
                blueFade = fade,
            });
        }

        static bool TryEnvFloat(string name, out float value)
        {
            value = 0f;
            var raw = Environment.GetEnvironmentVariable(name);
            return !string.IsNullOrWhiteSpace(raw)
                && float.TryParse(raw.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out value)
                && value > 0f;
        }

        static AudioType AudioTypeOf(string path)
        {
            var ext = (Path.GetExtension(path) ?? "").ToLowerInvariant();
            switch (ext)
            {
                case ".wav": return AudioType.WAV;
                case ".ogg": return AudioType.OGGVORBIS;
                case ".mp3": return AudioType.MPEG;
                case ".m4a":
                    return Application.platform == RuntimePlatform.OSXEditor
                        || Application.platform == RuntimePlatform.OSXPlayer
                        || Application.platform == RuntimePlatform.IPhonePlayer
                        ? AudioType.AUDIOQUEUE
                        : AudioType.UNKNOWN;
                default: return AudioType.UNKNOWN;
            }
        }

        IEnumerator LoadAndPlayAudio(string rawPath, CueConfig? customCues)
        {
            string fullPath;
            try { fullPath = Path.GetFullPath(rawPath); }
            catch (Exception e)
            {
                Debug.LogWarning($"[campus] Hikari audio path is invalid ({rawPath}): {e.Message}");
                Finish(EndReason.LoadFailed);
                yield break;
            }

            if (!File.Exists(fullPath))
            {
                Debug.LogWarning($"[campus] Hikari audio not found: {fullPath}");
                Finish(EndReason.LoadFailed);
                yield break;
            }

            var uri = new Uri(fullPath).AbsoluteUri;
            var audioType = AudioTypeOf(fullPath);
            using (var req = UnityWebRequestMultimedia.GetAudioClip(uri, audioType))
            {
                yield return req.SendWebRequest();
                if (!IsRunning) yield break;

                if (req.result != UnityWebRequest.Result.Success)
                {
                    Debug.LogWarning($"[campus] Hikari audio failed to load ({fullPath}): {req.error}");
                    Finish(EndReason.LoadFailed);
                    yield break;
                }

                AudioClip clip = null;
                try { clip = DownloadHandlerAudioClip.GetContent(req); }
                catch (Exception e)
                {
                    Debug.LogWarning($"[campus] Hikari audio decode failed ({fullPath}): {e.Message}");
                }

                if (clip == null || clip.loadState == AudioDataLoadState.Failed || clip.length <= 0.01f)
                {
                    if (clip != null) Destroy(clip);
                    Debug.LogWarning($"[campus] Hikari audio clip is empty or unreadable: {fullPath}");
                    Finish(EndReason.LoadFailed);
                    yield break;
                }

                loadedClip = clip;
            }

            ApplyClipCues(loadedClip.length, customCues);
            var audioGo = new GameObject("Hikari Audio");
            audioGo.transform.SetParent(transform, false);
            audioSource = audioGo.AddComponent<AudioSource>();
            audioSource.playOnAwake = false;
            audioSource.loop = false;
            audioSource.spatialBlend = 0f;
            audioSource.clip = loadedClip;
            audioSource.Play();
            IsLoadingAudio = false;
            audioStarted = true;
            lastAudioTime = 0f;
            loadRoutine = null;
            Debug.Log($"[campus] Hikari performance started (audio {Duration:F1} s, blue @{CueBlue:F1} s, gold @{CueGold:F1} s, {FlowerCount} flowers)");
        }

        void Update()
        {
            if (!IsRunning) return;
            if (stage == null || cam == null)
            {
                Finish(EndReason.Aborted);
                return;
            }

            if (IsLoadingAudio)
            {
                UpdateSpectatorCamera();
                return;
            }

            if (IsSilent)
            {
                Elapsed += Time.deltaTime;
                if (Elapsed >= Duration)
                {
                    Elapsed = Duration;
                    EvaluateAt(Elapsed);
                    Finish(EndReason.TrackEnd);
                    return;
                }
            }
            else if (audioStarted)
            {
                if (audioSource == null || !audioSource.isPlaying || audioSource.time < lastAudioTime - 0.5f)
                {
                    Elapsed = Duration;
                    EvaluateAt(Elapsed);
                    Finish(EndReason.TrackEnd);
                    return;
                }
                lastAudioTime = audioSource.time;
                Elapsed = Min(audioSource.time, Duration);
                if (Elapsed >= Duration)
                {
                    EvaluateAt(Elapsed);
                    Finish(EndReason.TrackEnd);
                    return;
                }
            }

            EvaluateAt(Elapsed);
        }

        void EvaluateAt(float t)
        {
            if (t < CueBlue)
            {
                Phase = ShowPhase.Warm;
                BlueBlend = 0f;
                GoldProgress = 0f;
            }
            else if (t < CueGold)
            {
                Phase = ShowPhase.BlueField;
                BlueBlend = SmoothStep(0f, 1f, (t - CueBlue) / Max(0.05f, blueFade));
                GoldProgress = 0f;
            }
            else
            {
                Phase = ShowPhase.GoldSpread;
                BlueBlend = 1f;
                float goldSpan = Max(0.1f, (Duration - CueGold) * 0.78f);
                GoldProgress = SmoothStep(0f, 1f, (t - CueGold) / goldSpan);
            }

            stage.ApplyPerformanceLighting(BlueBlend, GoldProgress);
            UpdateFlowerField(BlueBlend, GoldProgress);
            UpdateSpectatorCamera();
        }

        void UpdateSpectatorCamera()
        {
            if (cam == null || stage == null) return;
            float u = Duration > 0f ? Clamp01(Elapsed / Duration) : 0f;
            Vector3 localPos, localLook;
            if (u < 0.45f)
            {
                float k = SmoothStep(0f, 1f, u / 0.45f);
                localPos = Vector3.Lerp(new Vector3(-3.8f, 4.2f, -12.6f), new Vector3(0.4f, 4.8f, -13.2f), k);
                localLook = Vector3.Lerp(new Vector3(0f, 1.0f, 0.2f), new Vector3(0f, 0.7f, -1.2f), k);
            }
            else
            {
                float k = SmoothStep(0f, 1f, (u - 0.45f) / 0.55f);
                localPos = Vector3.Lerp(new Vector3(0.4f, 4.8f, -13.2f), new Vector3(3.6f, 4.4f, -12.4f), k);
                localLook = Vector3.Lerp(new Vector3(0f, 0.7f, -1.2f), new Vector3(0f, 0.9f, -0.4f), k);
            }
            cam.fieldOfView = SpectatorFov;
            cam.transform.position = stage.transform.TransformPoint(localPos);
            cam.transform.LookAt(stage.transform.TransformPoint(localLook));
        }

        void Finish(EndReason reason)
        {
            var cb = finishedCallback;
            finishedCallback = null;
            StopShow(reason);
            cb?.Invoke(reason);
        }

        /// <summary>Stop the performance and release all temporary visuals and audio. Idempotent.</summary>
        public void StopShow(EndReason reason)
        {
            bool wasActive = IsRunning || IsLoadingAudio || flowerRoot != null || audioSource != null || loadedClip != null;
            if (loadRoutine != null)
            {
                StopCoroutine(loadRoutine);
                loadRoutine = null;
            }
            finishedCallback = null;
            IsRunning = false;
            IsLoadingAudio = false;
            audioStarted = false;
            Phase = ShowPhase.Idle;
            BlueBlend = 0f;
            GoldProgress = 0f;
            if (wasActive) LastEndReason = reason;

            if (audioSource != null)
            {
                audioSource.Stop();
                audioSource.clip = null;
                Destroy(audioSource.gameObject);
                audioSource = null;
            }
            if (loadedClip != null)
            {
                Destroy(loadedClip);
                loadedClip = null;
            }

            DestroyFlowerField();
            if (stage != null) stage.RestoreRestingVisuals();
            stage = null;
            cam = null;
        }

        void OnDestroy()
        {
            finishedCallback = null;
            StopShow(EndReason.Aborted);
        }

        // ------------------------------------------------------------------ procedural flower field (zero colliders)

        sealed class MeshAccumulator
        {
            readonly List<Vector3> verts = new List<Vector3>();
            readonly List<Vector2> uvs = new List<Vector2>();
            readonly List<int> tris = new List<int>();

            public bool HasGeometry => tris.Count > 0;

            public int AddVertex(Vector3 p, Vector2 uv)
            {
                int i = verts.Count;
                verts.Add(p);
                uvs.Add(uv);
                return i;
            }

            public void AddTri(int a, int b, int c)
            {
                tris.Add(a);
                tris.Add(b);
                tris.Add(c);
            }

            public void AddQuad(Vector3 a, Vector3 b, Vector3 c, Vector3 d, Vector2 ua, Vector2 ub, Vector2 uc, Vector2 ud)
            {
                int i = AddVertex(a, ua);
                AddVertex(b, ub);
                AddVertex(c, uc);
                AddVertex(d, ud);
                AddTri(i, i + 1, i + 2);
                AddTri(i, i + 2, i + 3);
            }

            public Mesh Build(string name)
            {
                var mesh = new Mesh { name = name };
                if (verts.Count > ushort.MaxValue) mesh.indexFormat = IndexFormat.UInt32;
                mesh.SetVertices(verts);
                mesh.SetUVs(0, uvs);
                mesh.SetTriangles(tris, 0);
                mesh.RecalculateBounds();
                return mesh;
            }
        }

        void BuildFlowerField()
        {
            DestroyFlowerField();
            FlowerCount = 0;
            if (stage == null) return;
            var shader = stage.UnlitShader != null ? stage.UnlitShader : Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null) return;

            petalTexture = CreatePetalTexture();
            var blossomAcc = new MeshAccumulator[BandCount];
            var stemAcc = new MeshAccumulator[BandCount];
            for (int b = 0; b < BandCount; b++)
            {
                blossomAcc[b] = new MeshAccumulator();
                stemAcc[b] = new MeshAccumulator();
            }

            uint seed = 0x51A7E16u;
            float Next01()
            {
                seed = seed * 1664525u + 1013904223u;
                return (seed >> 8) / 16777216f;
            }

            void TryAddFlower(float lx, float lz, float heightMin, float heightMax, float radMin, float radMax)
            {
                if (NearStageProp(lx, lz)) return;
                if (!SampleSurface(stage.transform, lx, lz, out var localPoint)) return;
                float r = new Vector2(localPoint.x, localPoint.z).magnitude;
                int band = Clamp((int)(r / MaxFieldRadius * BandCount), 0, BandCount - 1);
                float h = Lerp(heightMin, heightMax, Next01());
                float rad = Lerp(radMin, radMax, Next01());
                float yaw = Next01() * PI * 2f;
                float leanX = (Next01() - 0.5f) * 0.08f;
                float leanZ = (Next01() - 0.5f) * 0.08f;
                AddFlowerGeometry(blossomAcc[band], stemAcc[band], localPoint, h, rad, yaw, leanX, leanZ);
                FlowerCount++;
            }

            // Concentric blooms across the 9 m round deck.
            for (int ring = 0; ring < 6; ring++)
            {
                float rBase = 0.55f + ring * 0.72f;
                int count = 10 + ring * 8;
                for (int k = 0; k < count; k++)
                {
                    float a = (k + (Next01() - 0.5f) * 0.65f) * (PI * 2f / count);
                    float r = rBase + (Next01() - 0.5f) * 0.45f;
                    TryAddFlower(Cos(a) * r, Sin(a) * r, 0.20f, 0.32f, 0.14f, 0.21f);
                }
            }

            // Apron around the deck steps (avoiding the curved back wall and speaker stacks).
            for (int ring = 0; ring < 2; ring++)
            {
                float rBase = 4.95f + ring * 0.72f;
                int count = 36 + ring * 8;
                for (int k = 0; k < count; k++)
                {
                    float a = (k + (Next01() - 0.5f) * 0.55f) * (PI * 2f / count);
                    float lx = Cos(a) * rBase;
                    float lz = Sin(a) * rBase;
                    if (lz > 4.2f) continue;
                    TryAddFlower(lx, lz, 0.24f, 0.38f, 0.15f, 0.23f);
                }
            }

            // Audience terraces fanning outward toward -z.
            for (int ring = 0; ring < 9; ring++)
            {
                float rBase = 6.25f + ring * 0.85f;
                int count = 20 + ring * 3;
                for (int k = 0; k < count; k++)
                {
                    float t = count > 1 ? (float)k / (count - 1) : 0.5f;
                    float fanAngle = Lerp(-56f, 56f, t) * Deg2Rad + (Next01() - 0.5f) * 0.06f;
                    float r = rBase + (Next01() - 0.5f) * 0.5f;
                    float lx = Sin(fanAngle) * r;
                    float lz = -Cos(fanAngle) * r;
                    TryAddFlower(lx, lz, 0.26f, 0.42f, 0.16f, 0.25f);
                }
            }

            flowerRoot = new GameObject("Hikari Flower Field");
            flowerRoot.transform.SetParent(stage.transform, false);
            bandRoots = new Transform[BandCount];
            blossomMaterials = new Material[BandCount];
            stemMaterials = new Material[BandCount];

            for (int b = 0; b < BandCount; b++)
            {
                var bandGo = new GameObject($"Band_{b:D2}");
                bandGo.transform.SetParent(flowerRoot.transform, false);
                bandRoots[b] = bandGo.transform;

                var bMat = new Material(shader);
                bMat.SetFloat("_Cull", 0f);
                bMat.SetTexture("_BaseMap", petalTexture);
                bMat.SetColor("_BaseColor", BlueInner);
                blossomMaterials[b] = bMat;

                var sMat = new Material(shader);
                sMat.SetFloat("_Cull", 0f);
                sMat.SetColor("_BaseColor", StemBlue);
                stemMaterials[b] = sMat;

                if (blossomAcc[b].HasGeometry)
                {
                    var mesh = blossomAcc[b].Build($"HikariBlossoms_{b:D2}");
                    ownedMeshes.Add(mesh);
                    AttachNoCollider(bandGo.transform, "Blossoms", mesh, bMat);
                }
                if (stemAcc[b].HasGeometry)
                {
                    var mesh = stemAcc[b].Build($"HikariStems_{b:D2}");
                    ownedMeshes.Add(mesh);
                    AttachNoCollider(bandGo.transform, "Stems", mesh, sMat);
                }
                bandGo.SetActive(false);
            }
            flowerRoot.SetActive(false);
        }

        static void AttachNoCollider(Transform parent, string name, Mesh mesh, Material mat)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;
        }

        static bool NearStageProp(float lx, float lz)
        {
            // Keep clear of the 2 speaker stacks and 7 floor fixture housings.
            if (Abs(lx) > 4.2f && lz > 0.8f && lz < 3.6f) return true;
            if (Abs(Abs(lx) - 3.2f) < 0.45f && Abs(lz + 4.6f) < 0.45f) return true;
            float r = new Vector2(lx, lz).magnitude;
            if (lz > 2.2f && Abs(r - 5.95f) < 0.55f) return true;
            return false;
        }

        static bool SampleSurface(Transform stageRoot, float lx, float lz, out Vector3 localSurface)
        {
            var origin = stageRoot.TransformPoint(new Vector3(lx, 5.5f, lz));
            var hits = Physics.RaycastAll(origin, Vector3.down, 8.0f, ~0, QueryTriggerInteraction.Ignore);
            float bestY = float.NegativeInfinity;
            Vector3 bestLocal = Vector3.zero;
            bool found = false;

            for (int i = 0; i < hits.Length; i++)
            {
                var h = hits[i];
                if (h.normal.y < 0.82f) continue;
                var col = h.collider;
                if (col == null) continue;
                if (col.GetComponentInParent<HikariStage>() != null) continue;
                if (col.GetComponentInParent<CampusMember>() != null) continue;
                var lp = stageRoot.InverseTransformPoint(h.point);
                if (lp.y < -1.2f || lp.y > 4.5f) continue;
                if (lp.y > bestY)
                {
                    bestY = lp.y;
                    bestLocal = lp;
                    found = true;
                }
            }

            localSurface = bestLocal;
            return found;
        }

        static void AddFlowerGeometry(MeshAccumulator blossoms, MeshAccumulator stems,
            Vector3 basePos, float h, float rad, float yaw, float leanX, float leanZ)
        {
            var foot = basePos + Vector3.down * 0.02f;
            var top = basePos + new Vector3(leanX, h, leanZ);
            float sw = 0.016f;
            var s0 = new Vector3(Cos(yaw), 0f, Sin(yaw)) * sw;
            var s1 = new Vector3(-Sin(yaw), 0f, Cos(yaw)) * sw;
            var uvZero = Vector2.zero;
            stems.AddQuad(foot - s0, foot + s0, top + s0 * 0.65f, top - s0 * 0.65f, uvZero, uvZero, uvZero, uvZero);
            stems.AddQuad(foot - s1, foot + s1, top + s1 * 0.65f, top - s1 * 0.65f, uvZero, uvZero, uvZero, uvZero);

            // Two small angled leaves along the stem.
            var mid = Vector3.Lerp(basePos, top, 0.38f);
            for (int side = -1; side <= 1; side += 2)
            {
                float la = yaw + (side > 0 ? 0.4f : PI + 0.4f);
                var lDir = new Vector3(Cos(la), 0.55f, Sin(la)).normalized;
                var lSide = new Vector3(-Sin(la), 0f, Cos(la)) * 0.028f;
                var lMid = mid + lDir * 0.06f;
                var lTip = mid + lDir * 0.12f;
                stems.AddQuad(mid, lMid + lSide, lTip, lMid - lSide, uvZero, uvZero, uvZero, uvZero);
            }

            // Cupped 5-petal blossom slightly tilted toward the audience (-z).
            var n = new Vector3(leanX * 0.7f, 1f, -0.35f + leanZ * 0.7f).normalized;
            var u = Vector3.Cross(n, Vector3.right);
            if (u.sqrMagnitude < 0.001f) u = Vector3.Cross(n, Vector3.forward);
            u.Normalize();
            var v = Vector3.Cross(n, u);

            var uvBase = new Vector2(0.10f, 0.25f);
            var uvMid = new Vector2(0.62f, 0.25f);
            var uvTip = new Vector2(0.95f, 0.25f);
            for (int k = 0; k < 5; k++)
            {
                float theta = yaw + k * (PI * 2f / 5f);
                var dir = u * Cos(theta) + v * Sin(theta);
                var side = (-u * Sin(theta) + v * Cos(theta)) * (rad * 0.34f);
                var p0 = top;
                var p1 = top + dir * (rad * 0.52f) + side + n * (rad * 0.14f);
                var p2 = top + dir * rad + n * (rad * 0.24f);
                var p3 = top + dir * (rad * 0.52f) - side + n * (rad * 0.14f);
                blossoms.AddQuad(p0, p1, p2, p3, uvBase, uvMid, uvTip, uvMid);
            }

            // Bright central flower heart.
            var heartPos = top + n * (rad * 0.09f);
            int centerIdx = blossoms.AddVertex(heartPos + n * (rad * 0.05f), new Vector2(0.95f, 0.75f));
            float heartRad = rad * 0.26f;
            int firstRing = blossoms.AddVertex(heartPos + (u * Cos(yaw) + v * Sin(yaw)) * heartRad, new Vector2(0.45f, 0.75f));
            for (int k = 1; k < 5; k++)
            {
                float theta = yaw + k * (PI * 2f / 5f);
                blossoms.AddVertex(heartPos + (u * Cos(theta) + v * Sin(theta)) * heartRad, new Vector2(0.45f, 0.75f));
            }
            for (int k = 0; k < 5; k++)
                blossoms.AddTri(centerIdx, firstRing + k, firstRing + (k + 1) % 5);
        }

        static Texture2D CreatePetalTexture()
        {
            const int width = 32;
            var tex = new Texture2D(width, 2, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            for (int x = 0; x < width; x++)
            {
                float u = x / (float)(width - 1);
                float petalVal = Lerp(0.62f, 1.0f, SmoothStep(0f, 1f, u));
                float heartVal = Lerp(0.85f, 1.0f, u);
                tex.SetPixel(x, 0, new Color(petalVal, petalVal, petalVal, 1f));
                tex.SetPixel(x, 1, new Color(heartVal, heartVal, heartVal, 1f));
            }
            tex.Apply(false, true);
            return tex;
        }

        void UpdateFlowerField(float blueWeight, float goldProgress)
        {
            if (flowerRoot == null || bandRoots == null) return;
            bool visible = blueWeight > 0.005f || goldProgress > 0.005f;
            if (flowerRoot.activeSelf != visible) flowerRoot.SetActive(visible);
            if (!visible) return;

            for (int b = 0; b < BandCount; b++)
            {
                float bandR = b / (float)(BandCount - 1);
                // Bloom smoothly outward from the deck center across the terraces.
                float rise = SmoothStep(bandR * 0.35f, bandR * 0.35f + 0.65f, blueWeight);
                bool bandOn = rise > 0.01f;
                var go = bandRoots[b].gameObject;
                if (go.activeSelf != bandOn) go.SetActive(bandOn);
                if (!bandOn) continue;

                bandRoots[b].localPosition = new Vector3(0f, -HideDepth * (1f - rise), 0f);

                float localGold = goldProgress <= 0f
                    ? 0f
                    : SmoothStep(bandR - 0.16f, bandR + 0.10f, goldProgress * 1.18f - 0.03f);
                var baseBlue = Color.Lerp(BlueInner, BlueOuter, bandR);
                var baseGold = Color.Lerp(GoldInner, GoldOuter, bandR);
                float crest = 4f * localGold * (1f - localGold);
                var blossomColor = Color.Lerp(baseBlue, baseGold, localGold) + GoldCrest * (crest * 0.25f);
                // Brighten gracefully as each band emerges from the stone.
                float emerge = Lerp(0.45f, 1f, rise);
                blossomMaterials[b].SetColor("_BaseColor", new Color(
                    blossomColor.r * emerge,
                    blossomColor.g * emerge,
                    blossomColor.b * emerge,
                    1f));
                stemMaterials[b].SetColor("_BaseColor", Color.Lerp(StemBlue, StemGold, localGold));
            }
        }

        void DestroyFlowerField()
        {
            if (flowerRoot != null)
            {
                Destroy(flowerRoot);
                flowerRoot = null;
            }
            bandRoots = null;
            if (blossomMaterials != null)
            {
                for (int i = 0; i < blossomMaterials.Length; i++)
                    if (blossomMaterials[i] != null) Destroy(blossomMaterials[i]);
                blossomMaterials = null;
            }
            if (stemMaterials != null)
            {
                for (int i = 0; i < stemMaterials.Length; i++)
                    if (stemMaterials[i] != null) Destroy(stemMaterials[i]);
                stemMaterials = null;
            }
            for (int i = 0; i < ownedMeshes.Count; i++)
                if (ownedMeshes[i] != null) Destroy(ownedMeshes[i]);
            ownedMeshes.Clear();
            if (petalTexture != null)
            {
                Destroy(petalTexture);
                petalTexture = null;
            }
            FlowerCount = 0;
        }
    }
}
