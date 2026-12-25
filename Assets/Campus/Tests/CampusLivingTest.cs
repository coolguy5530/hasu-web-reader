using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using HasuCampus;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.AI;
using UnityEngine.TestTools;

/// <summary>
/// M6 living campus play-mode test: runtime NavMesh on stage 38, accelerated 4-slot school-day clock and K picker,
/// NPCs walking along NavMesh paths (live + virtual off-screen), pairwise NPC-to-NPC meetings from npcs-&lt;cid&gt;.json
/// with player-talk interrupt, distance-based animation/cloth LOD, and clean NavMesh teardown.
///   [CAMPUS_HUD_SHOTS=1] node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusLivingTest \
///     -testResults "$PWD/out/living.xml" -logFile "$PWD/out/living.log"
/// </summary>
public class CampusLivingTest : CampusPlayModeTest
{
    const int W = 1280, H = 720;
    RenderTexture ui;

    static void Log(string s) => Debug.Log("LIVING " + s);

    static IEnumerator Frames(int n)
    {
        for (int i = 0; i < n; i++) yield return null;
    }

    static IEnumerator Until(System.Func<bool> ok, float seconds)
    {
        float t = 0f;
        while (!ok() && t < seconds) { yield return null; t += Time.deltaTime; }
    }

    /// <summary>The camera's picture with the HUD's over it (CampusPictures.Shot).</summary>
    void ShotWithHud(Camera cam, string name) => CampusPictures.Shot(cam, name, W, H, ui);

