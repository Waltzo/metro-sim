import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Residents, TRAVELLING } from "../src/residents.js";
import { createWorld, loadWorldData, neighbors, stationIndex } from "../src/world.js";
import { temporaryDir } from "./temporary.js";

const data = loadWorldData(fileURLToPath(new URL("../data/world.json", import.meta.url)));

test("세계 데이터에는 역 5개와 3000명이 있다", () => {
  assert.equal(data.stations.length, 5);
  assert.equal(data.stations.reduce((n, s) => n + s.population, 0), 3000);
  assert.deepEqual(data.stations.map((s) => s.population), [900, 700, 400, 600, 400]);
});

test("같은 시드로 만든 세계는 주민이 같다", () => {
  const a = createWorld(data, 1);
  const b = createWorld(data, 1);
  assert.deepEqual(a.residents.ageDays.slice(0, 3000), b.residents.ageDays.slice(0, 3000));
  assert.deepEqual(a.residents.female.slice(0, 3000), b.residents.female.slice(0, 3000));
  assert.equal(a.rng.state(), b.rng.state());
});

test("주민은 역 순서대로 생성되고 처음에는 모두 건강하다", () => {
  const w = createWorld(data, 1);
  const r = w.residents;
  assert.equal(w.tick, 0);
  assert.equal(w.seed, 1);
  assert.equal(r.count, 3000);
  assert.equal(r.ageDays[0], 14673);
  assert.equal(r.female[0], 1);
  let id = 0;
  for (const [index, station] of data.stations.entries()) {
    for (let n = 0; n < station.population; n++, id++) {
      assert.equal(r.station[id], index);
      assert.ok(r.ageDays[id] >= 0 && r.ageDays[id] < 65 * 360);
      assert.equal(r.health[id], 100);
      assert.equal(r.thirst[id], 0);
      assert.equal(r.hunger[id], 0);
    }
  }
});

test("역별 인구와 재고가 규칙대로 잡힌다", () => {
  const w = createWorld(data, 1);
  const i = stationIndex(w, "city-hall");
  const s = w.stations[i];
  assert.equal(w.residents.aliveCountAt(i), 700);
  assert.equal(s.waterPerTick, 2940);
  assert.equal(s.foodPerTick, 1470);
  assert.equal(s.water, 700 * 4 * 24 * 7);
  assert.equal(s.food, 700 * 2 * 24 * 7);
  assert.equal(s.storageWater, 700 * 4 * 24 * 14);
  assert.equal(s.storageFood, 700 * 2 * 24 * 14);
  assert.equal(s.waterFactorPct, 100);
  assert.equal(s.foodFactorPct, 100);
  assert.equal(w.residents.aliveTotal(), 3000);
});

test("역 하나에 한 명만 있어도 생산량을 올림하고 이웃은 비어 있다", () => {
  const w = createWorld({ stations: [{ ...data.stations[0], population: 1 }], edges: [] }, 5);
  assert.equal(w.stations[0].waterPerTick, 5);
  assert.equal(w.stations[0].foodPerTick, 3);
  assert.deepEqual(neighbors(w, 0), []);
  assert.throws(() => stationIndex(w, "city-hall"));
});

test("이웃 역을 양방향으로 찾는다", () => {
  const w = createWorld(data, 1);
  const cityHall = stationIndex(w, "city-hall");
  const n = neighbors(w, cityHall).map((x) => w.stations[x.index].id).sort();
  assert.deepEqual(n, ["chungjeongno", "euljiro3ga", "jongno3ga", "seoul-station"]);
  const jongno = neighbors(w, stationIndex(w, "jongno3ga"));
  assert.deepEqual(jongno.find((x) => x.index === cityHall), { index: cityHall, hours: 2 });
});

