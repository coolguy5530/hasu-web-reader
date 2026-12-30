/**
 * The mood's line over the song (MoodGraphView 0x433BA8C.., MoodGraphModel): the sections' lines and icons, the fever's part and where
 * the song is. The live's own screen has one, and its menu another, bigger one.
 */
import type * as THREE from "three";
import type { Live } from "../../engine/live";
import type { Batch } from "./batch";
import type { CardPictures } from "./cards";
import { simple } from "./pictures";
import type { Screen } from "./screen";

/** GameDefine's line colours */
const MOOD_LINE = [0.949, 0.949, 0.949, 1];
const SECTION_LINE = [0.8706, 0.2392, 0.9137, 1];
const SLIDER_LINE = [0.5098, 0.7843, 0.9529, 1];
const LINE = 5;
const CHART_MOOD = 10;

/** Draws `screen`'s graph, whose area is `w` × `h`; what it gives back shows a live's. */
export function moodGraph(screen: Screen, pictures: CardPictures, w: number, h: number): (live: Live) => void {
  const g = screen.script("MoodGraphView");
  const area = g.to("_graphArea");
  const [start, end, fever] = [g.to("_startObject"), g.to("_endObject"), g.to("_feverObject")];
  let points: [number, number][] = [];
  let live: Live | null = null;
  const level = (v: number) => (v + 100) / 200;

  const line = (batch: Batch, white: THREE.Texture, pts: [number, number][], color: number[]) => {
    const c = [color[0], color[1], color[2], color[3] * area.opacity];
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = [(pts[i - 1][0] - 0.5) * area.width, (pts[i - 1][1] - 0.5) * area.height];
      const [x1, y1] = [(pts[i][0] - 0.5) * area.width, (pts[i][1] - 0.5) * area.height];
      const d = Math.hypot(x1 - x0, y1 - y0) || 1;
      const [ux, uy] = [((x1 - x0) / d) * (LINE / 2), ((y1 - y0) / d) * (LINE / 2)];
      batch.shape([[x0 - ux + uy, y0 - uy - ux, 0, 0], [x1 + ux + uy, y1 + uy - ux, 1, 0], [x1 + ux - uy, y1 + uy + ux, 1, 1], [x0 - ux - uy, y0 - uy + ux, 0, 1]], area.m, c, white);
    }
  };
  screen.paint.set(g.to("_moodLineGraph"), (batch) => {
    if (!live) return;
    const { endTime, sectionTimes } = live;
    for (const [i, t] of [0, ...sectionTimes].entries()) {
      const x = t / endTime;
      line(batch, screen.white, [[x, 0], [x, 1]], SECTION_LINE);
      const icon = pictures.section(live.sectionIcon(i));
      if (icon) batch.shape(simple(icon, [(x - 0.5) * area.width - 27.5, -area.height / 2 - 27.5 - 27.5, 55, 55]), area.m, [1, 1, 1, area.opacity], icon.map);
    }
    line(batch, screen.white, points, MOOD_LINE);
  });
  screen.paint.set(fever, (batch) => {
    if (!live) return;
    const x = Math.min(1, live.songTime / live.endTime);
    line(batch, screen.white, [[x, 0], [x, 1]], SLIDER_LINE);
  });

  return (l) => {
    live = l;
    const { chart, music } = l.set;
    // MoodGraphModel.GetGraphPoints: level until the next change, from the start to the end
    const keys = chart.filter((k) => k[1] === CHART_MOOD).map((k): [number, number] => [k[0] / 1000 / l.endTime, level(k[2])]);
    points = [];
    for (const [x, y] of keys) {
      if (points.length) points.push([x, points[points.length - 1][1]]);
      else if (x > 0) points.push([0, y]);
      points.push([x, y]);
    }
    points.push([1, points[points.length - 1][1]]);
    start.y = (points[0][1] - 0.5) * h + h / 2;
    end.y = (points[points.length - 1][1] - 0.5) * h + h / 2;
    const times = [0, ...l.sectionTimes, l.endTime];
    const [a, b] = [times[music.fever - 1] / l.endTime, times[music.fever] / l.endTime];
    fever.x = a * w;
    fever.w = (b - a) * w;
  };
}
