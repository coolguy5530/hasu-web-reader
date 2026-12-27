using System.Collections.Generic;
using System.IO;
using System.Linq;
using HasuCampus;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using UnityEngine;

/// <summary>
/// The recorded streams' readers (LiveChunks, LiveFaceTiming, LiveRecording) against the browser's own: the values
/// hasu-web-reader's live viewer code samples from the same chunks (out/live-reference/&lt;live&gt;.json, written by
/// `node --experimental-transform-types tools/live_reference.mjs`, which runs its src/live parsers and stores under node;
/// git-ignored like everything made from the recordings). Inconclusive without the reference or the local live store.
/// The Buds after Snowmelt (M17a) and the 1st music hall's four (M17d, each from its own reference).
///   node tools/run_unity.mjs -runTests -testPlatform EditMode -testFilter LiveChunksTest \
///     -testResults "$PWD/out/live-chunks.xml" -logFile "$PWD/out/live-chunks.log"
/// </summary>
public class LiveChunksTest
{
    const string Live = BudsShow.LiveId;

    static JObject Reference(string live = Live)
    {
        var file = Path.Combine(Application.dataPath, "..", "out", "live-reference", live + ".json");
        if (!File.Exists(file)) Assert.Inconclusive($"No reference at {file}: run node --experimental-transform-types tools/live_reference.mjs {live}");
        if (!File.Exists(Path.Combine(LiveRecording.StoreDirectory(live), "index.json"))) Assert.Inconclusive("No local live store");
        return JObject.Parse(File.ReadAllText(file));
    }

    static void Near(JToken expected, float[] actual, float tolerance, string what)
    {
        var e = expected.Select(x => (float)x).ToArray();
        Assert.AreEqual(e.Length, actual.Length, what + ": length");
        for (int i = 0; i < e.Length; i++) Assert.AreEqual(e[i], actual[i], tolerance, $"{what}[{i}]");
    }

    [TestCase(Live)]
    [TestCase("fes-20231030")]
    [TestCase("fes-20231030-2")]
    [TestCase("fes-20231228")]
    [TestCase("fes-20240229")]
    public void ChunksAndSamplesMatchTheBrowser(string live)
    {
        var reference = Reference(live);
        var rec = LiveRecording.Load(live);
        var song = reference["song"];
        var window = rec.ReadChunks((float)song["start"], (float)song["end"]);

        // the frames each chunk keeps once the tracking-restart frames are dropped
        int chunksChecked = 0;
        foreach (var chunk in ((JObject)reference["chunkFrames"]).Properties())
            foreach (var member in ((JObject)chunk.Value).Properties())
            {
                Assert.AreEqual((int)member.Value, window.FramesIn(int.Parse(chunk.Name), int.Parse(member.Name)), $"chunk {chunk.Name} member {member.Name}");
                chunksChecked++;
            }
        Assert.Greater(chunksChecked, 0);

        var muscles = new float[LiveChunks.Muscles];
        var subPos = new float[LiveChunks.SubMove * 3];
        var subRot = new float[LiveChunks.SubRotate * 4];
        var mouth = new float[LiveChunks.Mouth];
        int rows = 0, posed = 0, helpers = 0, blinks = 0;
        foreach (var m in ((JObject)reference["members"]).Properties())
        {
            int cid = int.Parse(m.Name);
            var member = rec.Members.Single(x => x.cid == cid);
            var faceFile = Path.Combine(AssetStore.Root, "live", "face", (string)m.Value["costume"] + "_face.json");
            var able = AbleBlink(File.Exists(faceFile) ? JObject.Parse(File.ReadAllText(faceFile)) : null);
            foreach (var row in m.Value["rows"])
            {
                // (the show's time in double, as the browser's: a float's 61 µs at 840 s moves a fast muscle by 3e-5)
                double t = (double)row["t"];
                string at = $"{m.Value["name"]} at {t:F3}";
                Assert.AreEqual((bool)row["visible"], member.VisibleAt((float)t), at + ": on stage");

                bool has = window.SampleMotion(cid, t, muscles, out var pos, out var rot, out var blend);
                var motion = row["motion"];
                Assert.AreEqual(motion != null && motion.Type != JTokenType.Null, has, at + ": a frame");
                if (has)
                {
                    Near(motion["pos"], new[] { pos.x, pos.y, pos.z }, 2e-4f, at + " pos");
                    var r = motion["rot"].Select(x => (float)x).ToArray();
                    float sign = Mathf.Sign(r[0] * rot.x + r[1] * rot.y + r[2] * rot.z + r[3] * rot.w);
                    Near(motion["rot"], new[] { rot.x * sign, rot.y * sign, rot.z * sign, rot.w * sign }, 2e-5f, at + " rot");
                    Near(motion["muscles"], muscles, 2e-5f, at + " muscles");
                    Assert.AreEqual((bool)motion["blend"], blend, at + ": blend");
                    posed++;
                }

                bool hasSub = window.SampleSub(cid, t, !has || blend, subPos, subRot);
                var sub = row["sub"];
                Assert.AreEqual(sub != null && sub.Type != JTokenType.Null, hasSub, at + ": helper bones");
                if (hasSub)
                {
                    Near(sub["pos"], subPos, 1e-6f, at + " helper positions");
                    Near(sub["rot"], subRot, 2e-5f, at + " helper rotations");
                    helpers++;
                }

                window.SampleLip(cid, t, mouth);
                Near(row["lip"], mouth, 1e-5f, at + " lip");

                var track = rec.Expressions(cid);
                var (next, last, w) = LiveFaceTiming.ExpressionAt(track, t);
                Assert.AreEqual((int)row["expr"][0], next, at + ": next expression");
                Assert.AreEqual((int)row["expr"][1], last, at + ": last expression");
                Assert.AreEqual((float)row["expr"][2], w, 1e-5f, at + ": expression weight");
                float blink = LiveFaceTiming.SwitchBlink(track, t, (n, l) => able(n) && able(l));
                Assert.AreEqual((float)row["blink"], blink, 1e-5f, at + ": blink");
                if (blink > 0) blinks++;
                rows++;
            }
        }
        Debug.Log($"CAMPUS live chunks {live}: {rows} samples against the browser's ({posed} posed, {helpers} with helper bones, {blinks} mid-blink), " +
                  $"{chunksChecked} chunk tracks, reference {reference["source"]?["sha"]}");
        Assert.Greater(posed, 10);
        Assert.Greater(helpers, 10);
    }

