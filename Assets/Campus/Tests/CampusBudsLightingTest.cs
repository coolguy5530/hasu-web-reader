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
/// as values, and the song cameras' and follow spots' tracking points have no one to follow. The 2nd music hall's two
/// lit concerts (M17c: 竜胆祭's 14 timelines on stage 37, Bloom Garden Party's 21 on 39) go through the same comparison
/// (CampusHall2LightingTest, `AgainstTheBrowser`).
/// </summary>
public class CampusBudsLightingTest : CampusPlayModeTest
{
    internal static JObject Reference(string live)
    {
        var file = Path.Combine(BundleStore.OutDir, "live-reference", live + "-lighting.json");
        if (!File.Exists(file)) Assert.Inconclusive($"No reference at {file}: run node --experimental-transform-types tools/lighting_reference.mjs {live}");
        return JObject.Parse(File.ReadAllText(file));
    }

    static bool Near(float a, float b, float abs, float rel = 1e-4f) => Mathf.Abs(a - b) <= abs + rel * Mathf.Abs(b);

    /// <summary>
    /// The members' CharacterLighting values against the browser's at one time: every track in force on either side, the
    /// same values (colours, floats, vectors). Tracks are keyed by name and occurrence on both sides, but a timeline with two
    /// tracks of one name may list them in another order than Unity's (the browser's export walks a group's tracks where the
    /// group is, Unity's GetOutputTracks the root tracks first: Bloom Garden Party's mctodark_2603 has two MatcapColor), so
    /// the tracks of one name are matched by their values, each to one of the other side's.
    /// </summary>
    internal static List<string> AvatarMismatches(Dictionary<string, (Color?[] colors, float?[] floats, Vector4?[] vectors)> mine, JObject theirs)
    {
        var errors = new List<string>();
        string Name(string key) => key.Substring(0, key.LastIndexOf('#'));
        bool Same((Color?[] colors, float?[] floats, Vector4?[] vectors) m, JToken want, List<string> why)
        {
            var cs = (JArray)want["colors"];
            for (int i = 0; i < cs.Count; i++)
            {
                if (cs[i].Type == JTokenType.Null) continue;
                var c = i < m.colors.Length ? m.colors[i] : null;
                if (!c.HasValue || !Near(c.Value.r, (float)cs[i][0], 1e-4f) || !Near(c.Value.g, (float)cs[i][1], 1e-4f) || !Near(c.Value.b, (float)cs[i][2], 1e-4f) || !Near(c.Value.a, (float)cs[i][3], 1e-4f))
                    why?.Add($"colour {i}: {c} vs browser {cs[i].ToString(Newtonsoft.Json.Formatting.None)}");
            }
            var fs = (JArray)want["floats"];
            for (int i = 0; i < fs.Count; i++)
            {
                var f = i < m.floats.Length ? m.floats[i] : null;
                if (fs[i].Type != JTokenType.Null && (!f.HasValue || !Near(f.Value, (float)fs[i], 1e-4f))) why?.Add($"float {i}: {f} vs browser {fs[i]}");
            }
            var vs = (JArray)want["vectors"];
            for (int i = 0; i < vs.Count; i++)
            {
                var v = i < m.vectors.Length ? m.vectors[i] : null;
                if (vs[i].Type != JTokenType.Null && (!v.HasValue || Vector4.Distance(v.Value, new Vector4((float)vs[i][0], (float)vs[i][1], (float)vs[i][2], (float)vs[i][3])) > 1e-3f))
                    why?.Add($"vector {i}: {v} vs browser {vs[i]}");
            }
            return why == null || why.Count == 0;
        }
        bool Matches((Color?[], float?[], Vector4?[]) m, JToken want)
        {
            var why = new List<string>();
            return Same(m, want, why);
        }
        foreach (var name in theirs.Properties().Select(p => Name(p.Name)).Concat(mine.Keys.Select(Name)).Distinct())
        {
            var want = theirs.Properties().Where(p => Name(p.Name) == name).ToList();
            var have = mine.Where(kv => Name(kv.Key) == name).ToList();
            if (want.Count != have.Count)
            {
                errors.Add($"avatar {name}: {have.Count} in force here, {want.Count} in the browser");
                continue;
            }
            var left = have.ToList();
            foreach (var w in want)
            {
                int k = left.FindIndex(h => Matches(h.Value, w.Value));
                if (k >= 0) { left.RemoveAt(k); continue; }
                // (none matches: the one of its own key, for the message)
                var why = new List<string>();
                var own = have.FirstOrDefault(h => h.Key == w.Name);
                Same(own.Key != null ? own.Value : left[0].Value, w.Value, why);
                errors.Add($"avatar {w.Name} {string.Join(", ", why)}");
            }
        }
        return errors;
    }

