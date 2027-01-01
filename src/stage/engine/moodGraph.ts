/**
 * The mood graph's shape (MoodGraphModel.GetGraphPoints): the chart's mood keys as a line over the song, each level held until the
 * next change, from the start to the end, −100..100 bottom to top; where the sections change; the fever section's span. All as
 * parts of the song, 0..1. The live's graph (view/ui/graph.ts) and the LIVE準備 window's (page/SetupWindow.tsx) both draw it.
 */
import { ChartKey } from "./actions";
import type { StageSet } from "./data";

export interface MoodGraphShape {
  points: [number, number][];
  sections: number[];
  fever: [number, number];
}

/** `end`: the song's end in the chart's ms; `fever`: its fever section, from 1 */
export function moodGraphShape(chart: StageSet["chart"], end: number, fever: number): MoodGraphShape {
  const level = (v: number) => (v + 100) / 200;
  const points: [number, number][] = [];
  for (const k of chart) {
    if (k[1] !== ChartKey.Mood) continue;
    const [x, y] = [k[0] / end, level(k[2])];
    if (points.length) points.push([x, points[points.length - 1][1]]);
    else if (x > 0) points.push([0, y]);
    points.push([x, y]);
  }
  if (!points.length) points.push([0, 0.5]);
  points.push([1, points[points.length - 1][1]]);
  const sections = chart.filter((k) => k[1] === ChartKey.SectionChange).map((k) => k[0] / end);
  const times = [0, ...sections, 1];
  return { points, sections, fever: [times[fever - 1] ?? 0, times[fever] ?? 0] };
}
