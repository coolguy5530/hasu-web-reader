using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using HasuCampus;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;
using Object = UnityEngine.Object;

/// <summary>
/// The Buds after Snowmelt's 13 song and MC timelines from the game's bundles on stage 38 (M17b, #65), each against
/// hasu-web-reader's own live viewer code at fixed times (out/live-reference/fes-20251228-lighting.json,
/// tools/lighting_reference.mjs: its StageLighting.rendererValue, the avatar tracks' values, its DmxEngine's fixture
/// states), with a picture from the song's camera where it has one, and the venue back bit for bit after each:
///   node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusBudsLightingTest \
///     -testResults "$PWD/out/buds-lighting.xml" -logFile "$PWD/out/buds-lighting.log"
/// The members aren't loaded here (CampusBudsTest plays Otome Anthology with them): the avatar tracks' values are compared
/// as values, and the song cameras' and follow spots' tracking points have no one to follow.
/// </summary>
public class CampusBudsLightingTest : CampusPlayModeTest
{
    static JObject Reference()
    {
        var file = Path.Combine(BundleStore.OutDir, "live-reference", BudsShow.LiveId + "-lighting.json");
        if (!File.Exists(file)) Assert.Inconclusive($"No reference at {file}: run node --experimental-transform-types tools/lighting_reference.mjs");
        return JObject.Parse(File.ReadAllText(file));
    }

    static bool Near(float a, float b, float abs, float rel = 1e-4f) => Mathf.Abs(a - b) <= abs + rel * Mathf.Abs(b);

    [UnityTest, Timeout(3600000)]
    public IEnumerator AllTimelinesAgainstTheBrowser()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var reference = Reference();
        if (!DmxConsole.LoadForms(out var formsError)) Assert.Inconclusive(formsError);
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        if (boot.Buds == null) Assert.Inconclusive("No Buds concert: the local live store is missing");
        var venue = boot.PlaceScene;
        var arena = boot.Buds.Cameras[0];
        var shot = new GameObject("Picture").AddComponent<Camera>();
        shot.CopyFrom(cam);
        shot.enabled = false;

        var before = VenueState.Capture(venue);
        for (int i = 0; i < 30; i++) yield return null;
        int unsteady = before.DropUnsteady(VenueState.Capture(venue));
        Debug.Log($"CAMPUS lighting venue: {before.Count} entries ({before.Materials} materials), {unsteady} that change on their own left out");

