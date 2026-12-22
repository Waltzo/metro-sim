import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import * as config from "../src/config.js";
import { tick } from "../src/engine.js";
import { TRAVELLING } from "../src/residents.js";
import { SCENARIOS } from "../src/scenario.js";
import { Simulation } from "../src/simulation.js";
import { deserializeWorld, serializeWorld, worldFingerprint } from "../src/snapshot.js";
import { Store } from "../src/store.js";
import { createWorld, loadWorldData } from "../src/world.js";
import { temporaryDir } from "./temporary.js";

const data = loadWorldData(fileURLToPath(new URL("../data/world.json", import.meta.url)));
const defaults = { dbPath: ":memory:", data, seed: 1 };

function temporaryDb(t: TestContext) {
  const dir = temporaryDir(t);
  return join(dir, "world.sqlite");
}

test("직렬화했다가 되살린 세계는 이어서 돌려도 결과가 같다", () => {
  const a = createWorld(data, 3);
  for (let i = 0; i < 50; i++) tick(a);
  const b = deserializeWorld(serializeWorld(a));
  const ea = [], eb = [];
  for (let i = 0; i < 100; i++) {
    ea.push(...tick(a));
    eb.push(...tick(b));
  }
  assert.equal(JSON.stringify(ea), JSON.stringify(eb));
  assert.equal(a.rng.state(), b.rng.state());
});

test("스냅샷은 이동 중인 주민과 예약 사건을 보존하고 빈 배열 용량은 제외한다", () => {
  const a = createWorld(data, 9, SCENARIOS["water-crisis"]);
  const r = a.residents;
  const id = r.add({ ageDays: 5, station: TRAVELLING, female: true });
  r.origin[id] = 1;
  r.dest[id] = 3;
  r.arriveTick[id] = 2;
  r.thirst[id] = 1234;
  r.hunger[id] = 789;
  r.health[id] = 90;
  const bytes = serializeWorld(a);
  const b = deserializeWorld(bytes);
  assert.equal(b.seed, 9);
  assert.equal(b.residents.count, 3001);
  assert.equal(b.residents.alive.length, 3001);
  assert.deepEqual(b.scenario, a.scenario);
  assert.deepEqual(b.edges, a.edges);
  assert.deepEqual(b.stations, a.stations);
  for (let i = 0; i < 75; i++) assert.deepEqual(tick(b), tick(a));
  assert.equal(b.residents.health[id], r.health[id]);
  assert.equal(b.residents.thirst[id], r.thirst[id]);
  assert.equal(b.residents.hunger[id], r.hunger[id]);
  assert.equal(deserializeWorld(bytes).residents.station[id], TRAVELLING);
});

test("지문은 객체 키 순서에 무관하고 역 순서가 다르면 달라진다", () => {
  const key = worldFingerprint(data, 1, []);
  const reordered = { edges: data.edges.map(({ a, b, hours }) => ({ hours, b, a })), stations: data.stations };
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.equal(worldFingerprint(reordered, 1, []), key);
  assert.notEqual(worldFingerprint({ ...data, stations: [...data.stations].reverse() }, 1, []), key);
});

test("지문은 엔진 버전과 모든 설정값을 포함하고 설정이 달라지면 바뀐다", () => {
  const empty = { edges: [], stations: [] };
  const actual = worldFingerprint(empty, 1, []);
  function expected(settings: Record<string, string | number>) {
    const sorted = Object.fromEntries(Object.entries(settings).sort(([a], [b]) => a < b ? -1 : 1));
    const json = JSON.stringify({ config: sorted, data: empty, scenario: [], seed: 1 });
    return createHash("sha256").update(json).digest("hex");
  }
  assert.equal(actual, expected({ ...config, ENGINE_VERSION: "1" }));
  assert.notEqual(actual, expected({ ...config, ENGINE_VERSION: "2" }));
  assert.notEqual(actual, expected({ ...config, STORAGE_DAYS: config.STORAGE_DAYS + 1 }));
});