    [UnityTest, Timeout(1800000)]
    public IEnumerator LivingCampus()
    {
        LogAssert.ignoreFailingMessages = true;
        Time.captureFramerate = 30;
        PlayerPrefs.DeleteKey("campus.talk.1031.1041");
        PlayerPrefs.DeleteKey("campus.talk.1041");

        var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
        var boot = new GameObject("Campus").AddComponent<CampusBootstrap>();
        CampusBootstrap.VirtualStick = Vector2.zero;
        yield return null;
        ui = new RenderTexture(W, H, 24);
        if (CampusPictures.HudShots) boot.Hud.Panel.targetTexture = ui;

        float waited = 0f;
        while (boot.state == CampusBootstrap.State.Loading && waited < 900f)
        {
            yield return null;
            waited += Time.unscaledDeltaTime;
        }
        Assert.AreEqual(CampusBootstrap.State.Ready, boot.state, "campus didn't load");
        Assert.IsNotNull(boot.NavMesh, "NavMesh wasn't created");
        Assert.IsNotNull(boot.Schedule, "Schedule wasn't created");
        Assert.IsNotNull(boot.Living, "Living controller wasn't created");

        // 1. Runtime NavMesh covers stage 38's key zones and builds paths between them.
        Assert.IsTrue(boot.NavMesh.IsReady, "runtime NavMesh didn't build");
        foreach (var (zone, pt) in new[]
        {
            ("gate", CampusSchedule.GateEast),
            ("courtyard", CampusSchedule.CourtyardCenter),
            ("hall2", CampusSchedule.Hall2Spot),
            ("gym", CampusSchedule.GymSpot),
        })
        {
            bool ok = NavMesh.SamplePosition(pt, out var hit, 6f, NavMesh.AllAreas);
            Log($"NavMesh sample {zone} {pt:F1} -> ok={ok} at {hit.position:F1}");
            Assert.IsTrue(ok, $"NavMesh missing walkable area at {zone}");
        }
        var samplePath = new List<Vector3>();
        Assert.IsTrue(boot.NavMesh.TryFindPath(CampusSchedule.GateEast, CampusSchedule.CourtyardCenter, samplePath),
            "NavMesh path gate -> courtyard failed");
        Assert.GreaterOrEqual(samplePath.Count, 2, "NavMesh path has fewer than 2 corners");
        Log($"NavMesh ready in {boot.NavMesh.BuildSeconds:F2} s; gate->courtyard corners={samplePath.Count} ({boot.NavMesh.LastStatus})");

        // Every trip of the day on the NavMesh (her spot in npcs.json to Morning's, then slot to slot round to Morning
        // again): a slot is long enough for the longest at the walk speed and as long again there.
        float longest = 0f;
        string longestTrip = null;
        var corners = new List<Vector3>();
        var order = new[] { CampusSchedule.DaySlot.Morning, CampusSchedule.DaySlot.Lunch, CampusSchedule.DaySlot.AfterSchool,
            CampusSchedule.DaySlot.Night, CampusSchedule.DaySlot.Morning };
        foreach (int cid in CampusSchedule.Members)
        {
            var from = boot.Talks.Of(cid).at;
            string fromName = "her spot";
            foreach (var slot in order)
            {
                var to = boot.Schedule.TargetFor(cid, slot).position;
                Assert.IsTrue(boot.NavMesh.TryFindPath(from, to, corners), $"no NavMesh path for {cid} from {fromName} to {slot}");
                Assert.AreEqual(NavMeshPathStatus.PathComplete, boot.NavMesh.LastStatus, $"{cid}: {fromName} to {slot} is partial");
                float metres = 0f;
                for (int k = 1; k < corners.Count; k++) metres += Vector3.Distance(corners[k - 1], corners[k]);
                if (metres > longest) { longest = metres; longestTrip = $"{boot.Talks.Of(cid).name} from {fromName} to {slot}"; }
                if (metres > 60f) Log($"trip {boot.Talks.Of(cid).name} {fromName} -> {slot}: {metres:F0} m, {metres / CampusLiving.VirtualWalkSpeed:F0} s");
                from = to;
                fromName = slot.ToString();
            }
        }
        float tripSeconds = longest / CampusLiving.VirtualWalkSpeed;
        Log($"longest trip: {longestTrip}, {longest:F0} m, {tripSeconds:F0} s at {CampusLiving.VirtualWalkSpeed} m/s; slot {CampusSchedule.SlotSeconds:F0} s");
        Assert.LessOrEqual(longest, CampusSchedule.LongestTripMetres + 1f, "the longest trip is longer than CampusSchedule.LongestTripMetres");
        Assert.LessOrEqual(2f * tripSeconds, CampusSchedule.SlotSeconds, "a slot is shorter than the longest trip and as long again there");

        // The exchanges for a meeting come from where it is: Ginko and Ceras have some in the courtyard; Sayaka and Ceras
        // have none at any campus place, so theirs comes from elsewhere at school.
        var here = boot.Talks.LoadPairExchange(1041, 1052, "courtyard", out bool hereAt);
        Assert.IsTrue(hereAt && here != null && here.at == "courtyard", "no courtyard exchange for Ginko and Ceras");
        var elsewhere = boot.Talks.LoadPairExchange(1032, 1052, "courtyard", out bool elsewhereAt);
        Assert.IsFalse(elsewhereAt, "Sayaka and Ceras have no exchange at a campus place in the data");
        Assert.IsNotNull(elsewhere, "Sayaka and Ceras have no school exchange at all");

        // 2. Accelerated clock advances Morning -> Lunch -> AfterSchool -> Night -> Morning, and K picker pins/unpins.
        var testClock = new CampusSchedule(boot.Schedule.DormAnchor, boot.Schedule.CafeteriaAnchor);
        Assert.AreEqual(CampusSchedule.DaySlot.Morning, testClock.Slot);
        testClock.Advance(CampusSchedule.DaySeconds * 0.25f + 1f);
        Assert.AreEqual(CampusSchedule.DaySlot.Lunch, testClock.Slot);
        testClock.Advance(CampusSchedule.DaySeconds * 0.25f);
        Assert.AreEqual(CampusSchedule.DaySlot.AfterSchool, testClock.Slot);
        testClock.Advance(CampusSchedule.DaySeconds * 0.25f);
        Assert.AreEqual(CampusSchedule.DaySlot.Night, testClock.Slot);
        testClock.Advance(CampusSchedule.DaySeconds * 0.25f);
        Assert.AreEqual(CampusSchedule.DaySlot.Morning, testClock.Slot);
        float frozenAt = testClock.NormalizedTime;
        testClock.Paused = true;
        testClock.Advance(120f);
        Assert.AreEqual(frozenAt, testClock.NormalizedTime, 1e-5f, "paused clock still advanced");

        // Trigger K picker via KeyDown and verify pin + auto-cycle items.
        boot.KeyDown = k => k == KeyCode.K;
        yield return null;
        boot.KeyDown = _ => false;
        Assert.IsTrue(boot.Menu.Open, "K key didn't open Time of day menu");
        Assert.AreEqual(6, boot.Menu.Count, "Time of day menu should have 6 items");
        boot.Menu.Pick(2); // Lunch
        Assert.AreEqual(CampusSchedule.DaySlot.Lunch, boot.Schedule.PinnedSlot, "Lunch pin didn't apply");
        Assert.AreEqual(CampusSchedule.DaySlot.Lunch, boot.Schedule.Slot);
        Assert.IsFalse(boot.Menu.Open, "picking a time slot should close the menu");

        boot.ShowClock();
        boot.Menu.Pick(0); // Auto cycle
        Assert.IsNull(boot.Schedule.PinnedSlot, "Auto cycle didn't clear pin");
        Assert.IsFalse(boot.Schedule.Paused, "Auto cycle didn't unpause");

        // 3. Lunch: Ginko computes a NavMesh path and walks it, while off-screen members advance virtually. The clip opens
        // on the walk's own view (the follow camera behind her, with the HUD's clock chip), then follows Ginko close.
        var ginko = boot.Slots.First(s => s.data.cid == 1041);
        var kosuzu = boot.Slots.First(s => s.data.cid == 1042);
        var hime = boot.Slots.First(s => s.data.cid == 1043);
        yield return Until(() => ginko.member != null && kosuzu.member != null, 120f);
        Assert.NotNull(ginko.member, "Ginko wasn't built near the gate");
        Assert.NotNull(kosuzu.member, "Kosuzu wasn't built near the school front");

        bool fastForward = false;
        var clip = ClipRecorder.Begin("m6-living", cam, ui, () => fastForward);
        // (the follow camera behind her, turned to the gate where Ginko sets off)
        var toGinko = ginko.member.transform.position - boot.Player.transform.position;
        boot.Follow.yaw = Mathf.Atan2(toGinko.x, toGinko.z) * Mathf.Rad2Deg;
        boot.Follow.pitch = 12f;
        boot.Follow.distance = 6f;
        boot.Schedule.SetPinned(CampusSchedule.DaySlot.Lunch);
        boot.Living.ReplanAll();
        yield return Frames(3);

        Assert.AreEqual(CampusLiving.AgentState.Walking, ginko.agentState, "Ginko should be walking to Lunch spot");
        Assert.GreaterOrEqual(ginko.path.Count, 2, "Ginko should have a NavMesh path");

        var ginkoStart = ginko.member.transform.position;
        var himeStart = hime.spot;
        bool sawWalkSpeed = false;
        yield return Frames(90); // the follow camera's view: the members setting off

        boot.Follow.enabled = false;
        // a camera standing still beside her way, low, turning to follow her: a planted foot should stay on its spot
        // of the ground as she walks past (no sliding)
        var standAtGinko = ginko.member.transform.position + ginko.member.transform.forward * 2.6f
            + ginko.member.transform.right * 2.2f + Vector3.up * 1.1f;
        for (int i = 0; i < 150; i++)
        {
            if (ginko.member.wantSpeed > 0.1f) sawWalkSpeed = true;
            cam.transform.position = standAtGinko;
            cam.transform.LookAt(ginko.member.transform.position + Vector3.up * 0.7f);
            if (i == 75) ShotWithHud(cam, "unity_m6_walking");
            yield return null;
        }

        float ginkoMoved = Vector2.Distance(
            new Vector2(ginkoStart.x, ginkoStart.z),
            new Vector2(ginko.member.transform.position.x, ginko.member.transform.position.z));
        float himeMoved = Vector2.Distance(
            new Vector2(himeStart.x, himeStart.z),
            new Vector2(hime.spot.x, hime.spot.z));
        Log($"Lunch walk (8 s): Ginko moved {ginkoMoved:F2} m at {ginko.member.WalkSpeed:F2} m/s (slot sync err " +
            $"{Vector3.Distance(ginko.spot, ginko.member.transform.position):F3} m); virtual Hime moved {himeMoved:F2} m (built={hime.member != null})");

        Assert.IsTrue(sawWalkSpeed, "Ginko's wantSpeed never became positive while walking");
        Assert.Greater(ginkoMoved, 2.0f, "Ginko didn't walk along her NavMesh path");
        Assert.Less(Vector3.Distance(ginko.spot, ginko.member.transform.position), 0.1f, "slot.spot didn't track walking member");
        Assert.Greater(himeMoved, 2.0f, "off-screen virtual NPC didn't advance along her NavMesh path");

        // 4. A pair meeting as it happens: Ginko and Kosuzu walk on to the cafeteria front (fast-forwarded, out of the clip,
        // the player watching from beside it so both stay built), meet, face each other and step through a real exchange
        // from npcs-<cid>.json, the overheard chip on the HUD.
        fastForward = true;
        // (Ginko's lunch is in the courtyard with Ceras, where the story has exchanges of theirs; she may meet others on the
        // way, with an exchange from elsewhere: this waits for one the story has where they are)
        var front = CampusSchedule.CourtyardSouth;
        var watchAt = boot.NavMesh.SampleFloor(front + new Vector3(0f, 0f, -5.5f), 4f);
        boot.Player.PlaceAt(watchAt, Quaternion.LookRotation(front - watchAt).eulerAngles.y);
        Time.timeScale = 6f;
        float until = 0f;
        var metOnTheWay = new List<string>();
        while (!(ginko.agentState == CampusLiving.AgentState.Chatting && ginko.chatAtPlace) && until < 400f)
        {
            if (ginko.agentState == CampusLiving.AgentState.Chatting && ginko.chatPartner != null
                && (metOnTheWay.Count == 0 || metOnTheWay[metOnTheWay.Count - 1] != ginko.chatPartner.data.name))
                metOnTheWay.Add(ginko.chatPartner.data.name);
            yield return null;
            until += Time.deltaTime;
        }
        Time.timeScale = 1f;
        Log($"after {until:F0} s of game time: Ginko {ginko.agentState} at {ginko.member?.transform.position:F1} with " +
            $"{ginko.chatPartner?.data.name ?? "nobody"} at the {ginko.chatPlace ?? "-"} (from there: {ginko.chatAtPlace}, the talk's " +
            $"place {ginko.chatTalk?.at ?? "-"}); met on the way: {string.Join(", ", metOnTheWay)}");
        Assert.AreEqual(CampusLiving.AgentState.Chatting, ginko.agentState, "Ginko met nobody where the story has an exchange of theirs");
        Assert.IsTrue(ginko.chatAtPlace, "Ginko's exchange isn't from where she is");
        Assert.AreEqual(ginko.chatPlace, ginko.chatTalk.at, "the exchange's place isn't where they meet");
        var partner = ginko.chatPartner;
        Assert.NotNull(partner, "Ginko's chat has no partner");
        Assert.NotNull(partner.member, "Ginko's partner isn't built");
        Assert.AreSame(ginko, partner.chatPartner, "the partner's partner isn't Ginko");
        Assert.AreEqual(CampusLiving.AgentState.Chatting, partner.agentState, "the partner didn't enter Chatting");
        Assert.IsNotNull(ginko.chatTalk, "pair meeting has no talk loaded");
        Assert.Greater(ginko.chatTalk.lines.Count, 0, "pair meeting talk has 0 lines");

        fastForward = false;
        var mid = (ginko.member.transform.position + partner.member.transform.position) * 0.5f;
        var across = partner.member.transform.position - ginko.member.transform.position;
        across.y = 0f;
        var side = Vector3.Cross(Vector3.up, across.normalized);
        var view = mid + side * 3.6f + Vector3.up * 1.45f;
        // the player stands just behind the camera (within AmbientRange), so the chip shows
        var standAt = boot.NavMesh.SampleFloor(mid + side * 5f, 3f);
        boot.Player.PlaceAt(standAt, Quaternion.LookRotation(mid - standAt).eulerAngles.y);
        float angleG = 180f, angleK = 180f;
        string ambient = null;
        bool ambientSet = false;
        int talkLines = ginko.chatTalk.lines.Count;
        // the whole exchange (a line every 3.2 s), and a second after it as they set off again
        int after = -1;
        for (int i = 0; i < 600 && (after < 0 || i < after); i++)
        {
            cam.transform.position = view;
            cam.transform.LookAt(mid + Vector3.up * 1.1f);
            if (i == 45)
            {
                // (the first line is up for 3.2 s from when they met)
                Assert.AreEqual(CampusLiving.AgentState.Chatting, ginko.agentState, "the exchange ended within 1.5 s");
                var gToK = partner.member.transform.position - ginko.member.transform.position; gToK.y = 0f;
                angleG = Vector3.Angle(ginko.member.transform.forward, gToK);
                angleK = Vector3.Angle(partner.member.transform.forward, -gToK);
                ambientSet = boot.Living.ActiveAmbient.HasValue;
                ambient = boot.Hud.AmbientText;
                ShotWithHud(cam, "unity_m6_meeting");
            }
            if (after < 0 && i > 45 && ginko.agentState != CampusLiving.AgentState.Chatting) after = i + 30;
            yield return null;
        }
        var clipDir = clip.End();
        Log($"Meeting: {ginko.data.name} <-> {partner.data.name}, {talkLines} lines, facing off {angleG:F1}° / {angleK:F1}°, " +
            $"ambient=\"{ambient}\"; ended={after >= 0}, then Ginko {ginko.agentState}, {partner.data.name} {partner.agentState}");
        Assert.GreaterOrEqual(Directory.GetFiles(clipDir, "*.jpg").Length, 240, "m6-living clip too short");
        Assert.Less(angleG, 25f, "Ginko didn't turn to face her partner");
        Assert.Less(angleK, 25f, "the partner didn't turn to face Ginko");
        Assert.IsTrue(ambientSet, "ActiveAmbient should be set within 10 m");
        Assert.IsFalse(string.IsNullOrEmpty(ambient), "HUD ambient chip text should be populated");
        Assert.GreaterOrEqual(after, 0, "the exchange didn't end");
        Assert.AreNotEqual(CampusLiving.AgentState.Chatting, partner.agentState, "the partner stayed in the chat after it ended");

        // Off cooldown again while still side by side, they start their next exchange
        ginko.chatCooldownUntil = 0f;
        partner.chatCooldownUntil = 0f;
        if (Vector3.Distance(ginko.member.transform.position, partner.member.transform.position) > CampusLiving.MeetingDistance - 0.3f)
            partner.member.PlaceAt(ginko.member.transform.position + (partner.member.transform.position - ginko.member.transform.position).normalized * 1.8f,
                partner.member.transform.eulerAngles.y);
        yield return Until(() => ginko.agentState == CampusLiving.AgentState.Chatting, 1f);
        Assert.AreEqual(CampusLiving.AgentState.Chatting, ginko.agentState, "Ginko didn't meet again off cooldown");
        // (whoever is nearest: in the courtyard at lunch, Kosuzu may be beside them too)
        partner = ginko.chatPartner;
        Assert.NotNull(partner?.member, "Ginko's new partner isn't built");

        // Player interrupting a pair meeting to talk to Ginko cleanly cancels the pair chat.
        var awayFromKosuzu = ginko.member.transform.position - partner.member.transform.position;
        awayFromKosuzu.y = 0f;
        awayFromKosuzu = awayFromKosuzu.sqrMagnitude > 1e-4f ? awayFromKosuzu.normalized : Vector3.left;
        var talkPos = boot.NavMesh.SampleFloor(ginko.member.transform.position + awayFromKosuzu * 1.6f, 3f);
        boot.Player.PlaceAt(talkPos, Quaternion.LookRotation(ginko.member.transform.position - talkPos).eulerAngles.y);
        yield return Until(() => boot.Near == ginko, 2f);
        Assert.AreSame(ginko, boot.Near, "Ginko should be in TalkDistance");
        boot.StartTalk();
        yield return Frames(3);
        Assert.AreSame(ginko, boot.Talking, "player talk with Ginko didn't start");
        Assert.AreNotEqual(CampusLiving.AgentState.Chatting, ginko.agentState, "Ginko stayed in pair chat during player talk");
        Assert.AreNotEqual(CampusLiving.AgentState.Chatting, partner.agentState, "the partner wasn't released from pair chat");
        var partnerAt = partner.member.transform.position;
        bool partnerOn = partner.agentState == CampusLiving.AgentState.Walking
            || Vector2.Distance(new Vector2(partnerAt.x, partnerAt.z), new Vector2(partner.goal.x, partner.goal.z)) < 1f;
        Assert.IsTrue(partnerOn, $"{partner.data.name} was left standing where the chat was cut off ({partner.agentState})");
        Assert.IsNull(ginko.chatPartner);
        Assert.AreEqual(0f, ginko.member.wantSpeed, 1e-4f, "Ginko should stand still while talking to player");
        boot.EndTalk();
        yield return Frames(3);

        // 5. Distance-based animation and cloth LOD on NPCs (Player always stays at LOD 0).
        boot.Player.held = true;
        boot.Player.PlaceAt(ginko.member.transform.position + Vector3.back * 6f, 0f);
        yield return Frames(3);
        Assert.AreEqual(0, ginko.member.LodLevel, "NPC within near distance should be LOD 0");
        Assert.IsTrue(ginko.member.ClothEnabled, "LOD 0 should keep cloth enabled");
        Assert.AreEqual(1, ginko.member.RigUpdateStride);

        boot.Player.PlaceAt(ginko.member.transform.position + Vector3.back * 25f, 0f);
        yield return Frames(3);
        Assert.AreEqual(1, ginko.member.LodLevel, "NPC at 25 m should be LOD 1");
        Assert.IsFalse(ginko.member.ClothEnabled, "LOD 1 should disable cloth on NPC");
        Assert.AreEqual(2, ginko.member.RigUpdateStride);

        boot.Player.PlaceAt(ginko.member.transform.position + Vector3.back * 42f, 0f);
        yield return Frames(3);
        Assert.AreEqual(2, ginko.member.LodLevel, "NPC at 42 m should be LOD 2");
        Assert.IsFalse(ginko.member.ClothEnabled, "LOD 2 should disable cloth on NPC");
        Assert.AreEqual(4, ginko.member.RigUpdateStride);
        boot.Player.held = false;

        Assert.AreEqual(0, boot.Player.LodLevel, "Player must stay at LOD 0");
        Assert.IsTrue(boot.Player.ClothEnabled, "Player cloth must never be disabled by LOD");

        // 6. Room round-trip deactivates and reactivates NavMesh; OnDestroy removes NavMeshData cleanly.
        boot.Follow.enabled = true;
        yield return boot.GoTo("06");
        Assert.AreEqual("06", boot.Place);
        Assert.IsFalse(boot.NavMesh.IsReady, "NavMesh should deactivate inside a room");
        yield return boot.GoTo(CampusBootstrap.Campus);
        Assert.AreEqual(CampusBootstrap.Campus, boot.Place);
        Assert.IsTrue(boot.NavMesh.IsReady, "NavMesh should reactivate on return to stage 38");

        var navRef = boot.NavMesh;
        Object.Destroy(boot.gameObject);
        yield return Frames(5);
        Assert.IsFalse(navRef.IsReady, "NavMesh instance still active after OnDestroy");
        Assert.IsFalse(navRef.HasData, "NavMeshData wasn't destroyed in OnDestroy");
        Assert.IsFalse(NavMesh.SamplePosition(CampusSchedule.GateEast, out _, 6f, NavMesh.AllAreas),
            "NavMesh surface remained registered after OnDestroy");
        Log("all M6 living campus checks passed");
    }

    /// <summary>The HUD's texture; the walk and the camera go with the base TearDown.</summary>
    protected override IEnumerator TearDownMore()
    {
        if (ui != null)
        {
            ui.Release();
            Object.Destroy(ui);
            ui = null;
        }
        yield break;
    }
}
