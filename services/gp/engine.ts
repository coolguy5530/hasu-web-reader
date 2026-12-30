// What the Grand Prix service runs of the page's own code (docs/grand-prix.md): the deck and song rules, the set a live is built from, the
// replay, the Pt. and the schedule and rankings. deploy.sh bundles it into engine.mjs; tests import it as it is (node --experimental-strip-types).
export { buildSet, canPlay, deckProblem, hasDrCard, notOutYet } from "../../src/stage/library.ts";
export { problem, replay } from "../../src/stage/replay.ts";
export { rulesAt } from "../../src/stage/engine/rules.ts";
export { bonusRows, grandPrixPoints } from "../../src/stage/gp/points.ts";
export { currentSeason, gameDay, seasonByKey, seasonNow, seasonsOf, statusOf, testSeason } from "../../src/stage/gp/season.ts";
export { dayScores, scoreRanking, stageRanking } from "../../src/stage/gp/ranking.ts";