test("틱마다 사건 순서를 유지하고 키를 정렬한 JSON의 해시를 저장한다", (t) => {
  const path = temporaryDb(t);
  const store = new Store(path);
  store.commitTick(1, [
    { tick: 1, type: "facility", station: "x", resident: null, data: { resource: "water", factorPct: 10 } },
    { tick: 1, type: "facility", station: "y", resident: null, data: { resource: "food", factorPct: 30 } },
  ], null);
  store.close();
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  const row = db.prepare("SELECT events_hash FROM ticks WHERE tick = 1").get()!;
  const json = JSON.stringify([
    { data: { factorPct: 10, resource: "water" }, resident: null, station: "x", tick: 1, type: "facility" },
    { data: { factorPct: 30, resource: "food" }, resident: null, station: "y", tick: 1, type: "facility" },
  ]);
  assert.equal(row.events_hash, createHash("sha256").update(json).digest("hex"));
});

test("31틱에서 중단한 뒤 재생 구간의 사건 해시가 다르면 재개를 거부한다", (t) => {
  const opts = { ...defaults, dbPath: temporaryDb(t) };
  const sim = Simulation.open(opts);
  sim.run(31);
  sim.close();
  const db = new DatabaseSync(opts.dbPath);
  db.prepare("UPDATE ticks SET events_hash = ? WHERE tick = 28").run("0".repeat(64));
  db.close();
  assert.throws(() => Simulation.open(opts), /재생 결과가 저장된 원장과 다릅니다/);
});

test("재생할 사건 수는 같아도 내용이 다르면 재개를 거부한다", (t) => {
  const opts = { ...defaults, dbPath: temporaryDb(t) };
  const sim = Simulation.open(opts);
  const events = tick(sim.world);
  events[0].data.present = 0;
  sim.store.commitTick(1, events, null);
  sim.close();
  assert.throws(() => Simulation.open(opts), /재생 결과가 저장된 원장과 다릅니다/);
});

test("저장된 사건 행의 내용만 바뀌어도 재생 구간에서 검출한다", (t) => {
  const opts = { ...defaults, dbPath: temporaryDb(t) };
  const sim = Simulation.open(opts);
  sim.step();
  sim.close();
  const db = new DatabaseSync(opts.dbPath);
  db.exec("UPDATE events SET data = '{}' WHERE id = 1");
  db.close();
  assert.throws(() => Simulation.open(opts), /재생 결과가 저장된 원장과 다릅니다/);
});

test("틱마다 사건이 저장되고 하루마다 스냅샷이 남는다", (t) => {
  const sim = Simulation.open(defaults);
  t.after(() => sim.close());
  assert.equal(sim.store.lastTick(), 0);
  assert.equal(sim.store.getMeta("fingerprint"), worldFingerprint(data, 1, []));
  sim.run(48);
  assert.equal(sim.store.lastTick(), 48);
  assert.equal(sim.store.latestSnapshot()!.tick, 48);
  assert.ok(sim.store.snapshotAt(0));
  assert.ok(sim.store.snapshotAt(24));
  assert.equal(sim.store.snapshotAt(25), null);
  assert.equal(sim.store.events(1, 1).filter((e) => e.type === "stock").length, 5);
  assert.deepEqual(sim.store.events(2, 3).map((e) => e.tick), [2,2,2,2,2,3,3,3,3,3]);
  assert.equal(sim.store.eventCountAt(1), 5);
});

