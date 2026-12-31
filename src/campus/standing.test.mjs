// Which story motions the campus walk leaves out (standingWords.ts), on descriptions from 3d/metadata/motions.json:
//   node --experimental-strip-types --test src/campus/standing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { describesNotStanding, notStandingIds } from "./standingWords.ts";

test("seated, walking, running and lying are left out", () => {
  for (const d of [
    "着座通常待機", "諦めてバスの座席に座る", "立ち⇒座る待機", "体育座りして自分の手のひらを見つめる",
    "上に伸びたあとに女の子座りでへたりこみ", "バスの座席に座って左に詰める", "前に歩き入る_原点に到着",
    "一歩後ろに歩いて原点に戻る", "前に走り出る_キャラ座標から出発", "駆け寄る（正面）", "寝転がり待機（身体は縦）",
    "仰向け", "うつぶせ",
    // (#208: falling or lying down, a lap)
    "ベッドに倒れ込む", "ベッドに倒れ込んだまま顔を上げる", "床に倒れる", "ゴールして倒れこむ", "横に倒れたところからゴロゴロする",
    "膝枕を受け入れる体勢", "タブレットを膝上に下ろす／22521の続き",
    // (falls, spread-eagle, a head on the next one's shoulder, kneeling: the user, 2026-12-30)
    "バランスを崩して転倒", "ジャンプから転倒", "回転ジャンプを試みて転ぶ1", "特殊転ぶ", "小鈴アイドルステップから転ぶ",
    "横から大の字になる", "大の字から上半身を起こす", "上半身を起こした姿勢のまま手を顎下に持ってくる", "隣の人の肩に頭を乗せる",
    "覗き込む膝立ち慈", "膝をついて床を叩く",
  ]) assert.ok(describesNotStanding(d), d);
});

test("standing ones play: someone else seated, a step or two, the stage's 座標", () => {
  for (const d of [
    "座っている人の頭を撫でる", "座ってる人に耳打ちする", "座っている瑠璃乃に抱き着く姫芽", "一歩進んで抱きしめる泉",
    "一歩踏み出す", "一歩後ろ待機", "二歩前に出て抱きしめる", "ぶつかった位置から座標に戻る", "通常立ち",
    "膝に手を当ててかがむ", "机に倒れた人を心配する差分", "バランスを崩して転びそうになる", "回転拍手激しめ", "地上2回転ジャンプ",
    "さやかアイドルステップから支える",
  ]) assert.ok(!describesNotStanding(d), d);
});

test("Kosuzu's idol-step fall plays anyway (Sayaka catches her), by its ids only", () => {
  const fall = "小鈴アイドルステップから転ぶ";
  const ids = notStandingIds([
    { id: "mot_00_90180", description: fall }, { id: "mot_00_90181", description: fall },
    { id: "mot_00_90182", description: "さやかアイドルステップから支える" },
    { id: "mot_00_99999", description: fall }, { id: "mot_00_04321", description: "バランスを崩して転倒" }, { id: "mot_00_00010" },
  ]);
  assert.deepEqual([...ids].sort(), ["mot_00_04321", "mot_00_99999"]);
});
