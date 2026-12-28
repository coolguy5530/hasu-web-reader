using System.Collections;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

/// <summary>
/// The 2nd music hall's two lit concerts' timelines from the game's bundles (M17c, #66), each on its own version of the
/// hall against hasu-web-reader's own live viewer code at fixed times, as CampusBudsLightingTest does The Buds' (the venue's
/// renderer values, the members' CharacterLighting values, every fixture's state; none may differ), with a picture of each
/// (out/unity_hall2lit_*.png) and the venue back bit for bit after each:
/// - 竜胆祭 (fes-20251031): its 14 song, MC and dance-battle timelines on stage 37 (October's hall);
/// - Bloom Garden Party (fes-20260330): its 21 on stage 39 (March's).
///   node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusHall2LightingTest \
///     -testResults "$PWD/out/hall2-lighting.xml" -logFile "$PWD/out/hall2-lighting.log"
/// (references: node --experimental-transform-types tools/lighting_reference.mjs fes-20251031 / fes-20260330)
/// </summary>
public class CampusHall2LightingTest : CampusPlayModeTest
{
    static IEnumerator InTheHall(CampusSeason.Season season, string version, System.Action<CampusBootstrap, Camera> done)
    {
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (float t0 = Time.realtimeSinceStartup; boot.state == CampusBootstrap.State.Loading && Time.realtimeSinceStartup - t0 < 900;) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        boot.SetSeason(season);
        yield return boot.GoTo(HallConcerts.Second.Place);
        Assert.AreEqual(version, boot.Place);
        done(boot, cam);
    }

    IEnumerator Lit(string live, CampusSeason.Season season, string version, int timelines)
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var reference = CampusBudsLightingTest.Reference(live);
        if (!DmxConsole.LoadForms(out var formsError)) Assert.Inconclusive(formsError);
        CampusBootstrap boot = null;
        Camera cam = null;
        yield return InTheHall(season, version, (b, c) => { boot = b; cam = c; });
        var arena = LiveShow.ReadCameras("3d_stage_" + version).FirstOrDefault(c => c.name == "Arena");
        if (arena == null) Assert.Inconclusive($"No stage cameras for {version}: hasu-web-reader's stageCameras.json");
        yield return CampusBudsLightingTest.AgainstTheBrowser(reference, boot.PlaceScene, cam, arena, "hall2lit", timelines, u => false, false);
    }

    [UnityTest, Timeout(3600000)]
    public IEnumerator RindouTimelinesAgainstTheBrowser() => Lit("fes-20251031", CampusSeason.Season.Autumn, "37", 14);

    [UnityTest, Timeout(3600000)]
    public IEnumerator BloomTimelinesAgainstTheBrowser() => Lit("fes-20260330", CampusSeason.Season.SpringMar, "39", 21);
}