for (const [name, stop] of [
  ["닫았다가 다시 열면 마지막 틱 다음부터 이어 가고 사건이 중복되지 않는다", 60],
  ["스냅샷 사이에서 멈춰도 그대로 이어진다", 31],
] as const) {
  test(name, (t) => {
    const opts = { ...defaults, dbPath: temporaryDb(t), scenario: SCENARIOS["water-crisis"] };
    const first = Simulation.open(opts);
    first.run(stop);
    assert.equal(first.store.latestSnapshot()!.tick, stop === 31 ? 24 : 48);
    const before = first.store.events();
    first.close();

    const resumed = Simulation.open(opts);
    t.after(() => resumed.close());
    assert.equal(resumed.world.tick, stop);
    assert.deepEqual(resumed.store.events(), before);
    resumed.run(120 - stop);
    const continuous = Simulation.open({ ...opts, dbPath: ":memory:" });
    t.after(() => continuous.close());
    continuous.run(120);
    assert.equal(JSON.stringify(resumed.store.events()), JSON.stringify(continuous.store.events()));
    assert.equal(resumed.world.rng.state(), continuous.world.rng.state());
    assert.deepEqual(resumed.world.stations, continuous.world.stations);
  });
}

test("저장에 실패한 틱은 흔적이 없다", (t) => {
  const sim = Simulation.open(defaults);
  t.after(() => sim.close());
  sim.run(23);
  const store = sim.store;
  const before = store.events();
  const events = tick(sim.world);
  events[1].data.cycle = events[1].data;
  assert.throws(() => store.commitTick(24, events, serializeWorld(sim.world)), TypeError);
  assert.equal(store.lastTick(), 23);
  assert.deepEqual(store.events(), before);
  assert.equal(store.snapshotAt(24), null);
  delete events[1].data.cycle;
  store.commitTick(24, events, serializeWorld(sim.world));
  assert.equal(store.events(24)[0].id, before.length + 1);
});

test("틱 번호가 이어지지 않으면 저장을 거부한다", (t) => {
  const s = new Store(":memory:");
  t.after(() => s.close());
  assert.equal(s.latestSnapshot(), null);
  assert.throws(() => s.commitTick(5, [], null));
  s.commitTick(1, [], null);
  assert.throws(() => s.commitTick(1, [], null));
  assert.equal(s.lastTick(), 1);
});

test("다른 시드로 만든 저장소는 열지 않는다", (t) => {
  const opts = { ...defaults, dbPath: temporaryDb(t) };
  Simulation.open(opts).close();
  assert.throws(() => Simulation.open({ ...opts, seed: 2 }), /다른 세계의 저장소/);
});

test("다른 시나리오로 만든 저장소도 열지 않는다", (t) => {
  const opts = { ...defaults, dbPath: temporaryDb(t) };
  Simulation.open(opts).close();
  assert.throws(() => Simulation.open({ ...opts, scenario: SCENARIOS["water-crisis"] }), /다른 세계의 저장소/);
});

test("초기 인구가 다른 저장소는 열지 않는다", (t) => {
  const opts = { ...defaults, dbPath: temporaryDb(t) };
  Simulation.open(opts).close();
  const changed = structuredClone(data);
  changed.stations[0].population++;
  assert.throws(() => Simulation.open({ ...opts, data: changed }), /다른 세계의 저장소/);
});

test("재생한 사건 수가 저장된 수와 다르면 오류를 낸다", (t) => {
  const opts = { ...defaults, dbPath: temporaryDb(t) };
  const sim = Simulation.open(opts);
  sim.run(31);
  sim.close();
  const db = new DatabaseSync(opts.dbPath);
  db.exec("UPDATE ticks SET event_count = 0 WHERE tick = 28");
  db.close();
  assert.throws(() => Simulation.open(opts), /재생 결과가 저장된 원장과 다릅니다/);
});

test("재생할 틱의 사건 행이 빠졌으면 저장된 사건 수가 같아도 오류를 낸다", (t) => {
  const opts = { ...defaults, dbPath: temporaryDb(t) };
  const sim = Simulation.open(opts);
  sim.run(2);
  sim.close();
  const db = new DatabaseSync(opts.dbPath);
  db.exec("DELETE FROM events WHERE id = 1");
  db.close();
  assert.throws(() => Simulation.open(opts), /재생 결과가 저장된 원장과 다릅니다/);
});