    [UnityTest, Timeout(3600000)]
    public IEnumerator AllTimelinesAgainstTheBrowser()
    {
        LogAssert.ignoreFailingMessages = true; // Missing scripts in the game bundles.
        Time.captureFramerate = 30;
        var reference = Reference(BudsShow.LiveId);
        if (!DmxConsole.LoadForms(out var formsError)) Assert.Inconclusive(formsError);
        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        boot.spawnMembers = false;
        CampusBootstrap.VirtualStick = Vector2.zero;
        for (int i = 0; i < 27000 && boot.state == CampusBootstrap.State.Loading; i++) yield return null;
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state);
        if (boot.Buds == null) Assert.Inconclusive("No Buds concert: the local live store is missing");
        // (the fireworks of 2508's timelines aren't on stage 38)
        yield return AgainstTheBrowser(reference, boot.PlaceScene, cam, boot.Buds.Cameras[0], "m17b", 13, u => u.Contains("FireWorks_2508"), true);
    }

    /// <summary>
    /// Every timeline of a lighting reference on a venue scene against the browser's values (none may differ), a picture
    /// of each (out/unity_&lt;prefix&gt;_&lt;timeline&gt;*.png), and the venue back bit for bit after each; `unboundOk` names
    /// the tracks whose objects the venue may lack, and `screensShow` asks for a bright frame on a screen somewhere.
    /// </summary>
    internal static IEnumerator AgainstTheBrowser(JObject reference, UnityEngine.SceneManagement.Scene venue, Camera cam,
        LiveShow.FixedCamera arena, string prefix, int expected, Func<string, bool> unboundOk, bool screensShow)
    {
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
        var unboundSeen = new HashSet<string>();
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
                var samples = (JArray)tl["samples"];
                // (the venue's fixtures, as many as the browser's engine has; Bloom Garden Party's dmx.json, exported before
                // the lasers were, calls stage 39's 24 lasers "other", which its engine leaves out: compared without them)
                int theirFixtures = ((JObject)samples[0]["dmx"]["fixtures"]).Count, lasers = stage.Lights.Count(DmxConsole.Kind.Laser);
                if (theirFixtures != stage.Lights.Fixtures)
                    Assert.AreEqual(theirFixtures, stage.Lights.Fixtures - lasers, $"{name}: the venue's fixtures ({lasers} lasers)");
                foreach (var u in stage.Timeline.Unbound) unboundSeen.Add(u.Substring(u.IndexOf(':') + 2));
                Assert.IsEmpty(stage.Timeline.Unbound.Where(u => !unboundOk(u)), $"{name}: tracks bound by name");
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
                    avatarChecks += theirs.Count;
                    mismatches.AddRange(AvatarMismatches(avatar, theirs).Select(m => $"{name} {t}: {m}"));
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
                    System.IO.File.WriteAllBytes(Path.Combine(BundleStore.OutDir, $"unity_{prefix}_{name.Substring("3d_timeline_".Length)}_screen.png"), px.EncodeToPNG());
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
                Shot(shot, $"unity_{prefix}_{name.Substring("3d_timeline_".Length)}", 960, 540);
                // and the Arena view
                shot.transform.SetPositionAndRotation(arena.position, Quaternion.Euler(arena.euler));
                shot.fieldOfView = arena.fov;
                Shot(shot, $"unity_{prefix}_{name.Substring("3d_timeline_".Length)}_arena", 960, 540);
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
        Debug.Log($"CAMPUS lighting {reference["live"]} {timelines} timelines: {venueChecks} venue values, {avatarChecks} avatar track values, {dmxChecks} fixture states compared; {mismatches.Count} mismatches" +
                  (unboundSeen.Count > 0 ? $"; tracks without their object on the venue: {string.Join(", ", unboundSeen)}" : ""));
        foreach (var m in mismatches.Take(200)) Debug.Log("CAMPUS lighting mismatch " + m);
        Assert.AreEqual(expected, timelines, $"{reference["live"]}'s {expected} timelines");
        if (screensShow) Assert.Greater(brightestScreen, 10, "the projection's video on the screens' texture");
        foreach (var d in venueDiffs) Debug.Log("CAMPUS lighting venue diff " + d);
        Assert.IsEmpty(mismatches, $"against the browser's ({mismatches.Count}): {string.Join("; ", mismatches.Take(10))}");
        // (a shader the Metal compiler couldn't build here turns unsupported, and its materials' queue with it: a cold cache)
        Assert.IsEmpty(venueDiffs, string.Join("\n", venueDiffs.Take(3)));
        Object.Destroy(shot.gameObject);
    }
}
