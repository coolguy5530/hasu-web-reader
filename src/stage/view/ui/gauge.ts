/**
 * The gauge on a card's frame (CardGaugeObjects 0x4A67334.., CardGaugeSprites 0x4A66C6C, client 5.1.0): a bar of up to six parts, one for
 * each time its 特性 can still run, and a quarter disc for how close the next time is.
 */
import type { CardModel } from "../../engine/cards";
import { cardGauge, type CardGauge } from "../../engine/cardGauge";
import type { Picture } from "./pictures";
import type { UiNode } from "./screen";

/** the card the places are given in, and the bar's own box in it */
const CARD = [192, 264];
const [WIDE, TALL, FOOT] = [7, 126, 50];
/** a card in the world (SpriteCardView.ConvertX, ConvertY) */
const WORLD = [1.68, 2.28];

export interface GaugeNodes { root: UiNode; back: UiNode[]; bar: UiNode[]; line: UiNode[]; disc: UiNode; world: boolean; width: number; height: number; key: string }

/** The gauge's parts under a CardView, or a SpriteCardView's CardRoot (its own names, and in the world) */
export function gaugeNodes(view: UiNode): GaugeNodes {
  const root = view.find("CountGauge");
  const under = (n: string) => [...root.find(n).children];
  const world = !root.def.r;
  const box = view.def.r && view.def.r[0] !== view.def.r[2] ? view.parent! : view; // one that fills its button
  return {
    root, back: under("Back"), bar: under("Gauge"), line: under("Separator"), world, key: "",
    disc: view.find(world ? "AchievementGauge" : "ImageAchievementGauge"), width: box.w, height: box.h,
  };
}

const wide = (rarity: number) => [4, 5, 7, 8, 9, 94, 95, 99].includes(rarity);
/** GameDefine.eCardRarity to its lines' picture */
const LINES: Record<number, string> = { 3: "03", 4: "04", 5: "05", 7: "05", 9: "05", 8: "08", 93: "03", 94: "04", 95: "05", 99: "05" };

export function showGauge(g: GaugeNodes, card: CardModel, picture: (name: string) => Picture, now: CardGauge | null = cardGauge(card)): void {
  const key = now ? `${card.def.rarity} ${now.limit} ${now.runs} ${now.next}` : "";
  if (key === g.key) return;
  g.key = key;
  g.root.active = !!now && now.limit > 0;
  g.disc.active = !!now && now.next !== null;
  if (!now) return;
  const paint = (n: UiNode, name: string) => {
    const s = (n.img ?? n.spr)!;
    s.sprite = picture(name);
    s.on = true;
  };
  if (now.next !== null) {
    const fill = Math.min(1, Math.max(0, now.next));
    paint(g.disc, `card_achievement_gauge_${now.next < 0.2 ? "red" : now.next < 1 ? "yellow" : "green"}`);
    const s = (g.disc.img ?? g.disc.spr)!;
    s.fill = fill;
    s.quarter = true;
  }
  if (now.limit < 1) return;
  const { rarity } = card.def;
  const left = wide(rarity) ? 8 : 10;
  const both = now.next !== null; // room for the disc under it
  const n = Math.min(6, now.limit);
  const count = now.limit - now.runs;
  const place = (node: UiNode, x0: number, y0: number, x1: number, y1: number) => {
    if (g.world) {
      node.x = ((left + (x0 + x1) / 2) / CARD[0]) * WORLD[0] - WORLD[0] / 2;
      node.y = ((FOOT + (y0 + y1) / 2) / CARD[1]) * WORLD[1] - WORLD[1] / 2;
      if (node.def.sr!.dm) [node.w, node.h] = [((x1 - x0) / CARD[0]) * WORLD[0], ((y1 - y0) / CARD[1]) * WORLD[1]];
      return;
    }
    const [ax0, ay0, ax1, ay1] = node.def.r!;
    const [w, h] = [(WIDE / CARD[0]) * g.width, (TALL / CARD[1]) * g.height];
    node.w = ((x1 - x0) / WIDE - (ax1 - ax0)) * w;
    node.h = ((y1 - y0) / TALL - (ay1 - ay0)) * h;
    node.x = ((x0 + x1) / 2 / WIDE - (ax0 + ax1) / 2) * w;
    node.y = ((y0 + y1) / 2 / TALL - (ay0 + ay1) / 2) * h;
  };
  if (!g.world) g.root.x = ((left - 10) / CARD[0]) * g.width;
  const color = count > 6 ? "blue" : count === 2 ? "yellow" : count === 1 ? "red" : "green";
  const base = `card_count_gauge_back_${rarity === 3 || rarity === 93 ? "03" : "04"}`;
  // one part alone, the foot of several, one between, and the top one: each has ends of its own
  const shape = (i: number) => (n === 1 ? (both ? 1 : 4) : i === 0 ? (both ? 2 : 3) : i < n - 1 ? 2 : 1);
  const tall = (TALL - 4 * (n - 1)) / n;
  g.back.forEach((node, i) => {
    node.active = i < n;
    g.bar[i].active = i < n && i < count;
    if (g.line[i]) g.line[i].active = i < n - 1;
    if (i >= n) return;
    paint(node, `${base}_0${shape(i)}`);
    paint(g.bar[i], `card_count_gauge_${n === 1 ? "red" : color}_0${shape(i)}`);
    const y = i * (tall + 4);
    if (n === 1) {
      place(node, 0, both ? 3 : 0, WIDE, TALL);
      place(g.bar[i], 1, both ? 3 : 0, 6, TALL);
    } else if (i === 0 && both) {
      place(node, 0, 2, WIDE, tall + 1);
      place(g.bar[i], 1, 3, 6, tall);
    } else {
      place(node, 0, y - 1, WIDE, y + tall + 1);
      place(g.bar[i], 1, y, 6, y + tall);
    }
    if (i < n - 1) {
      paint(g.line[i], `card_count_gauge_separator_${LINES[rarity] ?? "token"}`);
      place(g.line[i], 0, y + tall, WIDE, y + tall + 4);
    }
  });
}
