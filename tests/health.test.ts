import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { TRAVELLING } from "../src/residents.js";
import { runHealth } from "../src/rules/health.js";
import { createWorld, loadWorldData } from "../src/world.js";

const data = loadWorldData(fileURLToPath(new URL("../data/world.json", import.meta.url)));

test("갈증이 7200 미만이면 건강이 깎이지 않는다", () => {
  const w = createWorld(data, 1);
  w.residents.thirst[0] = 7199;
  w.residents.hunger[0] = 23999;
  assert.deepEqual(runHealth(w), []);
  assert.equal(w.residents.health[0], 100);
});

test("갈증이 7200 이상이면 틱마다 건강이 2씩 깎인다", () => {
  const w = createWorld(data, 1);
  w.residents.thirst[0] = 7200;
  runHealth(w);
  assert.equal(w.residents.health[0], 98);
  w.tick++;
  runHealth(w);
  assert.equal(w.residents.health[0], 96);
});

test("건강이 0이 되면 죽고 death 사건이 남는다", () => {
  const w = createWorld(data, 1);
  w.tick = 17;
  w.residents.thirst[0] = 9000;
  w.residents.health[0] = 2;
  const events = runHealth(w);
  assert.equal(w.residents.alive[0], 0);
  assert.equal(w.residents.health[0], 0);
  assert.deepEqual(events, [{
    tick: 18, type: "death", station: "seoul-station", resident: 0,
    data: { cause: "thirst", ageDays: w.residents.ageDays[0] },
  }]);
});

test("허기만으로 죽으면 원인은 hunger 다", () => {
  const w = createWorld(data, 1);
  w.residents.hunger[0] = 24000;
  w.residents.health[0] = 1;
  const events = runHealth(w);
  assert.equal(w.residents.alive[0], 0);
  assert.deepEqual(events.map((e) => [e.type, e.resident, e.data.cause]), [["death", 0, "hunger"]]);
});

test("이동 중에도 갈증과 허기가 함께 건강을 깎고 사망 원인은 갈증이 된다", () => {
  const w = createWorld(data, 1);
  const r = w.residents;
  r.station[0] = TRAVELLING;
  r.thirst[0] = 7200;
  r.hunger[0] = 24000;
  r.health[0] = 4;
  assert.deepEqual(runHealth(w), []);
  assert.equal(r.health[0], 1);

  w.tick++;
  assert.deepEqual(runHealth(w), [{
    tick: 2, type: "death", station: null, resident: 0,
    data: { cause: "thirst", ageDays: r.ageDays[0] },
  }]);
  assert.equal(r.health[0], 0);
  assert.equal(r.alive[0], 0);
});

test("죽은 사람은 다시 처리하지 않는다", () => {
  const w = createWorld(data, 1);
  w.residents.thirst[0] = 7200;
  w.residents.health[0] = 2;
  assert.equal(runHealth(w).length, 1);
  w.tick++;
  assert.deepEqual(runHealth(w), []);
  assert.equal(w.residents.health[0], 0);
});

test("굶지도 목마르지도 않으면 하루에 한 번 건강이 1 회복된다", () => {
  const w = createWorld(data, 1);
  w.residents.health[0] = 50;
  w.tick = 24;
  runHealth(w);
  assert.equal(w.residents.health[0], 51);
  assert.equal(w.residents.health[1], 100);
  w.tick = 25;
  runHealth(w);
  assert.equal(w.residents.health[0], 51);
});
