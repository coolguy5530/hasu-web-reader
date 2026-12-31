// M8 story quests: pure model, scenario-to-steps parser and localStorage progress (docs/campus-roadmap.md M8):
//   node --test src/campus/quests/quests.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CAMPUS, placeOf } from "../places.ts";
import { CampusCalendar, SEASONS, dressingOf } from "../season.ts";
import { CampusSchedule } from "../schedule.ts";
import { moodOf } from "../daylightLook.ts";
import {
  BG_TO_PLACE,
  CHAPTER_1_PLAYER_CID,
  CHAPTER_1_QUESTS,
  CHAPTER_1_SERIES_ID,
  QUEST_PROGRESS_SCHEMA_VERSION,
  QUEST_PROGRESS_STORAGE_KEY,
  SET_TO_PLACE,
  abandonQuest,
  advanceStep,
  applyQuestEnvironment,
  buildQuestPart,
  clearQuestProgress,
  completePart,
  completeStep,
  completedStepCount,
  createEmptyProgress,
  deserializeProgress,
  extractQuestSteps,
  extractScenarioBgNotes,
  foldShortCutaways,
  isPartCompleted,
  isStepCompleted,
  isStorySetPropId,
  jumpToStep,
  loadQuestProgress,
  parseScenarioToQuestSteps,
  questEnvironmentTarget,
  questPartListItems,
  questStepListItems,
  readChapterMetadataFromIndex,
  readerStepLink,
  resetPartProgress,
  resetProgress,
  resolveScenePlace,
  saveQuestProgress,
  serializeProgress,
  startPart,
  stepActionState,
  stepDisplayName,
  stepObjectiveText,
  stepPlaceLabel,
  stepPlaceSubLabel,
  turnBackgroundAssetPath,
  turnEnglishText,
  turnVoiceAssetPath,
} from "./index.ts";

const loadScenario = (slug) =>
  JSON.parse(readFileSync(new URL(`../../../public/data/scenarios/${slug}.json`, import.meta.url), "utf8"));

const storyIndex = JSON.parse(readFileSync(new URL("../../../public/data/story_index.json", import.meta.url), "utf8"));

/** Build a minimal synthetic DialogueTurn for edge-case testing. */
function makeTurn(index, opts = {}) {
  const {
    lineNumber = index + 1,
    characterId = null,
    bgId = null,
    bgComment = null,
    bgUrl = bgId && bgId !== "story_bg_image_000" ? `/assets/story/backgrounds/${bgId}.webp` : null,
    props = {},
    characters = {},
    preEvents = [],
    intraEvents = [],
  } = opts;
  return {
    index,
    lineNumber,
    scriptLineNum: lineNumber,
    timestampSec: index,
    durationSec: 1,
    type: "dialogue",
    speakerJp: "",
    speakerEn: "",
    characterId,
    characterColor: "#ffffff",
    characterLightColor: "#ffffff",
    iconUrl: null,
    voiceId: null,
    voiceUrl: null,
    voiceStartSec: 0,
    voiceEndSec: null,
    voicePart: 1,
    voiceTotalParts: 1,
    textJp: `line ${index}`,
    tokensJp: [],
    translations: {},
    preEvents,
    intraEvents,
    stateBefore: {
      background: {
        bgId,
        url: bgUrl,
        comment: bgComment,
        position: [0, 0, 27],
        scale: [1, 1],
        rotation: [0, 0, 0],
      },
      camera: { position: [0, 0, -10], rotation: [0, 0, 0], fov: 10, duration: 0, easing: 0 },
      lighting: {
        rotation: [0, 0, 0],
        color: [1, 1, 1],
        postEffect: null,
        dof: { enabled: false, focusDistance: 10, focalLength: 50, aperture: 5.6 },
        sepia: false,
        monochrome: false,
      },
      fade: { active: false, color: "#000000", duration: 0 },
      audio: { bgmId: null, bgmUrl: null, bgmTitle: null, bgmVolume: 1, ambience: [] },
      novelMode: false,
      characters,
      props,
    },
  };
}

function makeProp(id, visible = true, alias = id) {
  return {
    id,
    alias,
    glbUrl: "",
    extraGlbUrls: [],
    textureDir: "",
    textureMap: {},
    visible,
    position: [0, 0, 0],
    scale: [1, 1, 1],
    rotation: [0, 0, 0],
  };
}

