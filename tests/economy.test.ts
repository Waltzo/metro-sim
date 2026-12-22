import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { TRAVELLING } from "../src/residents.js";
import { runEconomy } from "../src/rules/economy.js";
import { createWorld, loadWorldData, stationIndex } from "../src/world.js";

const data = loadWorldData(fileURLToPath(new URL("../data/world.json", import.meta.url)));

test("평상시에는 모두가 받고 재고가 생산-소비만큼 변한다", () => {
  const w = createWorld(data, 1);
  const s = w.stations[stationIndex(w, "city-hall")];
  const { water, food } = s;
  const state = w.rng.state();
  w.tick = 12;

  const events = runEconomy(w);
  assert.equal(w.rng.state(), state);
  assert.equal(w.tick, 12);
  assert.equal(s.water, water + 2940 - 2800);
  assert.equal(s.food, food + 1470 - 1400);
  assert.deepEqual(events.map((e) => e.station).sort(), data.stations.map((s) => s.id).sort());
  assert.deepEqual(events.find((e) => e.station === "city-hall"), {
    tick: 13, type: "stock", station: "city-hall", resident: null,
    data: {
      water: { produced: 2940, consumed: 2800, wasted: 0 },
      food: { produced: 1470, consumed: 1400, wasted: 0 },
      rationPct: { water: 100, food: 100 },
      present: 700,
    },
  });
});

test("재고가 모자라면 모두가 똑같이 덜 받고 갈증이 부족한 비율만큼 는다", () => {
  const w = createWorld(data, 1);
  const i = stationIndex(w, "city-hall");
  const s = w.stations[i];
  s.waterFactorPct = 0;
  s.water = 400;

  const ev = runEconomy(w).find((e) => e.station === "city-hall")!;
  assert.equal(s.water, 0);
  assert.deepEqual(ev.data.water, { produced: 0, consumed: 400, wasted: 0 });
  assert.deepEqual(ev.data.rationPct, { water: 14, food: 100 });
  for (let id = 0; id < w.residents.count; id++) {
    assert.equal(w.residents.thirst[id], w.residents.station[id] === i ? 86 : 0);
  }
});

test("식량 생산량과 배급률은 각각 소수점 아래를 버린다", () => {
  const w = createWorld({ stations: [{ ...data.stations[0], population: 3 }], edges: [] }, 1);
  const s = w.stations[0];
  s.food = 0;
  s.foodFactorPct = 70;
  const [ev] = runEconomy(w);
  assert.deepEqual(ev.data.food, { produced: 4, consumed: 4, wasted: 0 });
  assert.deepEqual(ev.data.rationPct, { water: 100, food: 66 });
  assert.equal(s.food, 0);
  assert.deepEqual([...w.residents.hunger], [34, 34, 34]);
});

test("배급이 충분한 틱에는 갈증이 200씩 줄고 0 밑으로 내려가지 않는다", () => {
  const w = createWorld(data, 1);
  w.residents.thirst.set([500, 100]);
  w.residents.hunger.set([100, 500]);
  runEconomy(w);
  assert.equal(w.residents.thirst[0], 300);
  assert.equal(w.residents.thirst[1], 0);
  assert.equal(w.residents.hunger[0], 0);
  assert.equal(w.residents.hunger[1], 300);
});

test("갈증은 65535 에서 멈춘다", () => {
  const w = createWorld(data, 1);
  const s = w.stations[w.residents.station[0]];
  s.waterFactorPct = 0;
  s.water = 0;
  w.residents.thirst[0] = 65500;
  runEconomy(w);
  assert.equal(w.residents.thirst[0], 65535);
});

test("저장 한도를 넘는 생산은 버려지고 기록된다", () => {
  const w = createWorld(data, 1);
  const s = w.stations[stationIndex(w, "city-hall")];
  s.water = s.storageWater;
  s.food = s.storageFood;
  const ev = runEconomy(w).find((e) => e.station === "city-hall")!;
  assert.deepEqual(ev.data.water, { produced: 2940, consumed: 2800, wasted: 140 });
  assert.deepEqual(ev.data.food, { produced: 1470, consumed: 1400, wasted: 70 });
  assert.equal(s.water, s.storageWater);
  assert.equal(s.food, s.storageFood);
});

test("가동률 30% 면 생산이 30% 로 준다", () => {
  const w = createWorld(data, 1);
  w.stations[stationIndex(w, "city-hall")].waterFactorPct = 30;
  const ev = runEconomy(w).find((e) => e.station === "city-hall")!;
  assert.deepEqual(ev.data.water, { produced: 882, consumed: 2800, wasted: 0 });
});

test("사람이 없는 역도 오류 없이 생산만 한다", () => {
  const w = createWorld(data, 1);
  const i = stationIndex(w, "chungjeongno");
  const s = w.stations[i];
  const { water, food } = s;
  const r = w.residents;
  for (let id = 0; id < r.count; id++) {
    if (r.station[id] === i) {
      r.alive[id] = 0;
      r.thirst[id] = 300;
    }
  }

  const ev = runEconomy(w).find((e) => e.station === "chungjeongno")!;
  assert.deepEqual(ev.data, {
    water: { produced: 1680, consumed: 0, wasted: 0 },
    food: { produced: 840, consumed: 0, wasted: 0 },
    rationPct: { water: 100, food: 100 },
    present: 0,
  });
  assert.equal(s.water, water + 1680);
  assert.equal(s.food, food + 840);
  assert.equal(r.thirst[r.station.indexOf(i)], 300);
});

test("이동 중인 주민은 배급을 받지 못한다", () => {
  const w = createWorld(data, 1);
  const r = w.residents;
  r.station[0] = TRAVELLING;
  r.station[1] = TRAVELLING;
  r.hunger[1] = 65500;
  const ev = runEconomy(w).find((e) => e.station === "seoul-station")!;
  assert.equal(ev.data.present, 898);
  assert.equal(r.thirst[0], 100);
  assert.equal(r.hunger[0], 100);
  assert.equal(r.hunger[1], 65535);
});