        // the clip times as the browser's exports round them (6 decimals, 6 significant digits), so a time on a clip's edge or a clip's
        // first frame on the 1/60 s grid falls the same way as there (the walk itself plays the bundle's exact times)
        TimelineLighting.RoundLikeTheBrowsersExport = true;
        var mismatches = new List<string>();
        var venueDiffs = new List<string>();
        float brightestScreen = 0;
        int venueChecks = 0, avatarChecks = 0, dmxChecks = 0, timelines = 0;
        foreach (JObject tl in reference["timelines"])
        {
            string name = (string)tl["timeline"];
            float start = (float)tl["start"];
            SongStage stage = null;
            Exception error = null;
            yield return SongStage.Load(name, venue, new Dictionary<int, GameObject>(), (s, e) => { stage = s; error = e; });
            Assert.IsNull(error, $"{name}: {error}");
            timelines++;
            try
            {
                Assert.Greater(stage.Lighting.VenueTracks, 0, $"{name}: its venue tracks");
                Assert.AreEqual(154, stage.Lights.Fixtures, $"{name}: stage 38's fixtures");
                Assert.IsEmpty(stage.Timeline.Unbound.Where(u => !u.Contains("FireWorks_2508")), $"{name}: tracks bound by name");
                var samples = (JArray)tl["samples"];
                foreach (JObject sample in samples)
                {
                    float t = (float)sample["t"];
                    stage.Draw(t, start + t, (cid, bone, at) => null);
                    // the venue's renderer tracks: the value in force, and the material drawn with it
                    foreach (JArray v in sample["venue"])
                    {
                        string path = (string)v[0], prop = (string)v[1];
                        var mine = stage.Lighting.Value(path, prop, t);
                        venueChecks++;
                        Vector4 want = v[2] is JArray a ? new Vector4((float)a[0], (float)a[1], (float)a[2], (float)a[3]) : new Vector4((float)v[2], 0, 0, 0);
                        if (!mine.HasValue) { mismatches.Add($"{name} {t}: {path} {prop}: none, browser {want}"); continue; }
                        if (!Near(mine.Value.x, want.x, 1e-4f) || !Near(mine.Value.y, want.y, 1e-4f) || !Near(mine.Value.z, want.z, 1e-4f) || !Near(mine.Value.w, want.w, 1e-4f))
                            mismatches.Add($"{name} {t}: {path} {prop}: {mine.Value} vs browser {want}");
                        // (a property the renderer's shader doesn't have, the game's track sets on nothing too)
                        var r = stage.Timeline.Find(path)?.GetComponent<Renderer>();
                        bool has = r && r.sharedMaterials.Any(m => m && m.HasProperty(prop));
                        bool drawn = has && r.sharedMaterials.Any(m => m && m.HasProperty(prop) &&
                            (v[2] is JArray ? Vector4.Distance(m.GetVector(prop), want) < 1e-3f : Mathf.Abs(m.GetFloat(prop) - want.x) < 1e-3f));
                        if (has && !drawn) mismatches.Add($"{name} {t}: {path} {prop}: the material doesn't have {want}");
                    }
                    // the members' CharacterLighting values
                    var avatar = stage.Lighting.AvatarValues(t);
                    var theirs = (JObject)sample["avatar"];
                    foreach (var kv in theirs)
                    {
                        avatarChecks++;
                        if (!avatar.TryGetValue(kv.Key, out var m)) { mismatches.Add($"{name} {t}: avatar {kv.Key}: not in force here"); continue; }
                        var cs = (JArray)kv.Value["colors"];
                        for (int i = 0; i < cs.Count; i++)
                        {
                            if (cs[i].Type == JTokenType.Null) continue;
                            var c = m.colors[i];
                            if (!c.HasValue || !Near(c.Value.r, (float)cs[i][0], 1e-4f) || !Near(c.Value.g, (float)cs[i][1], 1e-4f) || !Near(c.Value.b, (float)cs[i][2], 1e-4f) || !Near(c.Value.a, (float)cs[i][3], 1e-4f))
                                mismatches.Add($"{name} {t}: avatar {kv.Key} colour {i}: {c} vs browser {cs[i].ToString(Newtonsoft.Json.Formatting.None)}");
                        }
                        var fs = (JArray)kv.Value["floats"];
                        for (int i = 0; i < fs.Count; i++)
                            if (fs[i].Type != JTokenType.Null && (!m.floats[i].HasValue || !Near(m.floats[i].Value, (float)fs[i], 1e-4f)))
                                mismatches.Add($"{name} {t}: avatar {kv.Key} float {i}: {m.floats[i]} vs browser {fs[i]}");
                        var vs = (JArray)kv.Value["vectors"];
                        for (int i = 0; i < vs.Count; i++)
                            if (vs[i].Type != JTokenType.Null && (!m.vectors[i].HasValue || Vector4.Distance(m.vectors[i].Value, new Vector4((float)vs[i][0], (float)vs[i][1], (float)vs[i][2], (float)vs[i][3])) > 1e-3f))
                                mismatches.Add($"{name} {t}: avatar {kv.Key} vector {i}: {m.vectors[i]} vs browser {vs[i]}");
                    }
                    foreach (var key in avatar.Keys) if (theirs[key] == null) mismatches.Add($"{name} {t}: avatar {key}: in force here, not in the browser");
                    // the moving lights (a segment without cues carries the last one's state in the browser: not compared)
                    var dmx = sample["dmx"];
                    if ((bool)dmx["sequences"])
                    {
                        if (!Near(stage.Lights.BeamIntensityValue, (float)dmx["beam"], 1e-4f) || !Near(stage.Lights.GoboIntensityValue, (float)dmx["gobo"], 1e-4f))
                            mismatches.Add($"{name} {t}: globals {stage.Lights.BeamIntensityValue}/{stage.Lights.GoboIntensityValue} vs browser {dmx["beam"]}/{dmx["gobo"]}");
                        foreach (var f in (JObject)dmx["fixtures"])
                        {
                            dmxChecks++;
                            var mine = stage.Lights.State(int.Parse(f.Key));
                            var want = ((JArray)f.Value).Select(x => (float)x).ToArray();
                            if (mine == null) { mismatches.Add($"{name} {t}: fixture {f.Key} missing"); continue; }
                            // pan, tilt, dim, r, g, b, beam zoom, range, gobo alpha, roll angle
                            float[] abs = { 0.01f, 0.01f, 1e-3f, 1e-3f, 1e-3f, 1e-3f, 0.01f, 0.01f, 1e-3f, 0.01f };
                            for (int i = 0; i < want.Length; i++)
                                if (!Near(mine[i], want[i], abs[i], 1e-3f))
                                {
                                    mismatches.Add($"{name} {t}: fixture {f.Key} [{i}] {mine[i]} vs browser {want[i]}");
                                    break;
                                }
                        }
                    }
                }
                // a picture at the timeline's middle, from its camera where it has one
                float mid = (float)tl["length"] * 0.5f;
                for (int i = 0; i < 20; i++)
                {
                    stage.Draw(mid + i / 30f, start + mid + i / 30f, (cid, bone, at) => null);
                    yield return null;
                }
                // the projection: the video's frame on the screens' texture (black until the player's first frame, never
                // the uninitialized texture's garbage: the finale's magenta windows of the spike)
                if (stage.Screens.Has && stage.Screens.Texture)
                {
                    // (on real time, as live: Time.captureFramerate off meanwhile, the video player decoding at its own pace; played
                    // on until it shows the clip's time, at most 15 s)
                    Time.captureFramerate = 0;
                    float began = Time.realtimeSinceStartup, at0 = mid + 20 / 30f;
                    while (Time.realtimeSinceStartup - began < 15 && (Time.realtimeSinceStartup - began < 2 || !stage.Screens.Synced))
                    {
                        float now = at0 + (Time.realtimeSinceStartup - began);
                        stage.Draw(now, start + now, (cid, bone, at) => null);
                        yield return null;
                    }
                    Time.captureFramerate = 30;
                    var rt = stage.Screens.Texture;
                    var px = CampusPictures.Read(rt, rt.width, rt.height);
                    var pixels = px.GetPixels32();
                    float mean = (float)pixels.Average(c => (c.r + c.g + c.b) / 3.0);
                    int magenta = pixels.Count(c => c.r > 240 && c.b > 240 && c.g < 20);
                    System.IO.File.WriteAllBytes(Path.Combine(BundleStore.OutDir, $"unity_m17b_{name.Substring("3d_timeline_".Length)}_screen.png"), px.EncodeToPNG());
                    Object.Destroy(px);
                    Debug.Log($"CAMPUS lighting {name} screens: {stage.Screens.ClipName} at {stage.Screens.VideoTime:F2} s (frame {stage.Screens.Frame}; {stage.Screens.State}), mean {mean:F1}, {magenta} magenta pixels");
                    if (magenta > pixels.Length / 100) mismatches.Add($"{name}: the screens' texture is magenta ({magenta} pixels)");
                    // (several of the videos are black for long stretches, Vital Sign's and Ikizama's at their middles: ffmpeg agrees;
                    // the Overture's at 59 s is bright, 46/255 by ffmpeg, so at least one screen must show it)
                    brightestScreen = Mathf.Max(brightestScreen, mean);
                    if (!stage.Screens.Synced) mismatches.Add($"{name}: the video at {stage.Screens.State}, not the clip's {stage.Screens.VideoTime:F2} s");
                }
                var pose = stage.CameraPose;
                if (pose.HasValue)
                {
                    shot.transform.SetPositionAndRotation(pose.Value.position, pose.Value.rotation);
                    shot.fieldOfView = pose.Value.fov;
                }
                else
                {
                    shot.transform.SetPositionAndRotation(arena.position, Quaternion.Euler(arena.euler));
                    shot.fieldOfView = arena.fov;
                }
                Debug.Log($"CAMPUS lighting {name} at {mid:F1} s: {(pose.HasValue ? pose.Value.camera : "Arena")}, {stage.Lights.BeamsOn} beams, " +
                          $"{stage.Lights.PoolsOn} pools, {stage.Lights.ColorsOn} Densyoku lights on; screens {stage.Screens.ClipName ?? "none"} at {stage.Screens.VideoTime:F1}");
                Shot(shot, $"unity_m17b_{name.Substring("3d_timeline_".Length)}", 960, 540);
                // and the Arena view
                shot.transform.SetPositionAndRotation(arena.position, Quaternion.Euler(arena.euler));
                shot.fieldOfView = arena.fov;
                Shot(shot, $"unity_m17b_{name.Substring("3d_timeline_".Length)}_arena", 960, 540);
            }
            finally
            {
                stage.Dispose();
            }
            yield return null;
            yield return null;
            var diff = before.Diff(VenueState.Capture(venue));
            if (diff.Count > 0) venueDiffs.Add($"{name}: the venue after the timeline\n{string.Join("\n", diff)}");
        }
        TimelineLighting.RoundLikeTheBrowsersExport = false;
        Debug.Log($"CAMPUS lighting {timelines} timelines: {venueChecks} venue values, {avatarChecks} avatar track values, {dmxChecks} fixture states compared; {mismatches.Count} mismatches");
        foreach (var m in mismatches.Take(200)) Debug.Log("CAMPUS lighting mismatch " + m);
        Assert.AreEqual(13, timelines, "The Buds' 13 timelines");
        Assert.Greater(brightestScreen, 10, "the projection's video on the screens' texture");
        foreach (var d in venueDiffs) Debug.Log("CAMPUS lighting venue diff " + d);
        Assert.IsEmpty(mismatches, $"against the browser's ({mismatches.Count}): {string.Join("; ", mismatches.Take(10))}");
        // (a shader the Metal compiler couldn't build here turns unsupported, and its materials' queue with it: a cold cache)
        Assert.IsEmpty(venueDiffs, string.Join("\n", venueDiffs.Take(3)));
        Object.Destroy(shot.gameObject);
    }
}