test("주민 배열은 용량을 넘어도 자라고 기존 값을 지킨다", () => {
  const r = new Residents(2);
  r.add({ station: 0, ageDays: 10, female: true });
  r.add({ station: 1, ageDays: 20, female: false });
  r.station[0] = TRAVELLING;
  r.origin[0] = 2;
  r.dest[0] = 1;
  r.arriveTick[0] = 42;
  r.health[0] = 83;
  r.thirst[0] = 1050;
  r.hunger[0] = 300;

  const id = r.add({ station: 1, ageDays: 30, female: true });
  assert.equal(id, 2);
  assert.equal(r.count, 3);
  const fields = [
    "alive", "station", "origin", "dest", "arriveTick",
    "ageDays", "female", "health", "thirst", "hunger",
  ] as const;
  for (const field of fields) assert.equal(r[field].length, 4, field);
  assert.equal(r.ageDays[0], 10);
  assert.equal(r.female[0], 1);
  assert.equal(r.station[0], TRAVELLING);
  assert.equal(r.origin[0], 2);
  assert.equal(r.dest[0], 1);
  assert.equal(r.arriveTick[0], 42);
  assert.equal(r.health[0], 83);
  assert.equal(r.thirst[0], 1050);
  assert.equal(r.hunger[0], 300);
  assert.equal(r.station[1], 1);
  assert.equal(r.health[2], 100);
  assert.equal(r.aliveCountAt(1), 2);
  assert.equal(r.aliveCountAt(TRAVELLING), 0);
  assert.equal(r.aliveTotal(), 3);
});

test("초기 용량이 0이어도 주민을 추가하며 사망자의 번호는 재사용하지 않는다", () => {
  const r = new Residents(0);
  const first = r.add({ station: 0, ageDays: 10, female: false });
  assert.equal(r.aliveTotal(), 1);
  r.alive[first] = 0;
  assert.equal(r.add({ station: 0, ageDays: 0, female: true }), 1);
  assert.equal(r.count, 2);
  assert.equal(r.aliveCountAt(0), 1);
  assert.equal(r.aliveTotal(), 1);
});

test("인구가 음수인 역은 거부한다", (t) => {
  const dir = temporaryDir(t);
  const p = join(dir, "negative.json");
  const invalid = structuredClone(data);
  invalid.stations[0].population = -1;
  fs.writeFileSync(p, JSON.stringify(invalid));
  assert.throws(() => loadWorldData(p));
});

test("구간 이동 시간이 정수가 아니면 거부한다", (t) => {
  const dir = temporaryDir(t);
  const p = join(dir, "fractional.json");
  const invalid = structuredClone(data);
  invalid.edges[0].hours = 1.5;
  fs.writeFileSync(p, JSON.stringify(invalid));
  assert.throws(() => loadWorldData(p), /이동 시간/);
});

test("잘못된 세계 데이터는 거부한다", (t) => {
  const dir = temporaryDir(t);

  const duplicate = structuredClone(data);
  duplicate.stations.push(duplicate.stations[0]);
  const unknown = structuredClone(data);
  unknown.edges[0].b = "nowhere";
  const zeroHours = structuredClone(data);
  zeroHours.edges[0].hours = 0;

  for (const [name, invalid] of Object.entries({ duplicate, unknown, zeroHours })) {
    const p = join(dir, name + ".json");
    fs.writeFileSync(p, JSON.stringify(invalid));
    assert.throws(() => loadWorldData(p), name);
  }
});

test("시나리오의 틱은 1 이상, 시설 가동률은 0부터 100 사이의 정수여야 한다", () => {
  const valid = { tick: 1, station: "city-hall", resource: "water", factorPct: 100 } as const;
  for (const tick of [0, -1, 1.1, Infinity, NaN]) {
    assert.throws(() => createWorld(data, 1, [valid, { ...valid, tick }]), /틱/);
  }
  for (const factorPct of [-1, 101, 0.5, Infinity, NaN]) {
    assert.throws(() => createWorld(data, 1, [{ ...valid, factorPct }]), /가동률/);
  }
  assert.doesNotThrow(() => createWorld(data, 1, [valid, { ...valid, resource: "food", factorPct: 0 }]));
});

test("시나리오 물자는 물과 식량만 허용한다", () => {
  const invalid = JSON.parse('[{"tick":1,"station":"city-hall","resource":"fuel","factorPct":50}]');
  assert.throws(() => createWorld(data, 1, invalid), /물자/);
});
