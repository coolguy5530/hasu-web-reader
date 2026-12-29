// Grand Prix runs kept while the service doesn't answer, and sent later (#672):
//   node --experimental-strip-types --test src/stage/gp/queue.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { QUEUE_MAX, createQueue } from "./queue.ts";

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

test("kept per player, sent in order; a refusal is dropped, no answer stops and keeps the rest", async () => {
  let now = 1000;
  const q = createQueue(memory(), () => now++);
  q.add({ kind: "rehearsal", user: "a", body: { n: 1 } });
  q.add({ kind: "finish", user: "a", body: { n: 2 } });
  q.add({ kind: "rehearsal", user: "b", body: { n: 3 } });
  q.add({ kind: "rehearsal", user: "a", body: { n: 4 } });
  assert.equal(q.waiting("a"), 3);
  const seen = [];
  const answers = { 1: "sent", 2: "refused", 4: "offline" };
  const r = await q.flush("a", async (x) => (seen.push(x.body.n), answers[x.body.n]));
  assert.deepEqual(seen, [1, 2, 4]);
  assert.deepEqual(r, { sent: 1, refused: 1, left: 1 });
  // the next try sends what's left; b's stay b's
  assert.deepEqual(await q.flush("a", async () => "sent"), { sent: 1, refused: 0, left: 0 });
  assert.equal(q.waiting("b"), 1);
});

test("a send that throws counts as no answer; two flushes at once send once", async () => {
  const q = createQueue(memory());
  q.add({ kind: "rehearsal", user: "a", body: {} });
  assert.deepEqual(await q.flush("a", async () => { throw new TypeError("Failed to fetch"); }), { sent: 0, refused: 0, left: 1 });
  let sends = 0;
  const send = async () => (sends++, await new Promise((r) => setTimeout(r, 10)), "sent");
  const [x, y] = await Promise.all([q.flush("a", send), q.flush("a", send)]);
  assert.equal(sends, 1);
  assert.equal(x, y);
});

test("at most QUEUE_MAX kept, the oldest dropped; none older than a week", () => {
  let now = 0;
  const q = createQueue(memory(), () => now);
  for (let i = 0; i < QUEUE_MAX + 5; i++) (now = i), q.add({ kind: "rehearsal", user: "a", body: { i } });
  assert.equal(q.waiting("a"), QUEUE_MAX);
  now = 8 * 86_400_000;
  assert.equal(q.waiting("a"), 0);
});