function makeChar(characterId, costumeId, visible = true, position = [0, -1.25, -2]) {
  return {
    name: String(characterId),
    nameEn: String(characterId),
    characterId,
    color: "#ffffff",
    costumeId,
    glbUrl: "",
    eyeHighlightUrl: null,
    emotionDataUrl: "",
    emotionController: "",
    visible,
    position,
    rotation: [0, 180, 0],
    emotion: "NORMAL",
    motionId: "",
    motionUrl: "",
    motionDescription: "",
    lookAt: { mode: "none", value: 0 },
    blush: 0,
    tears: false,
  };
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

// ---------------------------------------------------------------- place table & catalog integrity

test("place mapping tables strictly reference verified Track E places in places.ts", () => {
  const allowedPlaces = new Set([
    CAMPUS,
    "classroom_day",
    "classroom_corridor",
    "club_1f",
    "hallway_2f",
    "clubroom_default",
    "lessonroom",
    "dorm_entrance",
    "dorm_room_kaho",
    "music_hall",
    "ppadv141_hall",
    "ppadv111_bath",
  ]);

  for (const [setId, target] of Object.entries(SET_TO_PLACE)) {
    assert.ok(isStorySetPropId(setId), `${setId} recognized as story set`);
    assert.ok(allowedPlaces.has(target.placeId), `${setId} -> ${target.placeId} in verified subset`);
    const p = placeOf(target.placeId);
    assert.ok(p, `${target.placeId} exists in places.ts`);
    assert.ok(p.reach === "door" || p.reach === "list", `${target.placeId} reach is door or list`);
    const res = resolveScenePlace(setId, undefined);
    assert.equal(res.placeId, p.id);
    assert.equal(res.placeReach, p.reach);
    assert.equal(res.mode, "3d");
  }

  for (const [bgId, target] of Object.entries(BG_TO_PLACE)) {
    assert.ok(allowedPlaces.has(target.placeId), `${bgId} -> ${target.placeId} in verified subset`);
    const p = placeOf(target.placeId);
    assert.ok(p, `${target.placeId} exists in places.ts`);
    assert.equal(p.reach, "door", `${bgId} -> ${target.placeId} is reachable by door`);
    const res = resolveScenePlace(undefined, bgId);
    assert.equal(res.placeId, p.id);
    assert.equal(res.placeReach, "door");
    assert.equal(res.mode, "3d");
  }

  // Distinct reach: ppadv141_hall and ppadv111_bath are Places-list only, not door-reachable
  assert.equal(resolveScenePlace("ppadv141_hall").placeReach, "list");
  assert.equal(resolveScenePlace("ppadv111_bath").placeReach, "list");
  assert.equal(resolveScenePlace("ppadv101_clubroom").placeReach, "door");
  assert.equal(resolveScenePlace("ppadv131_lessonroom").placeReach, "door");
  assert.equal(resolveScenePlace("ppadv201_kahoroom").placeReach, "door");
});

test("CHAPTER_1_QUESTS matches story_index.json verbatim (103期 April, 5 parts, player Kaho 1031)", () => {
  assert.equal(CHAPTER_1_QUESTS.seriesId, CHAPTER_1_SERIES_ID);
  assert.equal(CHAPTER_1_QUESTS.playerCid, CHAPTER_1_PLAYER_CID);
  assert.equal(CHAPTER_1_QUESTS.playerCid, 1031);
  assert.equal(CHAPTER_1_QUESTS.term, "103期");
  assert.equal(CHAPTER_1_QUESTS.month, "April");
  assert.equal(CHAPTER_1_QUESTS.parts.length, 5);

  const series = readChapterMetadataFromIndex(storyIndex);
  assert.ok(series, "series 103001 exists in story_index.json");
  assert.equal(series.yearText, CHAPTER_1_QUESTS.term);
  assert.equal(series.monthText, CHAPTER_1_QUESTS.month);
  assert.equal(series.parts.length, 5);
  assert.deepEqual(
    CHAPTER_1_QUESTS.parts.map((p) => [p.slug, p.scriptId, p.scenarioPath]),
    series.parts.map((p) => [p.slug, p.scriptId, `scenarios/${p.slug}.json`]),
  );
  assert.equal(readChapterMetadataFromIndex(storyIndex, "999999"), null);
});

// ---------------------------------------------------------------- real Chapter 1 scenarios (737 turns)

const chapter1Parts = CHAPTER_1_QUESTS.parts.map((desc) => {
  const scen = loadScenario(desc.slug);
  return {
    desc,
    scen,
    part: buildQuestPart(scen, { foldCutaways: false }),
    folded: buildQuestPart(scen),
  };
});

test("real Chapter 1: 737 total turns with contiguous zero-gap zero-overlap coverage (raw 74 -> folded 45 steps)", () => {
  const expectedCounts = [138, 132, 167, 122, 178];
  assert.deepEqual(chapter1Parts.map((x) => x.part.totalTurns), expectedCounts);
  assert.equal(chapter1Parts.reduce((sum, x) => sum + x.part.totalTurns, 0), 737);
  assert.deepEqual(chapter1Parts.map((x) => x.part.steps.length), [15, 12, 15, 12, 20]);
  assert.equal(chapter1Parts.reduce((sum, x) => sum + x.part.steps.length, 0), 74);
  assert.deepEqual(chapter1Parts.map((x) => x.folded.steps.length), [15, 8, 9, 6, 7]);
  assert.equal(chapter1Parts.reduce((sum, x) => sum + x.folded.steps.length, 0), 45);

  for (const { desc, scen, part, folded } of chapter1Parts) {
    assert.equal(extractQuestSteps, parseScenarioToQuestSteps);
    for (const variant of [part, folded]) {
      assert.equal(variant.slug, desc.slug);
      assert.equal(variant.scriptId, desc.scriptId);
      assert.equal(variant.seriesId, CHAPTER_1_SERIES_ID);
      assert.equal(variant.playerCid, 1031);
      assert.equal(variant.seriesTitleJp, scen.episode.seriesTitleJp);
      assert.equal(variant.partTitleJp, scen.episode.partTitleJp);
      assert.ok(variant.steps.length > 0, `${desc.slug} has steps`);

      let expectedTurn = 0;
      for (let i = 0; i < variant.steps.length; i++) {
        const s = variant.steps[i];
        assert.equal(s.index, i, `${desc.slug} step ${i} index`);
        assert.equal(s.startTurn, expectedTurn, `${desc.slug} step ${i} contiguous startTurn`);
        assert.ok(s.endTurn >= s.startTurn, `${desc.slug} step ${i} endTurn >= startTurn`);
        assert.equal(s.turnCount, s.endTurn - s.startTurn + 1, `${desc.slug} step ${i} turnCount`);
        assert.equal(s.startLine, scen.turns[s.startTurn].lineNumber, `${desc.slug} step ${i} startLine`);
        assert.equal(s.endLine, scen.turns[s.endTurn].lineNumber, `${desc.slug} step ${i} endLine`);

        // Place resolution invariants
        if (s.placeId !== null) {
          const place = placeOf(s.placeId);
          assert.ok(place, `${desc.slug} step ${i} placeId ${s.placeId} in places.ts`);
          assert.equal(s.placeReach, place.reach, `${desc.slug} step ${i} placeReach matches places.ts`);
          assert.equal(s.mode, "3d", `${desc.slug} step ${i} mapped place has mode 3d`);
          if (s.placeId === CAMPUS) assert.ok(s.campusSpot, `${desc.slug} step ${i} campus step has campusSpot`);
          else assert.equal(s.campusSpot, undefined, `${desc.slug} step ${i} non-campus step omits campusSpot`);
        } else {
          assert.equal(s.placeReach, null, `${desc.slug} step ${i} unmapped placeReach is null`);
          assert.equal(s.mode, "2d", `${desc.slug} step ${i} unmapped place has mode 2d`);
          assert.equal(s.campusSpot, undefined);
        }

        // 3D set steps never leak a leftover 2D background or bgNote
        if (s.propSet) {
          assert.equal(s.background, undefined, `${desc.slug} step ${i} propSet suppresses leftover bg`);
          assert.equal(s.bgNote, undefined, `${desc.slug} step ${i} propSet suppresses leftover bgNote`);
        }

        // Cast and costumes are sorted & unique
        assert.deepEqual(s.cast, [...new Set(s.cast)].sort((a, b) => a - b));
        assert.deepEqual(s.costumeIds, [...new Set(s.costumeIds)].sort());

        expectedTurn = s.endTurn + 1;
      }
      assert.equal(expectedTurn, scen.turns.length, `${desc.slug} covers all turns`);
    }
  }
});

test("real Chapter 1 Part 1: bus, gate, dorm entrance (absorbs blank 000 crossfade), classroom, no stale bgNotes", () => {
  const { steps } = chapter1Parts[0].part;
  assert.equal(steps.length, 15);

  // Bus ride (2D unmapped)
  assert.equal(steps[3].startTurn, 3);
  assert.equal(steps[3].endTurn, 52);
  assert.equal(steps[3].mode, "2d");
  assert.equal(steps[3].placeId, null);
  assert.equal(steps[3].background, "story_bg_image_050");
  assert.equal(steps[3].bgNote, "市内バス車内（朝）");
  assert.deepEqual(steps[3].cast, [1031, 1032]);

  // Daydream 048 had stale carried-over "夢オチ背景" from 054 -> must be undefined
  assert.equal(steps[5].background, "story_bg_image_048");
  assert.equal(steps[5].bgNote, undefined);

  // Main gate (3D campus/gate)
  assert.equal(steps[7].placeId, CAMPUS);
  assert.equal(steps[7].campusSpot, "gate");
  assert.equal(steps[7].placeReach, "door");
  assert.equal(steps[7].background, "story_bg_image_002");
  assert.equal(steps[7].bgNote, "学校(蓮ノ空女学院)正門前(パン演出用の青空込)");

  // Dorm entrance (T67..71 absorbs blank story_bg_image_000 at T71 without leaking "クロスフェード時間2秒を指定")
  assert.equal(steps[10].startTurn, 67);
  assert.equal(steps[10].endTurn, 71);
  assert.equal(steps[10].placeId, "dorm_entrance");
  assert.equal(steps[10].placeReach, "door");
  assert.equal(steps[10].background, "story_bg_image_036");
  assert.equal(steps[10].bgNote, "背景　寮エントランス");
  assert.deepEqual(steps[10].cast, [1031]);

  // Classroom
  assert.equal(steps[11].startTurn, 72);
  assert.equal(steps[11].endTurn, 92);
  assert.equal(steps[11].placeId, "classroom_day");
  assert.equal(steps[11].bgNote, "教室朝");

  // Around school 051 had stale "教室朝" -> must be undefined
  assert.equal(steps[12].background, "story_bg_image_051");
  assert.equal(steps[12].mode, "2d");
  assert.equal(steps[12].bgNote, undefined);

  // Schoolyard 005 at T94..133 recovers its own verbatim note from T1 (NOT stale "教室朝")
  assert.equal(steps[13].placeId, CAMPUS);
  assert.equal(steps[13].campusSpot, "gym");
  assert.equal(steps[13].bgNote, "蓮ノ空女学院（学校）校庭・体育館外観昼");
});

test("real Chapter 1 Part 2: storeroom (2D), clubroom, music hall, ppadv141_hall (list), stage wing (2D), Kaho's room", () => {
  const { steps } = chapter1Parts[1].part;
  assert.equal(steps.length, 12);

  // Storeroom is 2D unmapped
  assert.equal(steps[4].background, "story_bg_image_006");
  assert.equal(steps[4].mode, "2d");
  assert.equal(steps[4].placeId, null);
  assert.equal(steps[4].bgNote, "蓮ノ空女学院（学校）物置 昼");

  // Club hallway -> clubroom (merges 017 + 019, neither has a non-stale note in Part 2)
  assert.equal(steps[5].placeId, "hallway_2f");
  assert.equal(steps[5].bgNote, "部室棟 部室前廊下 昼");
  assert.equal(steps[6].startTurn, 45);
  assert.equal(steps[6].endTurn, 68);
  assert.equal(steps[6].placeId, "clubroom_default");
  assert.equal(steps[6].bgNote, undefined);

  // Music hall exterior -> ppadv141_hall (reach: "list") -> stage wing 013 (2D unmapped) -> Kaho's room (door)
  assert.equal(steps[8].placeId, "music_hall");
  assert.equal(steps[8].placeReach, "door");
  assert.equal(steps[8].bgNote, undefined);

  assert.equal(steps[9].propSet, "ppadv141_hall");
  assert.equal(steps[9].placeId, "ppadv141_hall");
  assert.equal(steps[9].placeReach, "list");
  assert.equal(steps[9].mode, "3d");

  assert.equal(steps[10].background, "story_bg_image_013");
  assert.equal(steps[10].mode, "2d");
  assert.equal(steps[10].placeId, null);
  assert.equal(steps[10].bgNote, undefined);
  assert.deepEqual(steps[10].cast, [1021, 1022, 1031, 1032]);

  assert.equal(steps[11].propSet, "ppadv201_kahoroom");
  assert.equal(steps[11].placeId, "dorm_room_kaho");
  assert.equal(steps[11].placeReach, "door");
});

test("real Chapter 1 Part 3: ppadv111_bath (list) towels & no offscreen Kozue, skating rink (2D), no stale gate notes", () => {
  const { steps } = chapter1Parts[2].part;
  assert.equal(steps.length, 15);

  // Student council room exterior (not in places.ts -> 2D)
  assert.equal(steps[0].background, "story_bg_image_053");
  assert.equal(steps[0].mode, "2d");
  assert.equal(steps[0].placeId, null);
  assert.equal(steps[0].bgNote, undefined);

  // Gate has verbatim note; following classroom/corridor/storeroom/clubroom/hallway carried stale gate note -> undefined
  assert.equal(steps[1].placeId, CAMPUS);
  assert.equal(steps[1].bgNote, "学校(蓮ノ空女学院)正門前(パン演出用の青空込)");
  for (const idx of [2, 3, 4, 5, 6, 7]) {
    assert.equal(steps[idx].bgNote, undefined, `Part 3 step ${idx} drops stale gate bgNote`);
  }

  // Dorm bath: reach "list", ONLY Kaho & Sayaka in bath towels (Kozue parked at [1000,1000,1000] excluded!)
  assert.equal(steps[8].propSet, "ppadv111_bath");
  assert.equal(steps[8].placeId, "ppadv111_bath");
  assert.equal(steps[8].placeReach, "list");
  assert.equal(steps[8].mode, "3d");
  assert.deepEqual(steps[8].cast, [1031, 1032]);
  assert.deepEqual(steps[8].costumeIds, ["3d_costume_2003103103", "3d_costume_2003103204"]);
  assert.deepEqual(steps[8].costumesByCharacter, {
    1031: ["3d_costume_2003103103"],
    1032: ["3d_costume_2003103204"],
  });

  // Skating rink 2D flashback preserves exact bgIds & verbatim notes
  assert.equal(steps[9].background, "story_bg_image_086");
  assert.equal(steps[9].bgNote, "県民スポレクプラザ/外観");
  assert.equal(steps[9].mode, "2d");
  assert.equal(steps[10].background, "story_bg_image_087");
  assert.equal(steps[10].bgNote, "県民スポレクプラザ/館内");
  assert.equal(steps[11].background, "story_bg_image_089");
  assert.equal(steps[11].bgNote, "県民スポレクプラザ/スケートリンク");
  assert.equal(steps[13].propSet, "ppadv141_hall");
  assert.equal(steps[13].placeReach, "list");
});

test("real Chapter 1 Part 4: clubroom merge (018+016), lessonroom training wear, Kaho's room pajamas (no hidden cast leak)", () => {
  const { steps } = chapter1Parts[3].part;
  assert.equal(steps.length, 12);

  // Clubroom merges 018 (2 turns) + 016 (39 turns) with primary bg 016 and note "部室棟 部室 昼"
  assert.equal(steps[1].startTurn, 3);
  assert.equal(steps[1].endTurn, 43);
  assert.equal(steps[1].placeId, "clubroom_default");
  assert.equal(steps[1].background, "story_bg_image_016");
  assert.equal(steps[1].bgNote, "部室棟 部室 昼");

  // Schoolyard 005 at T58 had stale classroom corridor note -> undefined
  assert.equal(steps[3].background, "story_bg_image_005");
  assert.equal(steps[3].bgNote, undefined);

  // Lesson room: Kozue & Kaho in training wear only (hidden Sayaka excluded)
  assert.equal(steps[4].propSet, "ppadv131_lessonroom");
  assert.equal(steps[4].placeId, "lessonroom");
  assert.equal(steps[4].placeReach, "door");
  assert.deepEqual(steps[4].cast, [1021, 1031]);
  assert.deepEqual(steps[4].costumeIds, ["3d_costume_3009102101", "3d_costume_3009103101"]);

  // Kaho's room: Kaho alone in pajamas (hidden Kozue & Sayaka excluded)
  assert.equal(steps[10].propSet, "ppadv201_kahoroom");
  assert.equal(steps[10].placeId, "dorm_room_kaho");
  assert.equal(steps[10].placeReach, "door");
  assert.deepEqual(steps[10].cast, [1031]);
  assert.deepEqual(steps[10].costumeIds, ["3d_costume_2004103101"]);
});

test("real Chapter 1 Part 5: clubroom 3D set, daytime rooftop (2D), stage wing (2D) with multi-costume Kaho", () => {
  const { steps } = chapter1Parts[4].part;
  assert.equal(steps.length, 20);

  // Classroom 003 had stale classroom corridor note -> undefined; offscreen parked Kozue/Sayaka/Tsuzuri excluded
  assert.equal(steps[1].placeId, "classroom_day");
  assert.equal(steps[1].bgNote, undefined);
  assert.deepEqual(steps[1].cast, [1031]);

  // Clubroom 3D set (ppadv101_clubroom -> clubroom_default, reach "door")
  assert.equal(steps[8].propSet, "ppadv101_clubroom");
  assert.equal(steps[8].placeId, "clubroom_default");
  assert.equal(steps[8].placeReach, "door");
  assert.deepEqual(steps[8].cast, [1021, 1031, 1032]);

  // Daytime rooftop is 2D unmapped
  assert.equal(steps[12].background, "story_bg_image_058");
  assert.equal(steps[12].mode, "2d");
  assert.equal(steps[12].placeId, null);
  assert.equal(steps[12].bgNote, "学校 屋上");

  // Montage T140: silent Tsuzuri is actually on stage in training wear
  assert.equal(steps[17].placeId, "lessonroom");
  assert.deepEqual(steps[17].cast, [1022, 1031]);
  assert.deepEqual(steps[17].costumeIds, ["3d_costume_3009102201"]);

  // Music hall stage wing (2D unmapped): Kaho wears BOTH uniform and stage dress across turns
  assert.equal(steps[19].startTurn, 143);
  assert.equal(steps[19].endTurn, 177);
  assert.equal(steps[19].background, "story_bg_image_013");
  assert.equal(steps[19].bgNote, "音楽堂ライブステージ裏（袖）昼");
  assert.equal(steps[19].mode, "2d");
  assert.equal(steps[19].placeId, null);
  assert.deepEqual(steps[19].cast, [1021, 1031]);
  assert.deepEqual(steps[19].costumesByCharacter, {
    1021: ["3d_costume_3002102102"],
    1031: ["3d_costume_1001103101", "3d_costume_3002103101"],
  });
});

// ---------------------------------------------------------------- synthetic edge cases

test("synthetic: empty turns returns empty step list", () => {
  assert.deepEqual(parseScenarioToQuestSteps({ turns: [] }), []);
});

test("synthetic: 3D set -> 2D bg transition and hidden 3D set revealing 2D bg", () => {
  const turns = [
    makeTurn(0, {
      characterId: 1031,
      bgId: "story_bg_image_050",
      bgComment: "市内バス車内（朝）",
      props: { room: makeProp("ppadv101_clubroom", true) },
      characters: { 花帆: makeChar(1031, "3d_costume_1001103101", true) },
    }),
    makeTurn(1, {
      characterId: 1031,
      bgId: "story_bg_image_050",
      bgComment: "市内バス車内（朝）",
      // 3D set hidden -> falls through to 2D bus background
      props: { room: makeProp("ppadv101_clubroom", false) },
      characters: { 花帆: makeChar(1031, "3d_costume_1001103101", true) },
    }),
  ];

  const steps = parseScenarioToQuestSteps({ turns });
  assert.equal(steps.length, 2);

  assert.equal(steps[0].propSet, "ppadv101_clubroom");
  assert.equal(steps[0].background, undefined);
  assert.equal(steps[0].bgNote, undefined);
  assert.equal(steps[0].placeId, "clubroom_default");
  assert.equal(steps[0].placeReach, "door");
  assert.equal(steps[0].mode, "3d");

  assert.equal(steps[1].propSet, undefined);
  assert.equal(steps[1].background, "story_bg_image_050");
  assert.equal(steps[1].bgNote, "市内バス車内（朝）");
  assert.equal(steps[1].placeId, null);
  assert.equal(steps[1].placeReach, null);
  assert.equal(steps[1].mode, "2d");
});

test("synthetic: missing bgNote, whitespace bgNote, and stale carry-over suppression", () => {
  const turns = [
    makeTurn(0, { bgId: "story_bg_image_049", bgComment: "   " }),
    makeTurn(1, { bgId: "story_bg_image_050", bgComment: "市内バス車内（朝）" }),
    // bgId changes to 052 with identical carried-over comment and no explicit bg_show comment
    makeTurn(2, { bgId: "story_bg_image_052", bgComment: "市内バス車内（朝）" }),
    // bgId changes to 006 with explicit bg_show inline comment matching earlier string (should still be accepted!)
    makeTurn(3, {
      bgId: "story_bg_image_006",
      bgComment: "市内バス車内（朝）",
      preEvents: [{ type: "bg_show", timestampSec: 3, bgId: "story_bg_image_006", comment: "物置" }],
    }),
  ];

  const notes = extractScenarioBgNotes(turns);
  assert.equal(notes.get("story_bg_image_049"), undefined);
  assert.equal(notes.get("story_bg_image_050"), "市内バス車内（朝）");
  assert.equal(notes.get("story_bg_image_052"), undefined);
  assert.equal(notes.get("story_bg_image_006"), "物置");

  const steps = parseScenarioToQuestSteps({ turns });
  assert.equal(steps[0].bgNote, undefined);
  assert.equal(steps[1].bgNote, "市内バス車内（朝）");
  assert.equal(steps[2].bgNote, undefined);
  assert.equal(steps[3].bgNote, "物置");
});

test("synthetic: unknown 3D set and off-campus 3D set fall back cleanly to 2D with placeId null", () => {
  const turns = [
    makeTurn(0, {
      props: { set: makeProp("ppadv199_unknown_set", true) },
      bgId: "story_bg_image_002",
      bgComment: "正門前",
    }),
    makeTurn(1, {
      props: { beach: makeProp("ppadv112_beach", true) },
      bgId: "story_bg_image_002",
      bgComment: "正門前",
    }),
  ];

  const steps = parseScenarioToQuestSteps({ turns });
  assert.equal(steps.length, 2);

  assert.equal(steps[0].propSet, "ppadv199_unknown_set");
  assert.equal(steps[0].placeId, null);
  assert.equal(steps[0].placeReach, null);
  assert.equal(steps[0].mode, "2d");
  assert.equal(steps[0].background, undefined);
  assert.equal(steps[0].bgNote, undefined);

  assert.equal(steps[1].propSet, "ppadv112_beach");
  assert.equal(steps[1].placeId, null);
  assert.equal(steps[1].placeReach, null);
  assert.equal(steps[1].mode, "2d");
});

test("synthetic: offscreen parked characters excluded, narration/non-member speakers handled, blank turn 0 safe", () => {
  const turns = [
    makeTurn(0, {
      bgId: "story_bg_image_000",
      bgComment: "クロスフェード時間2秒を指定",
      characterId: null,
      characters: {
        花帆: makeChar(1031, "3d_costume_1001103101", true, [100, 0, 0]),
        梢: makeChar(1021, "3d_costume_1001102101", true, [1000, 1000, 1000]),
        さやか: makeChar(1032, "3d_costume_1001103201", false, [0, -1.25, -2]),
      },
    }),
    makeTurn(1, {
      bgId: "story_bg_image_003",
      bgComment: "教室朝",
      characterId: 1031,
      characters: {
        花帆: makeChar(1031, "3d_costume_1001103101", true, [0.2, -1.25, -2]),
        梢: makeChar(1021, "3d_costume_1001102101", true, [1000, 1000, 1000]),
      },
    }),
  ];

  const steps = parseScenarioToQuestSteps({ turns });
  assert.equal(steps.length, 2);
  assert.equal(steps[0].mode, "2d");
  assert.equal(steps[0].placeId, null);
  assert.equal(steps[0].background, "story_bg_image_000");
  assert.equal(steps[0].bgNote, undefined);
  assert.deepEqual(steps[0].cast, []);
  assert.deepEqual(steps[0].costumeIds, []);

  assert.equal(steps[1].placeId, "classroom_day");
  assert.deepEqual(steps[1].cast, [1031]);
  assert.deepEqual(steps[1].costumeIds, ["3d_costume_1001103101"]);
});

// ---------------------------------------------------------------- progress.ts lifecycle & persistence

test("progress: full lifecycle (start, advance, complete, jump, abandon, reset) and immutability", () => {
  const p0 = createEmptyProgress();
  assert.equal(p0.version, QUEST_PROGRESS_SCHEMA_VERSION);
  assert.equal(p0.activePartSlug, null);
  assert.equal(p0.currentStepIndex, 0);
  assert.deepEqual(p0.completedPartSlugs, []);
  assert.deepEqual(p0.completedStepsByPart, {});

  // Start part 1 (3 steps), clamping out-of-range start index
  const p1 = startPart(p0, "103-ep1-part1", 3, -5);
  assert.equal(p1.activePartSlug, "103-ep1-part1");
  assert.equal(p1.currentStepIndex, 0);
  assert.equal(p0.activePartSlug, null, "startPart does not mutate input");

  // Advance step 0 -> 1 -> 2 -> part complete & idle
  const p2 = advanceStep(p1, 3);
  assert.equal(p2.activePartSlug, "103-ep1-part1");
  assert.equal(p2.currentStepIndex, 1);
  assert.equal(isStepCompleted(p2, "103-ep1-part1", 0), true);
  assert.equal(isStepCompleted(p2, "103-ep1-part1", 1), false);
  assert.equal(isPartCompleted(p2, "103-ep1-part1"), false);

  const p3 = advanceStep(p2, 3);
  assert.equal(p3.currentStepIndex, 2);
  assert.equal(completedStepCount(p3, "103-ep1-part1"), 2);

  const p4 = advanceStep(p3, 3);
  assert.equal(p4.activePartSlug, null);
  assert.equal(p4.currentStepIndex, 0);
  assert.equal(isPartCompleted(p4, "103-ep1-part1"), true);
  assert.deepEqual(p4.completedStepsByPart["103-ep1-part1"], [0, 1, 2]);
  assert.deepEqual(p4.completedPartSlugs, ["103-ep1-part1"]);

  // Jump & out-of-order completeStep on part 2 (2 steps)
  let p5 = startPart(p4, "103-ep1-part2", 2, 0);
  p5 = jumpToStep(p5, 99, 2);
  assert.equal(p5.currentStepIndex, 1);
  p5 = completeStep(p5, "103-ep1-part2", 1, 2);
  assert.equal(isPartCompleted(p5, "103-ep1-part2"), false);
  p5 = completeStep(p5, "103-ep1-part2", 0, 2);
  assert.equal(isPartCompleted(p5, "103-ep1-part2"), true);
  assert.deepEqual(p5.completedPartSlugs, ["103-ep1-part1", "103-ep1-part2"]);

  // Abandon active quest preserves completed history
  const p6 = abandonQuest(p5);
  assert.equal(p6.activePartSlug, null);
  assert.equal(p6.currentStepIndex, 0);
  assert.deepEqual(p6.completedPartSlugs, ["103-ep1-part1", "103-ep1-part2"]);

  // Direct completePart & single-part reset & full reset
  const p7 = completePart(startPart(p6, "103-ep1-part3", 4, 2), "103-ep1-part3", 4);
  assert.equal(p7.activePartSlug, null);
  assert.deepEqual(p7.completedStepsByPart["103-ep1-part3"], [0, 1, 2, 3]);
  assert.equal(isPartCompleted(p7, "103-ep1-part3"), true);

  const p8 = resetPartProgress(p7, "103-ep1-part2");
  assert.equal(isPartCompleted(p8, "103-ep1-part2"), false);
  assert.equal(completedStepCount(p8, "103-ep1-part2"), 0);
  assert.equal(isPartCompleted(p8, "103-ep1-part1"), true);

  const p9 = resetProgress();
  assert.deepEqual(p9, createEmptyProgress());

  // Invalid inputs are no-ops
  assert.equal(startPart(p0, "", 3), p0);
  assert.equal(startPart(p0, "103-ep1-part1", 0), p0);
  assert.equal(advanceStep(p0, 3), p0);
  assert.equal(jumpToStep(p0, 1, 3), p0);
  assert.equal(completeStep(p0, "103-ep1-part1", -1, 3), p0);
  assert.equal(completeStep(p0, "103-ep1-part1", 3, 3), p0);

  // Prototype property names never leak through completedStepsByPart lookups
  for (const protoKey of ["hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toString", "constructor"]) {
    assert.equal(completedStepCount(p0, protoKey), 0, `completedStepCount(${protoKey})`);
    assert.equal(isStepCompleted(p0, protoKey, 0), false, `isStepCompleted(${protoKey})`);
  }
});

test("progress: localStorage round-trip, corrupt JSON, schema version, and quota/security failures", () => {
  const store = makeMemoryStorage();

  let state = startPart(createEmptyProgress(), "103-ep1-part1", 15, 4);
  state = completeStep(state, "103-ep1-part1", 0, 15);
  state = completeStep(state, "103-ep1-part1", 2, 15);
  state = completePart(state, "103-ep1-part2", 2);

  assert.equal(saveQuestProgress(state, store), true);
  assert.ok(store.map.has(QUEST_PROGRESS_STORAGE_KEY));
  assert.deepEqual(loadQuestProgress(store), state);

  assert.equal(clearQuestProgress(store), true);
  assert.equal(store.map.has(QUEST_PROGRESS_STORAGE_KEY), false);
  assert.deepEqual(loadQuestProgress(store), createEmptyProgress());

  // Corrupt JSON & invalid shapes degrade cleanly
  for (const bad of [
    "",
    "not json {{{",
    "null",
    "42",
    "[1, 2, 3]",
    JSON.stringify({ version: 99, activePartSlug: "103-ep1-part1", currentStepIndex: 2 }),
    JSON.stringify({ activePartSlug: "103-ep1-part1" }), // missing version
  ]) {
    assert.deepEqual(deserializeProgress(bad), createEmptyProgress(), `bad payload: ${bad}`);
  }

  // Partial corruption inside a valid v1 envelope is sanitized safely
  const messy = JSON.stringify({
    version: 1,
    activePartSlug: "103-ep1-part3",
    currentStepIndex: -7,
    completedStepsByPart: {
      "103-ep1-part1": [3, 1, 1, -2, 1.5, "bad", 0],
      __proto__: [0],
      constructor: [1],
      "103-ep1-part2": "not-an-array",
    },
    completedPartSlugs: ["103-ep1-part2", "103-ep1-part1", "103-ep1-part1", "", 123, "__proto__"],
  });
  const cleaned = deserializeProgress(messy);
  assert.equal(cleaned.activePartSlug, "103-ep1-part3");
  assert.equal(cleaned.currentStepIndex, 0);
  assert.deepEqual(cleaned.completedStepsByPart, { "103-ep1-part1": [0, 1, 3] });
  assert.deepEqual(cleaned.completedPartSlugs, ["103-ep1-part1", "103-ep1-part2"]);
  assert.equal(Object.hasOwn(cleaned.completedStepsByPart, "__proto__"), false);

  // Blocked or quota-exceeded storage never throws
  const blocked = {
    getItem: () => { throw new Error("SecurityError"); },
    setItem: () => { throw new Error("QuotaExceededError"); },
    removeItem: () => { throw new Error("SecurityError"); },
  };
  assert.deepEqual(loadQuestProgress(blocked), createEmptyProgress());
  assert.equal(saveQuestProgress(state, blocked), false);
  assert.equal(clearQuestProgress(blocked), false);
  assert.deepEqual(loadQuestProgress(null), createEmptyProgress());
  assert.equal(saveQuestProgress(state, null), false);

  // Storage without removeItem falls back to writing empty progress
  const minimalMap = new Map();
  const minimalStore = {
    getItem: (k) => minimalMap.get(k) ?? null,
    setItem: (k, v) => minimalMap.set(k, v),
  };
  saveQuestProgress(state, minimalStore);
  assert.equal(clearQuestProgress(minimalStore), true);
  assert.equal(minimalMap.get(QUEST_PROGRESS_STORAGE_KEY), serializeProgress(createEmptyProgress()));
});

// ---------------------------------------------------------------- cutaway folding (real Ch.1 + synthetic)

test("real Chapter 1 cutaway folding: 74 raw -> 45 folded steps without losing key places or turns", () => {
  // Part 1 (15 -> 15): preserves Main Gate arrival between 1-turn forest stills
  const p1 = chapter1Parts[0].folded.steps;
  assert.equal(p1.length, 15);
  assert.equal(p1[7].placeId, CAMPUS);
  assert.equal(p1[7].campusSpot, "gate");
  assert.equal(p1[7].startTurn, 63);
  assert.equal(p1[7].endTurn, 64);

  // Part 2 (12 -> 8): folds alternating forest 1t cutaways into the opening storeroom step (T0..43, 44t)
  const p2 = chapter1Parts[1].folded.steps;
  assert.equal(p2.length, 8);
  assert.equal(p2[0].background, "story_bg_image_006");
  assert.equal(p2[0].startTurn, 0);
  assert.equal(p2[0].endTurn, 43);
  assert.equal(p2[0].turnCount, 44);
  assert.equal(p2[0].bgNote, "蓮ノ空女学院（学校）物置 昼");
  assert.deepEqual(p2[0].cast, [1021, 1031]);

  // Part 3 (15 -> 9): folds skating-rink & hall flashback cutaways inside the dorm bath (T94..166, 73t)
  const p3 = chapter1Parts[2].folded.steps;
  assert.equal(p3.length, 9);
  assert.equal(p3[8].propSet, "ppadv111_bath");
  assert.equal(p3[8].placeId, "ppadv111_bath");
  assert.equal(p3[8].placeReach, "list");
  assert.equal(p3[8].startTurn, 94);
  assert.equal(p3[8].endTurn, 166);
  assert.equal(p3[8].turnCount, 73);
  assert.deepEqual(p3[8].cast, [1031, 1032]);
  assert.deepEqual(p3[8].costumeIds, ["3d_costume_2003103103", "3d_costume_2003103204"]);

  // Part 4 (12 -> 6): lessonroom stays T59..86 (28t); Kaho's room folds 4 montage flashes + T121 sky pan-up (T87..121, 35t)
  const p4 = chapter1Parts[3].folded.steps;
  assert.equal(p4.length, 6);
  assert.equal(p4[4].propSet, "ppadv131_lessonroom");
  assert.equal(p4[4].startTurn, 59);
  assert.equal(p4[4].endTurn, 86);
  assert.equal(p4[4].turnCount, 28);
  assert.equal(p4[5].propSet, "ppadv201_kahoroom");
  assert.equal(p4[5].placeId, "dorm_room_kaho");
  assert.equal(p4[5].startTurn, 87);
  assert.equal(p4[5].endTurn, 121);
  assert.equal(p4[5].turnCount, 35);
  assert.deepEqual(p4[5].cast, [1031]);
  assert.deepEqual(p4[5].costumeIds, ["3d_costume_2004103101"]);

  // Part 5 (20 -> 7): clubroom T25..98 (74t), night gate T99..109 (11t), rooftop T110..142 (33t), stage wing T143..177 (35t)
  const p5 = chapter1Parts[4].folded.steps;
  assert.equal(p5.length, 7);
  assert.equal(p5[3].propSet, "ppadv101_clubroom");
  assert.equal(p5[3].startTurn, 25);
  assert.equal(p5[3].endTurn, 98);
  assert.equal(p5[3].turnCount, 74);
  assert.equal(p5[4].placeId, CAMPUS);
  assert.equal(p5[4].campusSpot, "gate");
  assert.equal(p5[4].startTurn, 99);
  assert.equal(p5[4].endTurn, 109);
  assert.equal(p5[4].turnCount, 11);
  assert.equal(p5[5].background, "story_bg_image_058");
  assert.equal(p5[5].mode, "2d");
  assert.equal(p5[5].startTurn, 110);
  assert.equal(p5[5].endTurn, 142);
  assert.equal(p5[5].turnCount, 33);
  assert.deepEqual(p5[5].cast, [1021, 1022, 1031, 1032]);
  assert.equal(p5[6].background, "story_bg_image_013");
  assert.equal(p5[6].startTurn, 143);
  assert.equal(p5[6].endTurn, 177);
});

test("synthetic cutaway folding: sandwich <=3t folds, >=4t stays separate, tiny 2D wrapper keeps 3D stop, trailing 1t rule", () => {
  // 1. A (2t) -> B (2t) -> C (1t) -> A (2t) folds into A (7t) and merges cast/costumes
  const turns1 = [
    makeTurn(0, { bgId: "story_bg_image_016", bgComment: "部室", characterId: 1031, characters: { 花帆: makeChar(1031, "cos_k1", true) } }),
    makeTurn(1, { bgId: "story_bg_image_016", bgComment: "部室", characterId: 1031, characters: { 花帆: makeChar(1031, "cos_k1", true) } }),
    makeTurn(2, { bgId: "story_bg_image_052", bgComment: "森", characterId: 1032, characters: { さやか: makeChar(1032, "cos_s1", true) } }),
    makeTurn(3, { bgId: "story_bg_image_052", bgComment: "森", characterId: 1032 }),
    makeTurn(4, { bgId: "story_bg_image_049", bgComment: "駅", characterId: 1021 }),
    makeTurn(5, { bgId: "story_bg_image_016", bgComment: "部室", characterId: 1031, characters: { 花帆: makeChar(1031, "cos_k2", true) } }),
    makeTurn(6, { bgId: "story_bg_image_016", bgComment: "部室", characterId: 1031 }),
  ];
  const raw1 = parseScenarioToQuestSteps({ turns: turns1 }, { foldCutaways: false });
  assert.equal(raw1.length, 4);
  const folded1 = parseScenarioToQuestSteps({ turns: turns1 });
  assert.equal(folded1.length, 1);
  assert.equal(folded1[0].startTurn, 0);
  assert.equal(folded1[0].endTurn, 6);
  assert.equal(folded1[0].turnCount, 7);
  assert.equal(folded1[0].placeId, "clubroom_default");
  assert.equal(folded1[0].bgNote, "部室");
  assert.deepEqual(folded1[0].cast, [1021, 1031, 1032]);
  assert.deepEqual(folded1[0].costumeIds, ["cos_k1", "cos_k2", "cos_s1"]);
  assert.deepEqual(folded1[0].costumesByCharacter, { 1031: ["cos_k1", "cos_k2"], 1032: ["cos_s1"] });

  // 2. Intermediate step with 4 turns (> maxCutawayTurns 3) does NOT fold
  const turns2 = [
    makeTurn(0, { bgId: "story_bg_image_016", bgComment: "部室" }),
    makeTurn(1, { bgId: "story_bg_image_050", bgComment: "バス" }),
    makeTurn(2, { bgId: "story_bg_image_050", bgComment: "バス" }),
    makeTurn(3, { bgId: "story_bg_image_050", bgComment: "バス" }),
    makeTurn(4, { bgId: "story_bg_image_050", bgComment: "バス" }),
    makeTurn(5, { bgId: "story_bg_image_016", bgComment: "部室" }),
  ];
  assert.equal(parseScenarioToQuestSteps({ turns: turns2 }).length, 3);

  // 3. Tiny 2D wrapper around a 3D walkable stop keeps the 3D stop
  const turns3 = [
    makeTurn(0, { bgId: "story_bg_image_052", bgComment: "森" }),
    makeTurn(1, { bgId: "story_bg_image_002", bgComment: "正門前" }),
    makeTurn(2, { bgId: "story_bg_image_002", bgComment: "正門前" }),
    makeTurn(3, { bgId: "story_bg_image_052", bgComment: "森" }),
  ];
  assert.equal(parseScenarioToQuestSteps({ turns: turns3 }).length, 3);

  // 4. Trailing 1-turn non-3D cutaway folds after a >=4t scene, unless foldTrailingCutaway is false or trailing has a 3D set
  const turns4 = [
    makeTurn(0, { props: { r: makeProp("ppadv201_kahoroom", true) } }),
    makeTurn(1, { props: { r: makeProp("ppadv201_kahoroom", true) } }),
    makeTurn(2, { props: { r: makeProp("ppadv201_kahoroom", true) } }),
    makeTurn(3, { props: { r: makeProp("ppadv201_kahoroom", true) } }),
    makeTurn(4, { bgId: "story_bg_image_010", bgComment: "夜空" }),
  ];
  const raw4 = parseScenarioToQuestSteps({ turns: turns4 }, { foldCutaways: false });
  assert.equal(raw4.length, 2);
  assert.equal(foldShortCutaways(raw4).length, 1);
  assert.equal(foldShortCutaways(raw4, { foldTrailingCutaway: false }).length, 2);

  const turns5 = [
    ...turns4.slice(0, 4),
    makeTurn(4, { props: { b: makeProp("ppadv111_bath", true) } }),
  ];
  assert.equal(parseScenarioToQuestSteps({ turns: turns5 }).length, 2, "trailing 3D set stays separate");
});

// ---------------------------------------------------------------- questUi.ts pure helpers

test("questUi: player-facing labels use places.ts (English primary / Japanese sub) and never leak internal bgNote", () => {
  const part1 = chapter1Parts[0].folded;
  const part2 = chapter1Parts[1].folded;
  const part3 = chapter1Parts[2].folded;

  // 2D step whose raw QuestStep carries an internal bgNote ("市内バス車内（朝）") -> NEVER exposed in UI!
  const busStep = part1.steps[3];
  assert.equal(busStep.bgNote, "市内バス車内（朝）", "raw metadata remains on QuestStep");
  assert.equal(stepPlaceLabel(busStep), "");
  assert.equal(stepPlaceSubLabel(busStep), null);
  assert.equal(stepDisplayName(busStep, "PART 1"), "PART 1");
  assert.equal(stepObjectiveText(busStep), "Play scene");
  assert.deepEqual(stepActionState(busStep), {
    kind: "play2d",
    buttonLabel: "Play scene",
    canPlayNow: true,
    reach: null,
  });

  // Unmapped 2D step without bgNote (Part 1 step 5, story_bg_image_048) -> empty label, "Play scene"
  const unlabelled2d = part1.steps[5];
  assert.equal(stepPlaceLabel(unlabelled2d), "");
  assert.equal(stepDisplayName(unlabelled2d, "PART 1"), "PART 1");
  assert.equal(stepObjectiveText(unlabelled2d), "Play scene");

  // Mapped 3D door step with raw bgNote ("教室朝") -> uses places.ts English primary + Japanese sub, NOT bgNote!
  const classStep = part1.steps[11];
  assert.equal(classStep.bgNote, "教室朝", "raw metadata remains on QuestStep");
  assert.equal(stepPlaceLabel(classStep), "Classroom");
  assert.equal(stepPlaceSubLabel(classStep), "教室");
  assert.equal(stepObjectiveText(classStep), "Go to Classroom");
  assert.deepEqual(stepActionState(classStep), {
    kind: "walk3d",
    buttonLabel: "Read in Story Reader",
    canPlayNow: false,
    reach: "door",
  });

  // Mapped 3D door step with raw bgNote ("背景　寮エントランス") -> uses places.ts ("Dormitory entrance" / "寮玄関")
  const dormStep = part1.steps[10];
  assert.equal(stepPlaceLabel(dormStep), "Dormitory entrance");
  assert.equal(stepPlaceSubLabel(dormStep), "寮玄関");
  assert.equal(stepObjectiveText(dormStep), "Go to Dormitory entrance");

  // Mapped 3D Places-list step without bgNote (ppadv111_bath -> places.ts en "Bath", no ja, reach "list")
  const bathStep = part3.steps[8];
  assert.equal(stepPlaceLabel(bathStep), "Bath");
  assert.equal(stepPlaceSubLabel(bathStep), null);
  assert.equal(stepObjectiveText(bathStep), "Go to Bath (Places)");
  assert.deepEqual(stepActionState(bathStep), {
    kind: "walk3d",
    buttonLabel: "Read in Story Reader",
    canPlayNow: false,
    reach: "list",
  });

  // Mapped 3D door step without bgNote (Part 2 Kaho's room -> places.ts English primary / Japanese sub)
  const kahoRoom = part2.steps[7];
  assert.equal(stepPlaceLabel(kahoRoom), "Kaho's room");
  assert.equal(stepPlaceSubLabel(kahoRoom), "花帆の部屋");
  assert.equal(stepObjectiveText(kahoRoom), "Go to Kaho's room");

  // readerStepLink matches npcs.ts ?story=<slug>&line=<1-based>
  assert.equal(readerStepLink("103-ep1-part1", 0, { baseUrl: "/" }), "/?story=103-ep1-part1&line=1");
  assert.equal(readerStepLink("103-ep1-part1", 3, { baseUrl: "/hasu/" }), "/hasu/?story=103-ep1-part1&line=4");
  assert.equal(
    readerStepLink("103-ep1-part2", 0, { startLine: 45, baseUrl: "/" }),
    "/?story=103-ep1-part2&line=45",
  );
});

test("questUi: turn English text, background URL, voice URL, and CampusList builders", () => {
  const part1Scen = chapter1Parts[0].scen;
  const part1 = chapter1Parts[0].folded;
  const turn3 = part1Scen.turns[3];

  assert.equal(turnEnglishText(turn3), "There's nothing standing in the way of my dreams!");
  assert.equal(turnBackgroundAssetPath(turn3), "/assets/story/backgrounds/story_bg_image_050.webp");
  assert.equal(turnVoiceAssetPath(turn3), "/assets/story/voice/vo_adv_10300101_0002_m1031_01@kaho.webm");

  // Blank background & non-English-only translation degrade cleanly to null
  const blankTurn = makeTurn(0, { bgId: "story_bg_image_000" });
  blankTurn.translations = { ko_hasuko: { speaker: "카호", text: "안녕" } };
  assert.equal(turnEnglishText(blankTurn), null);
  assert.equal(turnBackgroundAssetPath(blankTurn), null);
  assert.equal(turnVoiceAssetPath(blankTurn), null);

  // questPartListItems & questStepListItems produce valid CampusList ListItems
  const series = readChapterMetadataFromIndex(storyIndex);
  let prog = startPart(createEmptyProgress(), "103-ep1-part1", part1.steps.length, 3);
  prog = completeStep(prog, "103-ep1-part1", 0, part1.steps.length);
  prog = completePart(prog, "103-ep1-part2", chapter1Parts[1].folded.steps.length);

  let pickedPart = null;
  let viewedSteps = false;
  let abandoned = false;
  const partItems = questPartListItems(CHAPTER_1_QUESTS, prog, {
    chapterIndex: series,
    loadedParts: { "103-ep1-part1": part1 },
    onSelectPart: (slug) => { pickedPart = slug; },
    onViewActiveSteps: () => { viewedSteps = true; },
    onAbandon: () => { abandoned = true; },
  });
  assert.equal(partItems.length, 7); // 5 parts + View steps + Stop tracking
  assert.equal(partItems[0].key, "103-ep1-part1");
  assert.equal(partItems[0].on, true);
  assert.equal(partItems[0].chip, "Active");
  assert.match(partItems[0].sub, /Step 4 \/ 15/);
  assert.equal(partItems[1].chip, "Done");
  partItems[2].pick();
  assert.equal(pickedPart, "103-ep1-part3");
  partItems[5].pick();
  assert.equal(viewedSteps, true);
  partItems[6].pick();
  assert.equal(abandoned, true);

  let jumped = -1;
  let wentBack = false;
  const stepItems = questStepListItems(part1, prog, {
    onSelectStep: (idx) => { jumped = idx; },
    onBackToParts: () => { wentBack = true; },
  });
  assert.equal(stepItems.length, part1.steps.length + 1); // 15 steps + All parts
  assert.equal(stepItems[0].chip, "Done");
  assert.equal(stepItems[3].on, true);
  assert.equal(stepItems[3].chip, "Current");
  // 2D bus step never leaks internal bgNote ("市内バス車内（朝）"); uses neutral "Step 4"
  assert.equal(stepItems[3].label, "Step 4");
  assert.match(stepItems[3].sub, /2D scene/);
  assert.equal(stepItems[5].label, "Step 6");
  // 3D classroom step shows English primary + Japanese sub from places.ts
  assert.equal(stepItems[11].label, "12. Classroom");
  assert.match(stepItems[11].sub, /教室/);
  stepItems[7].pick();
  assert.equal(jumped, 7);
  stepItems[stepItems.length - 1].pick();
  assert.equal(wentBack, true);
});

test("questUi: Chapter 1 autoswitch targets Kaho (1031), April (spring), and daytime (Lunch -> Day mood)", () => {
  const target = questEnvironmentTarget(CHAPTER_1_QUESTS);
  assert.deepEqual(target, { playerCid: 1031, season: "spring", daySlot: "Lunch" });
  assert.equal(dressingOf(target.season), "Spring");
  assert.equal(moodOf(target.daySlot), "Day");

  // Applies cleanly to real CampusCalendar + CampusSchedule and calls walkAs when playing someone else
  // (from another month than the quest's: the walk itself starts in April since #832)
  const other = SEASONS.find((s) => s.season !== target.season).season;
  const calendar = new CampusCalendar();
  const schedule = new CampusSchedule();
  calendar.setSeason(other);
  schedule.setPinned("Night");
  assert.equal(calendar.season, other);
  assert.equal(schedule.slot, "Night");

  const switchedTo = [];
  const res1 = applyQuestEnvironment(target, {
    busy: false,
    playingCid: 1032, // Sayaka
    setSeason: (s) => calendar.setSeason(s),
    setPinnedSlot: (slot) => schedule.setPinned(slot),
    walkAs: (cid) => switchedTo.push(cid),
  });
  assert.deepEqual(res1, { switchedSeason: true, switchedClock: true, switchedPlayer: true });
  assert.equal(calendar.season, "spring");
  assert.equal(schedule.slot, "Lunch");
  assert.deepEqual(switchedTo, [1031]);

  // Already walking as Kaho (1031) -> skips redundant walkAs
  const res2 = applyQuestEnvironment(target, {
    busy: false,
    playingCid: 1031,
    setSeason: (s) => calendar.setSeason(s),
    setPinnedSlot: (slot) => schedule.setPinned(slot),
    walkAs: (cid) => switchedTo.push(cid),
  });
  assert.deepEqual(res2, { switchedSeason: true, switchedClock: true, switchedPlayer: false });
  assert.deepEqual(switchedTo, [1031]);

  // While walk.busy -> skips season & walkAs cleanly without throwing
  const calendarBusy = new CampusCalendar();
  calendarBusy.setSeason(other);
  const res3 = applyQuestEnvironment(target, {
    busy: true,
    playingCid: 1032,
    setSeason: (s) => calendarBusy.setSeason(s),
    setPinnedSlot: (slot) => schedule.setPinned(slot),
    walkAs: (cid) => switchedTo.push(cid),
  });
  assert.deepEqual(res3, { switchedSeason: false, switchedClock: true, switchedPlayer: false });
  assert.equal(calendarBusy.season, other);
  assert.deepEqual(switchedTo, [1031]);
});

