import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tick } from "../src/engine.js";
import { TRAVELLING } from "../src/residents.js";
import { SCENARIOS } from "../src/scenario.js";
import { createWorld, loadWorldData, stationIndex, type World } from "../src/world.js";

const data = loadWorldData(fileURLToPath(new URL("../data/world.json", import.meta.url)));

function runMonth(w: World) {
  const events = [];
  for (let i = 0; i < 720; i++) events.push(...tick(w));
  return events;
}

test("틱을 돌리면 tick 이 1 늘고 역마다 stock 사건이 하나씩 나온다", () => {
  const w = createWorld(data, 1, SCENARIOS.none);
  const events = tick(w);
  assert.equal(w.tick, 1);
  const stocks = events.filter((e) => e.type === "stock");
  assert.equal(stocks.length, 5);
  assert.deepEqual(stocks.map((e) => e.station), data.stations.map((s) => s.id));
  assert.ok(events.every((e) => e.tick === 1));
});

test("같은 시드로 720틱을 돌리면 사건 목록이 완전히 같다", () => {
  const run = () => JSON.stringify(runMonth(createWorld(data, 7)));
  assert.equal(run(), run());
});

test("위기가 없으면 30일 동안 갈증·허기 사망이 없다", () => {
  const events = runMonth(createWorld(data, 1));
  assert.equal(events.filter((e) => e.type === "death" &&
    (e.data.cause === "thirst" || e.data.cause === "hunger")).length, 0);
});

test("물 위기 시나리오는 73번째 틱에 시청 물 가동률을 30으로 낮춘다", () => {
  const w = createWorld(data, 1, SCENARIOS["water-crisis"]);
  const city = w.stations[stationIndex(w, "city-hall")];
  for (let i = 0; i < 72; i++) tick(w);
  assert.equal(city.waterFactorPct, 100);
  const events = tick(w);
  assert.equal(city.waterFactorPct, 30);
  assert.deepEqual(events.filter((e) => e.type === "facility"), [{
    tick: 73, type: "facility", station: "city-hall", resident: null,
    data: { resource: "water", factorPct: 30 },
  }]);
  const stock = events.find((e) => e.type === "stock" && e.station === city.id)!;
  assert.equal((stock.data.water as { produced: number }).produced, 882);
  assert.ok(!tick(w).some((e) => e.type === "facility"));
});

test("물 위기에서는 30일 안에 시청에서 떠나는 사람이 생긴다", () => {
  const events = runMonth(createWorld(data, 1, SCENARIOS["water-crisis"]));
  assert.ok(events.some((e) => e.type === "depart" && e.station === "city-hall"));
});

test("모르는 역을 가리키는 시나리오는 오류를 낸다", () => {
  const w = createWorld(data, 1, [{ tick: 1, station: "nowhere", resource: "water", factorPct: 0 }]);
  assert.throws(() => tick(w), /nowhere/);
  assert.equal(w.tick, 0);
});

test("하루 마지막 틱에는 고장과 도착을 배급 전에, 허기 사망을 노화 전에 처리한다", () => {
  const w = createWorld(data, 1, [{ tick: 24, station: "city-hall", resource: "food", factorPct: 0 }]);
  const r = w.residents;
  const age = r.ageDays[0];
  for (let i = 0; i < 23; i++) tick(w);
  assert.equal(r.ageDays[0], age);
  w.stations[1].food = 0;
  r.station[0] = TRAVELLING;
  r.dest[0] = 1;
  r.arriveTick[0] = 24;
  r.hunger[0] = 23900;
  r.health[0] = 1;
  r.ageDays[1] = 200 * 360;
  const events = tick(w);
  assert.ok(events.every((e) => e.tick === 24));
  assert.deepEqual(events.slice(0, 3).map((e) => e.type), ["facility", "arrive", "stock"]);
  assert.equal(events.find((e) => e.type === "stock" && e.station === "city-hall")!.data.present, 701);
  assert.deepEqual(events.filter((e) => e.type === "death").slice(0, 2).map((e) => e.data), [
    { cause: "hunger", ageDays: age }, { cause: "age", ageDays: 72001 },
  ]);
});
