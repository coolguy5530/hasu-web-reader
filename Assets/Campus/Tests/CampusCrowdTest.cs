using System.Collections;
using System.IO;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

public class CampusCrowdTest : CampusPlayModeTest
{
    static IEnumerator PressKey(CampusBootstrap boot, KeyCode key)
    {
        boot.KeyDown = k => k == key;
        yield return null;
        boot.KeyDown = k => false;
    }

    static bool FindWalkableFloor(Vector3 around, out Vector3 floor)
    {
        if (Physics.Raycast(around + Vector3.up * 2f, Vector3.down, out var hit, 4.5f, ~0, QueryTriggerInteraction.Ignore)
            && hit.normal.y > 0.7f
            && !Physics.CheckCapsule(hit.point + Vector3.up * 0.65f, hit.point + Vector3.up * 1.5f, 0.35f, ~0, QueryTriggerInteraction.Ignore))
        {
            floor = hit.point;
            return true;
        }
        floor = around;
        return false;
    }

    static (Vector3 center, Vector3 forward, Vector3 walkStart, Vector3 walkDir, bool clear) FindDenseCluster(CampusCrowd crowd)
    {
        int total = crowd.SeatCount;
        int step = Mathf.Max(1, total / 400);
        int sampleCount = (total + step - 1) / step;
        var samples = new Vector3[sampleCount];
        var centroid = Vector3.zero;
        for (int s = 0; s < sampleCount; s++)
        {
            samples[s] = crowd.SampleSeatWorldPosition(Mathf.Min(s * step, total - 1));
            centroid += samples[s];
        }
        centroid /= Mathf.Max(1, sampleCount);

        Vector3 bestSeat = samples[0];
        int bestNeighbors = -1;
        for (int i = 0; i < sampleCount; i++)
        {
            var p = samples[i];
            if (!FindWalkableFloor(p, out _)) continue;
            int neighbors = 0;
            for (int j = 0; j < sampleCount; j++)
                if ((samples[j] - p).sqrMagnitude <= 25f) neighbors++;
            if (neighbors > bestNeighbors)
            {
                bestNeighbors = neighbors;
                bestSeat = p;
            }
        }

        var toCentroid = centroid - bestSeat;
        toCentroid.y = 0f;
        Vector3 forward = toCentroid.sqrMagnitude > 1f ? toCentroid.normalized : Vector3.forward;

        // Pick a clear walkable start 2.2 m before the dense seat with open floor through it.
        Vector3 walkStart = bestSeat - forward * 2.2f;
        Vector3 walkDir = forward;
        bool clear = false;
        float[] angles = { 0f, 90f, -90f, 180f, 45f, -45f };
        foreach (float ang in angles)
        {
            var dir = Quaternion.Euler(0f, ang, 0f) * forward;
            if (FindWalkableFloor(bestSeat - dir * 2.2f, out var startFloor)
                && FindWalkableFloor(bestSeat, out _)
                && FindWalkableFloor(bestSeat + dir * 2.2f, out _))
            {
                walkStart = startFloor;
                walkDir = dir;
                clear = true;
                break;
            }
        }

        return (bestSeat, forward, walkStart, walkDir, clear);
    }

    /// <summary>The PR clip's 90-frame pan past the crowd (the same path off and on, for the before and after).</summary>
    static IEnumerator Pan(Camera cam, string name, Vector3 center, Vector3 forward, Vector3 side, Vector3 lookTarget)
    {
        var clip = ClipRecorder.Begin(name, cam);
        for (int i = 0; i < 90; i++)
        {
            float t = Mathf.SmoothStep(0f, 1f, i / 89f);
            cam.transform.position = center
                - forward * Mathf.Lerp(10.5f, 7.5f, t)
                + side * Mathf.Lerp(-4.0f, 4.0f, t)
                + Vector3.up * Mathf.Lerp(3.2f, 2.2f, t);
            cam.transform.LookAt(lookTarget);
            yield return null;
        }
        Assert.AreEqual(90, Directory.GetFiles(clip.End(), "*.jpg").Length);
    }

    static float MatrixDiff(Matrix4x4 a, Matrix4x4 b)
    {
        float max = 0f;
        for (int i = 0; i < 16; i++)
            max = Mathf.Max(max, Mathf.Abs(a[i] - b[i]));
        return max;
    }

    [UnityTest, Timeout(1800000)]
    public IEnumerator ToggleWalkThroughAndTruthTable()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;

        try
        {
            for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
            Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);

