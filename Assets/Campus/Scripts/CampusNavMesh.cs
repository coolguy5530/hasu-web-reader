using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.AI;

namespace HasuCampus
{
    /// <summary>
    /// Runtime NavMesh built directly from stage 38's collision mesh (CampusColliders) using Unity 2022.3's built-in
    /// NavMeshBuilder (com.unity.modules.ai). Members follow NavMesh corners along the campus roads and plazas instead
    /// of walking through buildings or hedges, and the NavMesh data is removed and destroyed cleanly on unload/destroy.
    /// </summary>
    public sealed class CampusNavMesh
    {
        public const float AgentRadius = 0.30f;
        public const float AgentHeight = 1.50f;
        public const float AgentClimb = 0.30f;
        public const float AgentSlope = 45f;
        public const float VoxelSize = 0.25f;
        public const int TileSize = 64;

        NavMeshData data;
        NavMeshDataInstance instance;
        readonly NavMeshPath scratchPath = new NavMeshPath();

        /// <summary>Whether the runtime NavMesh is built and currently registered with UnityEngine.AI.NavMesh.</summary>
        public bool IsReady => data != null && instance.valid && !building;
        bool building;

        /// <summary>Whether NavMesh data exists (even while temporarily deactivated during a room visit).</summary>
        public bool HasData => data != null;

        /// <summary>The NavMeshPathStatus of the most recent TryFindPath query.</summary>
        public NavMeshPathStatus LastStatus { get; private set; } = NavMeshPathStatus.PathInvalid;

        /// <summary>How long the runtime NavMesh build took (seconds).</summary>
        public float BuildSeconds { get; private set; }

        /// <summary>
        /// Build a runtime NavMesh from the campus collision GameObject's MeshCollider and the colliders under `extra`
        /// (the outdoor stages' decks, barriers and props, so paths go round them), on Unity's worker threads
        /// (UpdateNavMeshDataAsync: the main thread keeps drawing the loading screen). Its owner holds it from the start, so
        /// Dispose frees the data even if the build is cut short.
        /// </summary>
        public IEnumerator Build(GameObject campusCollider, IEnumerable<Transform> extra)
        {
            var nav = this;
            if (campusCollider == null)
            {
                Debug.LogWarning("[campus] CampusNavMesh: no campus collider; falling back to straight-line movement");
                yield break;
            }
            var mc = campusCollider.GetComponent<MeshCollider>();
            var mesh = mc != null ? mc.sharedMesh : null;
            if (mc == null || mesh == null)
            {
                Debug.LogWarning("[campus] CampusNavMesh: campus collider has no MeshCollider/sharedMesh");
                yield break;
            }

            float t0 = Time.realtimeSinceStartup;
            var settings = NavMesh.GetSettingsByID(0);
            settings.agentRadius = AgentRadius;
            settings.agentHeight = AgentHeight;
            settings.agentClimb = AgentClimb;
            settings.agentSlope = AgentSlope;
            settings.overrideVoxelSize = true;
            settings.voxelSize = VoxelSize;
            settings.overrideTileSize = true;
            settings.tileSize = TileSize;

            var sources = new List<NavMeshBuildSource>(1)
            {
                new NavMeshBuildSource
                {
                    shape = NavMeshBuildSourceShape.Mesh,
                    sourceObject = mesh,
                    transform = mc.transform.localToWorldMatrix,
                    area = 0,
                },
            };
            var markups = new List<NavMeshBuildMarkup>();
            var more = new List<NavMeshBuildSource>();
            if (extra != null)
                foreach (var root in extra)
                {
                    if (root == null) continue;
                    NavMeshBuilder.CollectSources(root, ~0, NavMeshCollectGeometry.PhysicsColliders, 0, markups, more);
                    sources.AddRange(more);
                }

            var bounds = mc.bounds;
            if (bounds.size.sqrMagnitude < 1f)
            {
                mesh.RecalculateBounds();
                var mb = mesh.bounds;
                bounds = new Bounds(
                    mc.transform.TransformPoint(mb.center),
                    Vector3.Scale(mb.size, mc.transform.lossyScale));
            }
            bounds.Expand(new Vector3(4f, 4f, 4f));

            nav.data = new NavMeshData(settings.agentTypeID);
            nav.instance = NavMesh.AddNavMeshData(nav.data);
            nav.building = true;
            var op = NavMeshBuilder.UpdateNavMeshDataAsync(nav.data, settings, sources, bounds);
            if (op != null) while (!op.isDone) yield return null;
            nav.building = false;
            nav.BuildSeconds = Time.realtimeSinceStartup - t0;
            Debug.Log($"[campus] built runtime NavMesh in {nav.BuildSeconds:F2} s from {sources.Count} sources " +
                $"(bounds {bounds.size:F0}, ready={nav.IsReady})");
        }

        /// <summary>Deactivate the NavMesh while inside a room and reactivate the same NavMeshData on return.</summary>
        public void SetActive(bool active)
        {
            if (data == null) return;
            if (active)
            {
                if (!instance.valid) instance = NavMesh.AddNavMeshData(data);
            }
            else if (instance.valid)
            {
                NavMesh.RemoveNavMeshData(instance);
                instance = default;
            }
        }

        /// <summary>Snap a point to the nearest walkable NavMesh surface within maxDist metres.</summary>
        public bool SampleFloor(Vector3 at, out Vector3 snapped, float maxDist = 6f)
        {
            if (IsReady && NavMesh.SamplePosition(at, out var hit, maxDist, NavMesh.AllAreas))
            {
                snapped = hit.position;
                return true;
            }
            snapped = at;
            return false;
        }

        /// <summary>Snap a point to the nearest walkable NavMesh surface, or return the original point.</summary>
        public Vector3 SampleFloor(Vector3 at, float maxDist = 6f) =>
            SampleFloor(at, out var snapped, maxDist) ? snapped : at;

        /// <summary>
        /// Find a NavMesh path from `from` to `to`, filling `corners` with world-space waypoints. Returns true when
        /// a complete path (or a useful multi-corner partial path) was found, and false when the caller should fall back.
        /// </summary>
        public bool TryFindPath(Vector3 from, Vector3 to, List<Vector3> corners)
        {
            corners.Clear();
            LastStatus = NavMeshPathStatus.PathInvalid;
            if (!IsReady) return false;
            if (!SampleFloor(from, out var start, 6f) || !SampleFloor(to, out var end, 8f)) return false;
            if (!NavMesh.CalculatePath(start, end, NavMesh.AllAreas, scratchPath))
            {
                LastStatus = scratchPath.status;
                return false;
            }

            LastStatus = scratchPath.status;
            var raw = scratchPath.corners;
            if (raw == null || raw.Length == 0) return false;
            if (LastStatus == NavMeshPathStatus.PathInvalid) return false;
            if (LastStatus == NavMeshPathStatus.PathPartial && raw.Length < 2) return false;

            for (int i = 0; i < raw.Length; i++)
            {
                if (corners.Count == 0 || (raw[i] - corners[corners.Count - 1]).sqrMagnitude > 0.0025f)
                    corners.Add(raw[i]);
            }
            return corners.Count > 0;
        }

        /// <summary>Remove the runtime NavMesh from UnityEngine.AI.NavMesh and destroy its NavMeshData.</summary>
        public void Dispose()
        {
            if (instance.valid)
            {
                NavMesh.RemoveNavMeshData(instance);
                instance = default;
            }
            if (data != null)
            {
                Object.Destroy(data);
                data = null;
            }
        }
    }
}
