import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { TRAVELLING } from "../src/residents.js";
import { runDemography } from "../src/rules/demography.js";
import { createWorld, loadWorldData } from "../src/world.js";

const data = loadWorldData(fileURLToPath(new URL("../data/world.json", import.meta.url)));

test("하루가 지나면 살아 있는 사람의 나이가 하루 는다", () => {
  const w = createWorld(data, 1);
  const r = w.residents;
  w.tick = 23;
  r.alive[1] = 0;
  r.station[2] = TRAVELLING;
  const [first, dead, travelling] = r.ageDays;
  runDemography(w);
  assert.equal(r.ageDays[0], first + 1);
  assert.equal(r.ageDays[1], dead);
  assert.equal(r.ageDays[2], travelling + 1);
});

test("아주 늙은 사람은 반드시 죽는다", () => {
  const w = createWorld(data, 1);
  w.tick = 23;
  w.residents.ageDays[0] = 200 * 360;
  const events = runDemography(w);
  assert.equal(w.residents.alive[0], 0);
  assert.deepEqual(events.find((e) => e.resident === 0), {
    tick: 24, type: "death", station: "seoul-station", resident: 0,
    data: { cause: "age", ageDays: 72001 },
  });
});

test("출생은 어머니의 역에 주민을 더하고 birth 사건을 남긴다", () => {
  const w = createWorld(data, 1);
  const r = w.residents;
  let births = 0;
  for (let day = 1; day <= 360; day++) {
    w.tick = day * 24 - 1;
    const before = r.count;
    const events = runDemography(w).filter((e) => e.type === "birth");
    assert.equal(r.count, before + events.length);
    for (const [index, ev] of events.entries()) {
      const baby = before + index;
      const { mother, female } = ev.data;
      assert.ok(typeof mother === "number" && mother < before);
      assert.equal(r.female[mother], 1);
      assert.equal(ev.tick, day * 24);
      assert.equal(ev.resident, baby);
      assert.equal(ev.station, w.stations[r.station[mother]].id);
      assert.equal(r.alive[baby], 1);
      assert.equal(r.station[baby], r.station[mother]);
      assert.equal(r.ageDays[baby], 0);
      assert.equal(female, Boolean(r.female[baby]));
    }
    births += events.length;
  }
  assert.ok(births > 0);
});

test("이동 중인 여성과 가임 연령 밖의 여성은 낳지 않는다", () => {
  const w = createWorld(data, 1);
  const r = w.residents;
  r.female.fill(1);
  for (let id = 0; id < r.count; id++) {
    if (id % 2 === 0) {
      r.station[id] = TRAVELLING;
      r.ageDays[id] = 25 * 360;
    } else {
      r.ageDays[id] = 10 * 360;
    }
  }
  for (let day = 1; day <= 360; day++) {
    w.tick = day * 24 - 1;
    assert.deepEqual(runDemography(w).filter((e) => e.type === "birth"), []);
  }
});

test("나이를 더한 뒤 18세와 40세 생일에는 출생이 가능하고 41세 생일에는 불가능하다", () => {
  const single = { stations: [{ ...data.stations[0], population: 1 }], edges: [] };
  // 시드 75에서는 첫날 사망 판정을 통과하고 출생 판정 난수가 0.00035보다 작다.
  for (const years of [18, 40, 41]) {
    const w = createWorld(single, 75);
    w.tick = 23;
    w.residents.female[0] = 1;
    w.residents.ageDays[0] = years * 360 - 1;
    const events = runDemography(w);
    assert.deepEqual(events, years === 41 ? [] : [{
      tick: 24, type: "birth", station: "seoul-station", resident: 1,
      data: { mother: 0, female: true },
    }]);
  }
});

test("같은 시드면 출생과 사망이 같다", () => {
  function runMonth() {
    const w = createWorld(data, 1);
    w.residents.ageDays[0] = 200 * 360;
    const events = [];
    for (let day = 1; day <= 30; day++) {
      w.tick = day * 24 - 1;
      events.push(...runDemography(w));
    }
    assert.ok(events.some((e) => e.type === "birth"));
    assert.ok(events.some((e) => e.type === "death"));
    return JSON.stringify(events);
  }
  assert.equal(runMonth(), runMonth());
});
