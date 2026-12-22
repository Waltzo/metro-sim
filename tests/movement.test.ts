import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { TRAVELLING } from "../src/residents.js";
import { rngFromState } from "../src/rng.js";
import { runArrivals, runDepartures, waterDaysLeft } from "../src/rules/movement.js";
import { createWorld, loadWorldData, stationIndex, type World } from "../src/world.js";

const data = loadWorldData(fileURLToPath(new URL("../data/world.json", import.meta.url)));

function makeCityHallThirsty(w: World) {
  const city = stationIndex(w, "city-hall");
  w.stations[city].water = 0;
  for (let id = 0; id < w.residents.count; id++) {
    if (w.residents.station[id] === city) w.residents.thirst[id] = 6000;
  }
}

test("남은 물은 역에 있는 생존자의 하루 수요로 나누고 인구가 0이면 무한대다", () => {
  const w = createWorld({ stations: [{ ...data.stations[0], population: 3 }], edges: [] }, 1);
  w.stations[0].water = 144;
  assert.equal(waterDaysLeft(w, 0), 0.5);
  w.residents.alive[0] = 0;
  w.residents.station[1] = TRAVELLING;
  assert.equal(waterDaysLeft(w, 0), 1.5);
  w.residents.alive[2] = 0;
  w.stations[0].water = 0;
  assert.equal(waterDaysLeft(w, 0), Infinity);
});

test("목마르지 않은 주민은 떠나지 않는다", () => {
  const w = createWorld(data, 1);
  w.stations[stationIndex(w, "city-hall")].water = 0;
  const state = w.rng.state();
  assert.deepEqual(runDepartures(w), []);
  assert.equal(w.rng.state(), state);
});

test("목마른 주민은 물 사정이 가장 나은 이웃으로 떠난다", () => {
  const w = createWorld(data, 1);
  makeCityHallThirsty(w);
  const seoul = w.stations[stationIndex(w, "seoul-station")];
  seoul.water = seoul.storageWater;
  const events = [];
  for (let i = 0; i < 400; i++) {
    events.push(...runDepartures(w));
    w.tick++;
  }
  assert.ok(events.length > 0);
  for (const e of events) {
    assert.equal(e.type, "depart");
    assert.equal(e.station, "city-hall");
    assert.equal(e.data.to, "seoul-station");
  }
  assert.equal(new Set(events.map((e) => e.resident)).size, events.length);
});

test("모든 이웃이 더 나쁘면 떠나지 않는다", () => {
  const w = createWorld(data, 1);
  makeCityHallThirsty(w);
  for (const s of w.stations) s.water = 0;
  w.stations[stationIndex(w, "city-hall")].water = 1;
  const state = w.rng.state();
  assert.deepEqual(runDepartures(w), []);
  assert.equal(w.rng.state(), state);
});

test("이웃이 없는 역에서는 떠나지 않고 오류도 없다", () => {
  const w = createWorld({ ...data, edges: [] }, 1);
  makeCityHallThirsty(w);
  const state = w.rng.state();
  assert.deepEqual(runDepartures(w), []);
  assert.equal(w.rng.state(), state);
});

test("이웃의 물이 같은 일수만큼 남으면 구간 순서와 무관하게 작은 역 인덱스를 고른다", () => {
  const w = createWorld({ ...data, edges: [...data.edges].reverse() }, 1);
  makeCityHallThirsty(w);
  const events = runDepartures(w);
  assert.ok(events.length > 0);
  assert.ok(events.every((e) => e.data.to === "seoul-station"));
});

test("갈증이나 허기가 기준에 이른 생존자만 번호 순으로 출발을 판정한다", () => {
  const w = createWorld(data, 20);
  const r = w.residents;
  w.stations[0].water = 0;
  r.thirst[0] = 4799;
  r.hunger[0] = 11999;
  r.alive[1] = 0;
  r.thirst[1] = 6000;
  r.station[2] = TRAVELLING;
  r.hunger[2] = 12000;
  r.hunger[3] = 12000;
  r.thirst[4] = 4800;

  // 첫 두 난수 중 첫 번째만 출발 확률 0.05보다 작다.
  const expected = rngFromState(w.rng.state());
  expected.next();
  expected.next();
  assert.deepEqual(runDepartures(w), [{
    tick: 1, type: "depart", station: "seoul-station", resident: 3,
    data: { to: "city-hall", arriveTick: 2 },
  }]);
  assert.equal(w.rng.state(), expected.state());
});

