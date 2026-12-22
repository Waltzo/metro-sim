import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { audit, summarize } from "../src/audit.js";
import { TRAVELLING } from "../src/residents.js";
import { SCENARIOS } from "../src/scenario.js";
import { Simulation } from "../src/simulation.js";
import { loadWorldData } from "../src/world.js";

const data = loadWorldData(fileURLToPath(new URL("../data/world.json", import.meta.url)));

function open(t: TestContext, scenario = SCENARIOS.none) {
  const sim = Simulation.open({ dbPath: ":memory:", data, seed: 1, scenario });
  t.after(() => sim.close());
  return sim;
}

test("30일을 돌린 뒤 인구와 재고가 원장과 일치한다", (t) => {
  const sim = open(t);
  sim.run(720);
  assert.deepEqual(audit(sim.store, sim.world), { ok: true, mismatches: [] });
});

test("물 위기 시나리오에서도 원장과 일치한다", (t) => {
  const sim = open(t, SCENARIOS["water-crisis"]);
  sim.run(720);
  assert.deepEqual(audit(sim.store, sim.world), { ok: true, mismatches: [] });
});

test("재고가 원장과 어긋나면 그 역과 물자를 알려 준다", (t) => {
  const sim = open(t);
  sim.run(24);
  const city = sim.world.stations[1];
  const before = city.water;
  city.water += 5;
  const r = audit(sim.store, sim.world);
  assert.equal(r.ok, false);
  assert.equal(r.mismatches.length, 1);
  assert.match(r.mismatches[0], /city-hall water/);
  assert.equal(r.mismatches[0], `city-hall water: 원장 ${before}, 실제 ${before + 5}`);
});

test("인구가 원장과 어긋나면 알려 준다", (t) => {
  const sim = open(t);
  sim.world.residents.alive[0] = 0;
  const result = audit(sim.store, sim.world);
  assert.equal(result.ok, false);
  assert.deepEqual(result.mismatches, [
    "seoul-station population: 원장 900, 실제 899",
    "resident 0 alive: 원장 1, 실제 0",
  ]);
});

test("두 주민이 사건 없이 역을 맞바꾸면 역별 인구가 같아도 두 위치가 어긋난다", (t) => {
  const { store, world } = open(t);
  const { station } = world.residents;
  [station[0], station[900]] = [station[900], station[0]];
  const result = audit(store, world);
  assert.equal(result.ok, false);
  assert.deepEqual(result.mismatches, [
    "resident 0 station: 원장 0, 실제 1",
    "resident 900 station: 원장 1, 실제 0",
  ]);
});

test("출생과 도착 뒤에도 주민 번호별 위치를 대조한다", (t) => {
  const { store, world } = open(t);
  const r = world.residents;
  const baby = r.add({ station: 0, ageDays: 0, female: true });
  r.station[900] = 2;
  store.commitTick(1, [
    { tick: 1, type: "birth", station: "seoul-station", resident: baby, data: { mother: 0, female: true } },
    { tick: 1, type: "depart", station: "city-hall", resident: 900, data: { to: "chungjeongno", arriveTick: 2 } },
  ], null);
  store.commitTick(2, [
    { tick: 2, type: "arrive", station: "chungjeongno", resident: 900, data: { from: "city-hall" } },
  ], null);
  world.tick = 2;
  assert.deepEqual(audit(store, world), { ok: true, mismatches: [] });
  r.station[baby] = 2;
  r.station[900] = 0;
  assert.equal(audit(store, world).ok, false);
});

test("이동 중 사망은 이동자 수에서만 빼고 사망 원인에 집계한다", (t) => {
  const { world, store } = open(t);
  world.residents.station[0] = TRAVELLING;
  world.tick = 1;
  store.commitTick(1, [{
    tick: 1, type: "depart", station: "seoul-station", resident: 0,
    data: { to: "city-hall", arriveTick: 3 },
  }], null);
  assert.deepEqual(audit(store, world), { ok: true, mismatches: [] });
  const first = summarize(store, world);
  assert.equal(first.travelling, 1);
  assert.equal(first.population, 3000);
  assert.equal(first.departures, 1);
  world.residents.alive[0] = 0;
  assert.deepEqual(audit(store, world).mismatches, [
    "travelling: 원장 1, 실제 0",
    "resident 0 alive: 원장 1, 실제 0",
  ]);
  world.tick = 2;
  store.commitTick(2, [{
    tick: 2, type: "death", station: null, resident: 0, data: { cause: "thirst", ageDays: 14673 },
  }], null);
  assert.deepEqual(audit(store, world), { ok: true, mismatches: [] });
  const second = summarize(store, world);
  assert.equal(second.travelling, 0);
  assert.equal(second.population, 2999);
  assert.deepEqual(second.deaths, { age: 0, thirst: 1, hunger: 0 });
});

test("저장 한도를 넘겨 버린 물과 식량도 재고에서 뺀다", (t) => {
  const { world, store } = open(t);
  world.tick = 1;
  store.commitTick(1, [{
    tick: 1, type: "stock", station: "city-hall", resident: null,
    data: {
      water: { produced: 20, consumed: 9, wasted: 11 },
      food: { produced: 33, consumed: 25, wasted: 8 },
      rationPct: { water: 100, food: 100 }, present: 700,
    },
  }], null);
  assert.deepEqual(audit(store, world), { ok: true, mismatches: [] });
});

test("세계의 틱 번호가 원장의 마지막 틱과 다르면 양쪽 값을 알린다", (t) => {
  const { store, world } = open(t);
  world.tick = 2;
  assert.deepEqual(audit(store, world), { ok: false, mismatches: ["tick: 원장 0, 실제 2"] });
  store.commitTick(1, [], null);
  world.tick = 0;
  assert.deepEqual(audit(store, world), { ok: false, mismatches: ["tick: 원장 1, 실제 0"] });
});

test("시설 사건을 순서대로 적용해 역별 물과 식량 가동률을 대조한다", (t) => {
  const sim = open(t, [
    { tick: 1, station: "city-hall", resource: "water", factorPct: 30 },
    { tick: 2, station: "city-hall", resource: "water", factorPct: 75 },
    { tick: 2, station: "city-hall", resource: "food", factorPct: 0 },
  ]);
  sim.run(2);
  assert.deepEqual(audit(sim.store, sim.world), { ok: true, mismatches: [] });
  sim.world.stations[1].waterFactorPct = 30;
  sim.world.stations[1].foodFactorPct = 100;
  assert.deepEqual(audit(sim.store, sim.world), { ok: false, mismatches: [
    "city-hall waterFactorPct: 원장 75, 실제 30",
    "city-hall foodFactorPct: 원장 0, 실제 100",
  ] });
});