            var crowd = boot.Crowd;
            Assert.IsNotNull(crowd, "CampusCrowd missing on Stage 38");
            Assert.IsTrue(crowd.Available, "Missing live/crowd/3d_stage_38_audience.json in AssetStore.Root");
            Assert.IsFalse(crowd.Visible, "Crowd must stay off by default while roaming");
            Assert.IsFalse(crowd.UserEnabled);
            Assert.IsFalse(crowd.PerformanceActive);
            Assert.Greater(crowd.SeatCount, 0);
            Assert.AreEqual(7, crowd.BaseCount);
            Assert.AreEqual(0, crowd.GetComponentsInChildren<Collider>(true).Length, "Crowd must have zero colliders");
            yield return null;
            Assert.AreEqual("Crowd: Off (B)", boot.Hud.CrowdButtonText);

            var (clusterCenter, forward, walkStart, walkDir, clearPath) = FindDenseCluster(crowd);
            Assert.IsTrue(clearPath, "No open floor through the crowd's densest seats to walk");
            var side = Vector3.Cross(Vector3.up, forward).normalized;
            var camOffPos = clusterCenter - forward * 9.5f + side * 2.5f + Vector3.up * 3.0f;
            var lookTarget = clusterCenter + forward * 3.5f + Vector3.up * 1.1f;

            boot.Follow.enabled = false;
            cam.transform.position = camOffPos;
            cam.transform.LookAt(lookTarget);
            yield return null;

            Shot(cam, "unity_crowd_off", 1280, 720);
            Assert.AreEqual(0, crowd.DrawnLod0);
            Assert.AreEqual(0, crowd.DrawnLod1);
            Assert.AreEqual(0, crowd.DrawnPenlights);
            yield return Pan(cam, "crowd-off", clusterCenter, forward, side, lookTarget);
            cam.transform.position = camOffPos;
            cam.transform.LookAt(lookTarget);

            // Opt in via B key.
            yield return PressKey(boot, KeyCode.B);
            Assert.IsTrue(crowd.UserEnabled);
            Assert.IsTrue(crowd.Visible);
            yield return null;
            yield return null;
            Assert.AreEqual("Crowd: On (B)", boot.Hud.CrowdButtonText);

            // Verify animated hand/LOD0 pose changes over 15 frames.
            var handL0 = new Matrix4x4[crowd.BaseCount];
            var handR0 = new Matrix4x4[crowd.BaseCount];
            for (int bi = 0; bi < crowd.BaseCount; bi++)
            {
                handL0[bi] = crowd.GetPenlightRelativeMatrix(bi, false);
                handR0[bi] = crowd.GetPenlightRelativeMatrix(bi, true);
            }
            for (int f = 0; f < 15; f++) yield return null;

            float maxHandDelta = 0f;
            for (int bi = 0; bi < crowd.BaseCount; bi++)
            {
                maxHandDelta = Mathf.Max(maxHandDelta, MatrixDiff(handL0[bi], crowd.GetPenlightRelativeMatrix(bi, false)));
                maxHandDelta = Mathf.Max(maxHandDelta, MatrixDiff(handR0[bi], crowd.GetPenlightRelativeMatrix(bi, true)));
            }
            Debug.Log($"CAMPUS crowd anim delta: hand={maxHandDelta:F5}");
            Assert.Greater(maxHandDelta, 1e-4f, "Crowd base rigs did not animate over 15 frames");

            // Off and on in one frame, so only the crowd differs (the scene's bokeh moves from frame to frame); the crowd
            // draws in every render of the main camera. Assert glowing penlight pixels, changed pixels and < 0.2%
            // error-shader magenta.
            Color32[] offPixels = null;
            crowd.SetUserEnabled(false);
            Shot(cam, "unity_crowd_off_same_frame", 1280, 720, image => offPixels = image.GetPixels32());
            crowd.SetUserEnabled(true);
            Shot(cam, "unity_crowd_on", 1280, 720, image =>
            {
                int newGlow = 0, changed = 0, magenta = 0;
                var pixels = image.GetPixels32();
                for (int i = 0; i < pixels.Length; i++)
                {
                    var p = pixels[i];
                    if (p.r > 240 && p.b > 240 && p.g < 20) magenta++;
                    var o = offPixels[i];
                    int diff = Mathf.Abs(p.r - o.r) + Mathf.Abs(p.g - o.g) + Mathf.Abs(p.b - o.b);
                    if (diff > 60)
                    {
                        changed++;
                        if (p.r > 170 || p.g > 170 || p.b > 170) newGlow++;
                    }
                }
                Debug.Log($"CAMPUS crowd_on newGlow={newGlow}, changed={changed}, magenta={magenta}/{pixels.Length}, lod0={crowd.DrawnLod0}, lod1={crowd.DrawnLod1}, pen={crowd.DrawnPenlights}");
                // (counted as the picture's render culled the seats: a batch run's camera draws only into a texture)
                Assert.Greater(crowd.DrawnPenlights, 0, "Expected visible penlights after enabling crowd");
                Assert.Greater(crowd.DrawnLod0 + crowd.DrawnLod1, 0, "Expected visible LOD0 or LOD1 crowd bodies");
                Assert.Greater(newGlow, 50, "Expected glowing penlight pixels when crowd is toggled on");
                Assert.Greater(changed, 2000, "Expected the crowd's bodies to change the picture");
                Assert.Less(magenta, pixels.Length * 0.002f, "Error shader magenta pixels exceeded 0.2%");
            });