test("앞 주민의 출발로 물 사정이 이웃과 같아지면 다음 주민은 출발을 판정하지 않는다", () => {
  const w = createWorld(data, 20);
  w.stations[0].water = 899 * 96;
  w.stations[1].water = 700 * 96;
  w.residents.thirst.fill(4800, 0, 2);
  const expected = rngFromState(w.rng.state());
  expected.next();
  assert.deepEqual(runDepartures(w).map((e) => e.resident), [0]);
  assert.equal(w.rng.state(), expected.state());
});

test("이동자는 hours 뒤에 도착한다", () => {
  const w = createWorld(data, 1);
  const r = w.residents;
  r.station[0] = TRAVELLING;
  r.origin[0] = stationIndex(w, "city-hall");
  r.dest[0] = stationIndex(w, "jongno3ga");
  r.arriveTick[0] = 10;
  w.tick = 8;
  assert.deepEqual(runArrivals(w), []);
  assert.equal(r.station[0], TRAVELLING);
  w.tick = 9;
  assert.deepEqual(runArrivals(w), [{
    tick: 10, type: "arrive", station: "jongno3ga", resident: 0,
    data: { from: "city-hall" },
  }]);
  assert.equal(r.station[0], stationIndex(w, "jongno3ga"));
  assert.deepEqual(runArrivals(w), []);
});

test("떠날 때 도착 틱은 이번 틱에 구간 시간을 더한 값이다", () => {
  const w = createWorld(data, 1);
  w.tick = 5;
  makeCityHallThirsty(w);
  const dest = stationIndex(w, "jongno3ga");
  for (const s of w.stations) s.water = 0;
  w.stations[dest].water = w.stations[dest].storageWater;
  let events = runDepartures(w);
  for (let attempt = 1; events.length === 0 && attempt < 100; attempt++) {
    events = runDepartures(w);
  }
  assert.ok(events.length > 0);
  assert.equal(w.tick, 5);
  for (const ev of events) {
    const id = ev.resident;
    assert.ok(id !== null);
    assert.equal(ev.type, "depart");
    assert.equal(ev.tick, 6);
    assert.equal(ev.station, "city-hall");
    assert.deepEqual(ev.data, { to: "jongno3ga", arriveTick: 8 });
    assert.equal(w.residents.station[id], TRAVELLING);
    assert.equal(w.residents.origin[id], stationIndex(w, "city-hall"));
    assert.equal(w.residents.dest[id], dest);
    assert.equal(w.residents.arriveTick[id], 8);
  }
});

test("도착 예정 틱을 넘긴 이동자도 도착한다", () => {
  const w = createWorld(data, 1);
  w.residents.station[0] = TRAVELLING;
  w.residents.origin[0] = 0;
  w.residents.dest[0] = 1;
  w.residents.arriveTick[0] = 4;
  w.tick = 5;
  assert.equal(runArrivals(w).length, 1);
  assert.equal(w.residents.station[0], 1);
});

test("이동 중에 죽은 사람은 도착하지 않는다", () => {
  const w = createWorld(data, 1);
  w.residents.station[0] = TRAVELLING;
  w.residents.origin[0] = 0;
  w.residents.dest[0] = 1;
  w.residents.arriveTick[0] = 1;
  w.residents.alive[0] = 0;
  assert.deepEqual(runArrivals(w), []);
  assert.equal(w.residents.station[0], TRAVELLING);
});

test("빈 역에 물이 없고 실제 생산이 0이면 남은 물도 0일이다", () => {
  const w = createWorld({ stations: [{ ...data.stations[0], population: 1 }], edges: [] }, 1);
  w.residents.alive[0] = 0;
  const s = w.stations[0];
  s.water = 0;
  s.waterFactorPct = 19;
  assert.equal(waterDaysLeft(w, 0), 0);
  s.waterFactorPct = 20;
  assert.equal(waterDaysLeft(w, 0), Infinity);
  s.waterFactorPct = 0;
  s.water = 1;
  assert.equal(waterDaysLeft(w, 0), Infinity);
});

test("주민이 물도 생산도 없는 빈 역으로 떠나지 않는다", () => {
  const w = createWorld({
    stations: [data.stations[0], { ...data.stations[1], population: 0 }],
    edges: [data.edges[0]],
  }, 20);
  w.residents.thirst.fill(4800);
  w.stations[0].water = 0;
  const state = w.rng.state();
  assert.equal(runDepartures(w).length, 0);
  assert.equal(w.rng.state(), state);
  w.stations[1].water = 1;
  assert.ok(runDepartures(w).length > 0);
});
