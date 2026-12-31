// Which story motions the campus walk leaves out (standingWords.ts), on descriptions from 3d/metadata/motions.json:
//   node --experimental-strip-types --test src/campus/standing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { describesNotStanding } from "./standingWords.ts";

test("seated, walking, running and lying are left out", () => {
  for (const d of [
    "着座通常待機", "諦めてバスの座席に座る", "立ち⇒座る待機", "体育座りして自分の手のひらを見つめる",
    "上に伸びたあとに女の子座りでへたりこみ", "バスの座席に座って左に詰める", "前に歩き入る_原点に到着",
    "一歩後ろに歩いて原点に戻る", "前に走り出る_キャラ座標から出発", "駆け寄る（正面）", "寝転がり待機（身体は縦）",
    "仰向け", "うつぶせ",
    // (#208: falling or lying down, a lap)
    "ベッドに倒れ込む", "ベッドに倒れ込んだまま顔を上げる", "床に倒れる", "ゴールして倒れこむ", "横に倒れたところからゴロゴロする",
    "膝枕を受け入れる体勢", "タブレットを膝上に下ろす／22521の続き",
  ]) assert.ok(describesNotStanding(d), d);
});

test("standing ones play: someone else seated, a step or two, the stage's 座標", () => {
  for (const d of [
    "座っている人の頭を撫でる", "座ってる人に耳打ちする", "座っている瑠璃乃に抱き着く姫芽", "一歩進んで抱きしめる泉",
    "一歩踏み出す", "一歩後ろ待機", "二歩前に出て抱きしめる", "ぶつかった位置から座標に戻る", "通常立ち",
    "膝に手を当ててかがむ", "机に倒れた人を心配する差分",
  ]) assert.ok(!describesNotStanding(d), d);
});