test("SQLite가 직접 롤백하더라도 원래 저장 오류를 돌려준다", (t) => {
  const path = temporaryDb(t);
  const store = new Store(path);
  t.after(() => store.close());
  const db = new DatabaseSync(path);
  db.exec("CREATE TRIGGER stop BEFORE INSERT ON ticks BEGIN SELECT RAISE(ROLLBACK, '틱 저장 실패'); END");
  db.close();
  assert.throws(() => store.commitTick(1, [], null), /틱 저장 실패/);
  assert.equal(store.lastTick(), 0);
});

test("스냅샷 저장 실패 후 같은 틱을 다시 실행할 수 있다", (t) => {
  const opts = { ...defaults, dbPath: temporaryDb(t) };
  const sim = Simulation.open(opts);
  t.after(() => sim.close());
  sim.run(23);
  const before = sim.world.rng.state();
  const db = new DatabaseSync(opts.dbPath);
  db.exec("CREATE TRIGGER stop BEFORE INSERT ON snapshots BEGIN SELECT RAISE(ABORT, '저장 실패'); END");
  assert.throws(() => sim.step(), /저장 실패/);
  assert.equal(sim.store.lastTick(), 23);
  assert.equal(sim.world.tick, 23);
  assert.equal(sim.world.rng.state(), before);
  assert.deepEqual(sim.store.events(24), []);
  db.exec("DROP TRIGGER stop");
  db.close();
  assert.equal(sim.step()[0].tick, 24);
  assert.equal(sim.store.latestSnapshot()!.tick, 24);
});

test("저장과 복구가 모두 실패하면 복구 오류에 최초 저장 오류를 원인으로 남긴다", (t) => {
  const opts = { ...defaults, dbPath: temporaryDb(t) };
  const sim = Simulation.open(opts);
  t.after(() => sim.close());
  const db = new DatabaseSync(opts.dbPath);
  db.exec(`
    DELETE FROM snapshots;
    CREATE TRIGGER stop BEFORE INSERT ON ticks BEGIN SELECT RAISE(ABORT, '틱 저장 실패'); END;
  `);
  db.close();
  assert.throws(() => sim.step(), (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /스냅샷이 없습니다/);
    assert.ok(error.cause instanceof Error);
    assert.match(error.cause.message, /틱 저장 실패/);
    return true;
  });
});

test("스냅샷은 JSON 머리 뒤에 주민 배열을 리틀 엔디언으로 저장한다", () => {
  const world = createWorld({ stations: [{ ...data.stations[0], population: 1 }], edges: [] }, 1);
  const r = world.residents;
  r.station[0] = TRAVELLING;
  r.arriveTick[0] = 0x12345678;
  r.ageDays[0] = 0x1234;
  r.female[0] = 1;
  r.thirst[0] = 65535;
  r.hunger[0] = 300;
  const bytes = Buffer.from(serializeWorld(world));
  const end = 4 + bytes.readUInt32LE(0);
  assert.ok(end < bytes.length);
  const header = JSON.parse(bytes.toString("utf8", 4, end));
  assert.equal(header.version, 1);
  assert.equal(header.count, 1);
  assert.deepEqual(header.stations, world.stations);
  assert.deepEqual([...bytes.subarray(end)], [
    1, 255, 255, 0, 0, 0, 0, 0x78, 0x56, 0x34, 0x12, 0x34, 0x12, 0, 0, 1, 100, 255, 255, 44, 1,
  ]);
  const padded = Buffer.concat([Buffer.of(0), bytes]);
  assert.deepEqual(deserializeWorld(padded.subarray(1)).residents, r);
  assert.throws(() => deserializeWorld(bytes.subarray(0, -1)), /스냅샷/);
});

test("알 수 없는 스냅샷 형식 버전은 거부한다", () => {
  const json = Buffer.from(JSON.stringify({ version: 999 }));
  const bytes = Buffer.alloc(4 + json.length);
  bytes.writeUInt32LE(json.length);
  bytes.set(json, 4);
  assert.throws(() => deserializeWorld(bytes), /스냅샷.*버전/);
});