    // face.ts FaceRig's slots: a disabled slot or a missing clip draws another face and blinks like that one.
    static System.Func<int, bool> AbleBlink(JObject face)
    {
        if (face == null) return _ => true;
        var expressions = face["expressions"].ToArray();
        bool BlinkOf(string key) => (bool?)expressions.FirstOrDefault(x => (bool)x["enable"] && (string)x["key"] == key)?["ableBlink"] ?? true;
        var slots = new System.Collections.Generic.Dictionary<int, bool>();
        foreach (var e in expressions)
        {
            string own = (string)e["key"];
            bool enable = (bool)e["enable"];
            string key = enable ? own : (string)face["character"] == "tsuzuri" && (int)e["index"] == 3 ? "expression_laugh" : "expression_normal";
            if (face["face"][key] == null) key = "expression_normal";
            slots[(int)e["index"]] = enable && key == own ? (bool)e["ableBlink"] : BlinkOf(key);
        }
        return i => !slots.TryGetValue(i, out var b) || b;
    }

    [Test]
    public void SongsAndPerformers()
    {
        var reference = Reference();
        var rec = LiveRecording.Load(Live);
        var songs = rec.Songs.ToArray();
        Assert.AreEqual(6, songs.Length, "The Buds after Snowmelt's six songs");
        var otome = songs.Single(s => s.timeline == "3d_timeline_0050162381");
        Assert.AreEqual("Otome Anthology", otome.titleEn);
        Assert.AreEqual(805.998f, otome.start, 1e-3f);
        Assert.AreEqual(222.81f, otome.end - otome.start, 1e-2f);
        // Kaho and Ginko sing it; Rurino and Hime come on before it ends, for Vital Sign
        CollectionAssert.AreEquivalent(new[] { 1031, 1033, 1041, 1043 }, rec.OnStageDuring(otome.start, otome.end).Select(m => m.cid));
        CollectionAssert.AreEquivalent(((JObject)reference["members"]).Properties().Select(p => int.Parse(p.Name)),
            rec.OnStageDuring((float)reference["fixed"][0], (float)reference["fixed"][4] + 0.01f).Select(m => m.cid));
        var mic = rec.Items(1031).Single();
        Assert.AreEqual("3d_item_001171031", mic.Asset);
        Assert.AreEqual(HumanBodyBones.LeftHand, mic.bone);
        Assert.IsTrue(mic.ShownAt(900));
        Assert.IsFalse(mic.ShownAt(0.1f));
        Assert.Greater(rec.AudienceReactions.Count, 0);
    }

