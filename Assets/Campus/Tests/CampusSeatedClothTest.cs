using System.Collections;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>
/// Seated cloth (#88): a seated member's skirt against her seat. The tea club at the club room's folding chairs, in
/// MagicaCloth uniforms: without a seat their skirts went 7 to 19 cm through the chairs. Ignored until #88's
/// chair-shaped seat for MagicaCloth; with the sphere, Ginko's came to 2.5 cm, Rurino's 2.9 (shaking), Sayaka's 4.5 and
/// Kozue's stayed at 9.9.
/// </summary>
public class CampusSeatedClothTest : CampusPlayModeTest
{
    [TearDown]
    public void SeatsBack() => SeatedCloth.ForMagicaCloth = false; // (a static: not left on for the tests after this one)

    [UnityTest, Timeout(1800000)]
    [Ignore("#88: MagicaCloth's seat isn't right yet (the skirts' sides flare out from the folding chairs, Kozue's ignores it, Rurino's shakes)")]
    public IEnumerator TeaClubSkirts()
    {
        SeatedCloth.ForMagicaCloth = true;
        LogAssert.ignoreFailingMessages = true; // the game's bundles have missing scripts here
        Time.captureFramerate = 30;
        new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        yield return boot.GoTo(TeaParty.PlaceId);
        for (int i = 0; i < 27000 && (boot.Place != TeaParty.PlaceId || boot.Busy); i++) yield return null;
        Assert.AreEqual(TeaParty.PlaceId, boot.Place);
        Assert.IsNotNull(boot.Tea);
        for (int i = 0; i < 90; i++) yield return null; // (her cloth settles)
        var baked = new Mesh();
        var still = new GameObject("Seat camera").AddComponent<Camera>();
        still.enabled = false;
        still.fieldOfView = 43;
        still.nearClipPlane = 0.02f;
        int n = 0;
        foreach (var guest in boot.Tea.Seated)
        {
            Assert.IsNotNull(guest.Seat, guest.name + " has no seat under her skirt");
            var hips = guest.Animator.GetBoneTransform(HumanBodyBones.Hips);
            Assert.IsTrue(SeatedCloth.Frame(guest, out _, out var forward, out var right), guest.name + " isn't seated");
            var skirt = guest.GetComponentsInChildren<SkinnedMeshRenderer>().First(r => r.name == "Skirt");
            // her skirt under her bottom, against where she sits (SeatedCloth's own window, any depth)
            float lowest = SeatedCloth.LowestUnderHer(guest, (r, _) => r == skirt, 1f).Value.y;
            float below = guest.SeatHeight.Value - lowest;
            // and whether it shakes: its vertices against her hips, 60 frames held
            var frames = new System.Collections.Generic.List<Vector3[]>();
            for (int f = 0; f < 60; f++)
            {
                yield return null;
                skirt.BakeMesh(baked, false);
                var toWorld = skirt.transform.localToWorldMatrix;
                frames.Add(baked.vertices.Select(v => hips.InverseTransformPoint(toWorld.MultiplyPoint3x4(v))).ToArray());
            }
            float jerk = 0, speed = 0;
            for (int k = 0; k < frames[0].Length; k++)
            {
                float vj = 0, vs = 0;
                for (int f = 1; f < frames.Count - 1; f++)
                {
                    vs += (frames[f][k] - frames[f - 1][k]).magnitude;
                    vj += (frames[f + 1][k] - 2 * frames[f][k] + frames[f - 1][k]).magnitude;
                }
                jerk = Mathf.Max(jerk, vj / (frames.Count - 2) * 1000);
                speed = Mathf.Max(speed, vs / (frames.Count - 2) * 1000);
            }
            Debug.Log($"SEATED {guest.name}: sits at {guest.SeatHeight:F3}, skirt's lowest under her {lowest:F3} ({below * 100:F1} cm below); held, its fastest vertex {speed:F2} mm/frame, worst jerk {jerk:F2} mm/frame²");
            still.transform.position = hips.position + forward * 1.1f + right * 0.8f + Vector3.up * -0.25f;
            still.transform.LookAt(hips.position + Vector3.up * -0.2f);
            Shot(still, $"seated_tea_{n}_low", 1280, 720);
            still.transform.position = hips.position + right * 1.4f + Vector3.up * 0.4f + forward * 0.2f;
            still.transform.LookAt(hips.position + Vector3.up * -0.05f);
            Shot(still, $"seated_tea_{n}_side", 1280, 720);
            Assert.Less(below, 0.04f, guest.name + "'s skirt goes through her seat");
            Assert.Less(jerk, 2f, guest.name + "'s skirt shakes");
            n++;
        }
        Object.Destroy(baked);
        Object.Destroy(still.gameObject);
        Assert.AreEqual(4, n);
    }
}