            // Record 90-frame PR clip panning across The Buds' crowd.
            yield return null;
            yield return Pan(cam, "crowd", clusterCenter, forward, side, lookTarget);

            // Walk-through check: walk straight through the dense crowd cluster with zero obstruction.
            float walkYaw = Mathf.Atan2(walkDir.x, walkDir.z) * Mathf.Rad2Deg;
            boot.Follow.yaw = walkYaw;
            boot.Player.PlaceAt(walkStart, walkYaw);
            yield return null;
            var startPos = boot.Player.transform.position;
            CampusBootstrap.VirtualStick = Vector2.up;
            CampusBootstrap.VirtualRun = true;
            for (int i = 0; i < 120; i++)
            {
                yield return null;
                float progressed = Vector3.Dot(boot.Player.transform.position - startPos, walkDir);
                if (progressed >= 4.4f) break;
            }
            CampusBootstrap.VirtualStick = Vector2.zero;
            for (int i = 0; i < 5; i++) yield return null;
            float walkProgress = Vector3.Dot(boot.Player.transform.position - startPos, walkDir);
            Debug.Log($"CAMPUS crowd walk-through progress={walkProgress:F2} m");
            Assert.Greater(walkProgress, 3.5f, "Player was obstructed walking through the crowd");

            // Performance hook & mobile default-off truth table.
            crowd.SetUserEnabled(false);
            Assert.IsFalse(crowd.Visible);

            CampusCrowd.MobileOverride = false;
            crowd.SetPerformanceActive(true);
            Assert.IsTrue(crowd.Visible, "Desktop should show crowd during performances");
            crowd.SetPerformanceActive(false);
            Assert.IsFalse(crowd.Visible);

            CampusCrowd.MobileOverride = true;
            crowd.SetPerformanceActive(true);
            Assert.IsFalse(crowd.Visible, "Mobile must keep crowd off by default even during performances");
            crowd.SetUserEnabled(true);
            Assert.IsTrue(crowd.Visible, "Mobile opt-in toggle must still enable the crowd");
            crowd.SetPerformanceActive(false);
            Assert.IsTrue(crowd.Visible);
            CampusCrowd.MobileOverride = null;

            // Room round-trip: clean unload, reload, and preserved opt-in toggle.
            yield return boot.GoTo("06");
            Assert.AreEqual("06", boot.Place);
            Assert.IsNull(boot.Crowd);
            Assert.IsTrue(crowd == null, "Crowd GameObject was not destroyed on leaving campus");
            yield return null;
            Assert.IsNull(boot.Hud.CrowdButtonText, "Crowd button must hide inside rooms");

            yield return boot.GoTo(CampusBootstrap.Campus);
            Assert.AreEqual(CampusBootstrap.Campus, boot.Place);
            Assert.IsNotNull(boot.Crowd);
            Assert.IsTrue(boot.Crowd.Available);
            Assert.IsTrue(boot.Crowd.UserEnabled, "Crowd toggle state was not preserved across room visit");
            Assert.IsTrue(boot.Crowd.Visible);
            Assert.AreEqual(0, boot.Crowd.GetComponentsInChildren<Collider>(true).Length);
            yield return null;
            Assert.AreEqual("Crowd: On (B)", boot.Hud.CrowdButtonText);
        }
        finally
        {
            CampusCrowd.MobileOverride = null;
            boot.KeyDown = Input.GetKeyDown;
        }
    }
}