    /// <summary>
    /// The 1st music hall's four (M17d): each on the hall's version it was held in (第2部 on 18: its timelines name a
    /// stage 20 the game hasn't), their songs, the gaps in the 10月度 recordings, the 2023 ones keeping their twist; and
    /// a minute of each one's muscles centred on rest (2月度 packed them as (value + 1) × 10000, which the exporter
    /// already re-packed as everyone's × 1000; read the other way its members fold over).
    /// </summary>
    [Test]
    public void HallConcertRecordings()
    {
        var expect = new (string id, string stage, int songs, int gaps, bool twist)[]
        {
            ("fes-20231030", "3d_stage_19", 6, 2, false), ("fes-20231030-2", "3d_stage_18", 3, 1, false),
            ("fes-20231228", "3d_stage_22", 5, 0, false), ("fes-20240229", "3d_stage_25", 6, 0, true),
        };
        foreach (var (id, stage, songs, gaps, twist) in expect)
        {
            if (!File.Exists(Path.Combine(LiveRecording.StoreDirectory(id), "index.json"))) Assert.Inconclusive($"No {id} in the local live store");
            var rec = LiveRecording.Load(id);
            Assert.AreEqual(stage, rec.Stage, id);
            Assert.AreEqual(songs, rec.Songs.Count(), $"{id}: songs");
            Assert.AreEqual(gaps, rec.Gaps.Count, $"{id}: gaps");
            Assert.AreEqual(twist, rec.TwistDistribution, $"{id}: twist distribution");
            foreach (var g in rec.Gaps)
            {
                Assert.IsTrue(rec.InGap((g.from + g.to) / 2) && !rec.InGap(g.from - 0.01f) && !rec.InGap(g.to), $"{id}: the gap {g.from}–{g.to}");
                Assert.IsFalse(rec.Songs.Any(s => rec.GapDuring(s.start, s.end)), $"{id}: no song in a gap");
            }
            var song = rec.Songs.Last();
            var window = rec.ReadChunks(song.start, song.start + 60);
            var muscles = new float[LiveChunks.Muscles];
            var values = new List<float>();
            foreach (var m in rec.Members)
                for (float t = song.start; t < song.start + 60; t += 0.5f)
                    if (window.SampleMotion(m.cid, t, muscles, out _, out _, out _)) values.AddRange(muscles);
            values.Sort();
            float median = values.Count > 0 ? values[values.Count / 2] : float.NaN;
            int wild = values.Count(v => Mathf.Abs(v) > 5);
            Debug.Log($"CAMPUS live {id}: {values.Count} muscle values over a minute of {song.titleEn ?? song.label}, median {median:F3}, " +
                      $"from {values.FirstOrDefault():F2} to {values.LastOrDefault():F2}");
            Assert.Greater(values.Count, 1000, $"{id}: muscles sampled");
            // (as everyone's: centred on 0, a few fingers and arms past ±1, none near the ±10 a (value + 1) × 10000 packing read as × 1000 gives)
            Assert.Less(Mathf.Abs(median), 0.2f, $"{id}: muscles centred on rest");
            Assert.AreEqual(0, wild, $"{id}: no muscle past ±5");
        }
        // 第2部's Nonfiction Hero Show: Tsuzuri, Megumi, Kaho, Sayaka and Rurino on stage at some moment of it
        var second = LiveRecording.Load("fes-20231030-2");
        var hero = second.Songs.First();
        Assert.AreEqual("Nonfiction Hero Show", hero.titleEn);
        CollectionAssert.AreEquivalent(new[] { 1022, 1023, 1031, 1032, 1033 }, second.OnStageDuring(hero.start, hero.end).Select(m => m.cid));
    }

    [Test]
    public void BrokenChunksAreRefused()
    {
        Assert.Throws<InvalidDataException>(() => LiveChunks.ParseMotion(new byte[] { 76, 76, 83, 49, 0, 0, 0, 0 }));
        Assert.Throws<InvalidDataException>(() => LiveChunks.ParseSub(new byte[4]));
        Assert.Throws<InvalidDataException>(() => LiveChunks.ParseLip(null));
        // an empty track: nothing to sample, the mouth at rest
        var mouth = new float[6];
        LiveChunks.SampleLip(null, 1, mouth);
        CollectionAssert.AreEqual(FaceRig.RestMouth, mouth);
        Assert.IsFalse(LiveChunks.Sample(new LiveChunks.MotionTrack { times = new float[0], pos = new float[0], rot = new float[0], muscles = new short[0] },
            1, new float[95], out _, out _, out _));
    }

    [Test]
    public void SeededShufflesAsTheBrowsers()
    {
        // audience.ts rand and shuffled, run under node from its own source (the reference): doubles past 2^53, Math.imul
        var reference = Reference();
        foreach (var r in reference["rand"])
            Assert.AreEqual((double)r["value"], LiveAudience.Rand((double)r["seat"], (int)r["salt"]), 1e-12, $"rand({r["seat"]}, {r["salt"]})");
        foreach (var sh in reference["shuffles"])
            CollectionAssert.AreEqual(sh["order"].Select(x => (int)x).ToArray(), LiveAudience.Shuffled(7, (int)sh["seed"], (int)sh["salt"]),
                $"shuffled(7, {sh["seed"]}, {sh["salt"]})");
    }
}
