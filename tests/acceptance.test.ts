import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { summarize } from "../src/audit.js";
import { SCENARIOS } from "../src/scenario.js";
import { Simulation } from "../src/simulation.js";
import { loadWorldData } from "../src/world.js";
import { temporaryDir } from "./temporary.js";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const data = loadWorldData(join(cwd, "data/world.json"));

function open(t: TestContext, seed = 1, scenario = SCENARIOS.none) {
  const sim = Simulation.open({ dbPath: ":memory:", data, seed, scenario });
  t.after(() => sim.close());
  return sim;
}

test("사건이 없으면 30일 동안 인구와 재고가 유지된다", (t) => {
  const sim = open(t);
  const stock0 = sim.world.stations.map((s) => [s.water, s.food]);
  sim.run(720);
  const s = summarize(sim.store, sim.world);
  assert.ok(Math.abs(s.population - 3000) <= 90);
  assert.equal(s.deaths.thirst + s.deaths.hunger, 0);
  assert.equal(s.population, 3000 + s.births - s.deaths.age);
  sim.world.stations.forEach((st, i) => {
    assert.ok(st.water >= stock0[i][0]);
    assert.ok(st.food >= stock0[i][1]);
  });
});

test("사건이 없으면 360일 뒤 인구가 처음의 ±10% 안에 있다", (t) => {
  const sim = open(t);
  sim.run(8640);
  const { day, population } = summarize(sim.store, sim.world);
  assert.equal(day, 360);
  assert.ok(2700 <= population && population <= 3300, `360일 뒤 인구 ${population}명`);
});

test("같은 시드로 30일을 두 번 돌리면 원장이 완전히 같다", (t) => {
  function run(seed: number) {
    const sim = open(t, seed);
    sim.run(720);
    const events = sim.store.events();
    assert.equal(events[0].id, 1);
    return JSON.stringify(events);
  }
  const first = run(1);
  assert.equal(first, run(1));
  assert.notEqual(first, run(2));
});

test("물 위기는 위기 없음과 다른 결과를 낸다", (t) => {
  function run(name: string) {
    const sim = open(t, 1, SCENARIOS[name]);
    sim.run(720);
    const summary = summarize(sim.store, sim.world);
    const city = summary.stations.find((s) => s.id === "city-hall")!;
    return { population: city.population, departures: summary.departures };
  }
  const normal = run("none");
  const crisis = run("water-crisis");
  assert.ok(crisis.population < normal.population);
  assert.ok(crisis.departures > normal.departures);
});

function cli(...args: string[]) {
  return spawnSync("npx", ["tsx", "src/cli.ts", ...args], { cwd, encoding: "utf8" });
}

test("명령행은 요약 JSON 을 내고 원장이 맞으면 0 으로 끝난다", () => {
  const result = cli("--days", "2");
  assert.equal(result.status, 0, result.stderr);
  const { audit, summary } = JSON.parse(result.stdout);
  assert.equal(audit.ok, true);
  assert.equal(summary.tick, 48);
  assert.equal(summary.day, 2);
});

test("명령행은 잘못된 옵션에 2 로 끝난다", () => {
  for (const args of [
    [], ["--days", "2", "--scenario", "nope"], ["--days", "2", "--seed", "abc"],
    ["--days", "2", "--unknown"], ["--days", "abc"], ["--days", "1", "--scenario", "constructor"],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, /사용법/);
    assert.equal(result.stdout, "");
  }
});

test("명령행은 이어서 실행한 원장이 어긋나면 불일치를 출력하고 1 로 끝난다", (t) => {
  const dir = temporaryDir(t);
  const dbPath = join(dir, "world.sqlite");
  const sim = Simulation.open({ dbPath, data, seed: 3 });
  sim.run(24);
  sim.close();
  const db = new DatabaseSync(dbPath);
  db.exec("DELETE FROM events WHERE tick = 1 AND station = 'city-hall'");
  db.close();
  const result = cli("--days", "1", "--db", dbPath, "--data", "data/world.json", "--seed", "3");
  assert.equal(result.status, 1, result.stderr);
  const { audit, summary } = JSON.parse(result.stdout);
  assert.equal(summary.tick, 48);
  assert.equal(audit.ok, false);
  assert.equal(audit.mismatches.length, 2);
});

for (const [flag, value] of [
  ["--days", "1e0"], ["--days", "0x10"], ["--seed", "1e3"], ["--seed", "0x10"],
  ["--days", "1.0"], ["--seed", " 1"],
]) {
  test(`명령행에서 ${flag} 값이 10진 정수 문자열이 아니면 거부한다 (${value})`, () => {
    const result = flag === "--days" ? cli(flag, value) : cli("--days", "1", flag, value);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /사용법/);
    assert.equal(result.stdout, "");
  });
}

test("명령행은 세계 데이터를 읽을 수 없으면 오류 메시지를 쓰고 3으로 끝난다", (t) => {
  const result = cli("--days", "1", "--data", join(temporaryDir(t), "missing.json"));
  assert.equal(result.status, 3);
  assert.match(result.stderr, /missing\.json/);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
  assert.equal(result.stdout, "");
});

test("명령행은 저장소를 열 수 없으면 오류 메시지를 쓰고 3으로 끝난다", (t) => {
  const dbPath = join(temporaryDir(t), "world.sqlite");
  Simulation.open({ dbPath, data, seed: 1 }).close();
  const result = cli("--days", "1", "--seed", "2", "--db", dbPath);
  assert.equal(result.status, 3);
  assert.match(result.stderr, /다른 세계의 저장소입니다/);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
  assert.equal(result.stdout, "");
});
