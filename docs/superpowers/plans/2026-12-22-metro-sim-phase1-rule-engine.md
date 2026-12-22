# metro-sim 1단계: 규칙 엔진 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** LLM 없이 환승역 5개, 3,000명의 세계가 틱 단위로 흐르고, 모든 변화가 사건 원장에 남으며, 같은 시드로 같은 결과가 나오는 규칙 엔진을 만든다.

**Architecture:** 세계 상태는 메모리에 둔다. 주민은 typed array 묶음(struct of arrays)이다. `tick(world)`가 상태를 한 틱 전진시키고 그 틱의 사건 목록을 돌려준다. `Simulation`이 틱 하나를 SQLite 트랜잭션 하나로 저장하고, 게임 하루마다 스냅샷을 남긴다. 난수는 시드 고정 PRNG 하나만 쓴다.

**Tech Stack:** Node.js 22 (`node:sqlite` 내장), TypeScript 5.9, ESM, `tsx --test`(node:test). 런타임 의존성 없음.

**Spec:** `metro-sim/docs/superpowers/specs/2026-12-22-metro-sim-design.md` (12절 1단계 행, 5.1~5.3, 5.6, 5.8, 6절, 11절)

## Global Constraints

- 모든 파일은 `metro-sim/` 아래에 둔다. 워크트리 루트의 기존 프로젝트(`src/`, `ui/`, `package.json` 등)는 읽지도 고치지도 않는다.
- `metro-sim/docs/` 아래 기존 파일은 고치지 않는다.
- 런타임 의존성을 추가하지 않는다. devDependencies는 `typescript`, `tsx`, `@types/node`뿐이다.
- 커밋하지 않는다. 사용자가 커밋을 요청하지 않았다. 각 카드의 마지막 단계는 커밋 대신 전체 테스트 통과 확인이다.
- `Math.random()`, `Date.now()`를 엔진 코드에서 쓰지 않는다. 난수는 `world.rng`만 쓴다.
- 물자 수량은 모두 정수다. 부동소수 재고를 만들지 않는다.
- 역 목록과 수는 `data/world.json`에서 읽는다. 코드에 역 이름이나 역 수를 박지 않는다(테스트는 예외).
- 한 틱 = 게임 1시간. `TICKS_PER_DAY = 24`, `DAYS_PER_YEAR = 360`.
- 이 단계에는 LLM, 화면, 바코드, 파벌, 소집단, 관측 기록이 없다. 만들지 않는다.
- `test.skip`, `test.only`, TODO 주석, 빈 구현을 남기지 않는다.
- 코드 주석과 테스트 이름은 한국어로 쓴다.

## Review Focus

1. **인구가 0인 역**: 주민이 모두 떠나거나 죽은 역에서도 틱이 오류 없이 돌고, 생산은 계속되며 소비는 0이다. (카드 3)
2. **출생으로 주민 배열이 처음 용량을 넘는 경우**: `Residents.add`가 배열을 키우고 기존 값이 보존된다. (카드 2)
3. **갈 곳이 없는 이주자**: 이웃 역이 없거나 모든 이웃이 더 나쁘면 떠나지 않는다. 오류가 나지 않는다. (카드 5)
4. **틱 중간에 죽은 프로세스**: 저장되지 않은 틱은 흔적이 없고, 다시 열면 마지막으로 저장된 틱 다음부터 이어 가며 사건이 중복되지 않는다. (카드 7)
5. **다른 시드나 다른 세계 데이터로 만든 DB를 여는 경우**: `Simulation.open`이 조용히 이어 가지 않고 오류를 던진다. (카드 7)

---

## 파일 구조

```
metro-sim/
  package.json            스크립트: test, sim
  tsconfig.json
  data/world.json         역 5개, 구간, 초기 인구
  src/config.ts           상수 전부
  src/rng.ts              시드 PRNG
  src/residents.ts        주민 typed array 묶음
  src/world.ts            타입, 세계 생성
  src/rules/economy.ts    생산, 배급, 소비
  src/rules/health.ts     갈증, 허기, 건강, 사망
  src/rules/demography.ts 나이, 노화 사망, 출생
  src/rules/movement.ts   출발, 도착
  src/scenario.ts         예약된 세계 사건(시설 고장)
  src/engine.ts           tick 순서
  src/snapshot.ts         상태 직렬화
  src/store.ts            SQLite 저장소
  src/simulation.ts       엔진 + 저장소, 재개
  src/audit.ts            원장 대조
  src/cli.ts              명령행 실행
  tests/*.test.ts
```

공통 타입(카드 2에서 `src/world.ts`에 정의하고 모든 카드가 쓴다):

```ts
export type ResourceKind = "water" | "food";
export type DeathCause = "age" | "thirst" | "hunger";
export type SimEventType = "stock" | "birth" | "death" | "depart" | "arrive" | "facility";
export interface SimEvent {
  tick: number;
  type: SimEventType;
  station: string | null;   // 역 id
  resident: number | null;  // 주민 번호
  data: Record<string, unknown>;
}
export interface Station {
  id: string; name: string; lines: number[];
  water: number; food: number;                    // 현재 재고
  waterPerTick: number; foodPerTick: number;      // 고장 없을 때 틱당 생산
  waterFactorPct: number; foodFactorPct: number;  // 시설 가동률 0..100
  storageWater: number; storageFood: number;      // 저장 한도
}
export interface Edge { a: string; b: string; hours: number; }
export interface ScenarioEvent { tick: number; station: string; resource: ResourceKind; factorPct: number; }
export interface World {
  tick: number;            // 지금까지 끝난 틱 수. 처음은 0
  seed: number;
  rng: Rng;
  stations: Station[];
  edges: Edge[];
  residents: Residents;
  scenario: ScenarioEvent[];
}
```

---

### Task 1: 프로젝트 뼈대와 시드 난수

**Files:**
- Create: `metro-sim/package.json`, `metro-sim/tsconfig.json`, `metro-sim/.gitignore`, `metro-sim/src/rng.ts`, `metro-sim/src/config.ts`
- Test: `metro-sim/tests/rng.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/rng.ts
  export interface Rng {
    next(): number;              // [0, 1)
    int(n: number): number;      // 0..n-1 정수. n <= 0 이면 RangeError
    chance(p: number): boolean;  // p 확률로 true. p<=0 은 난수를 뽑지 않고 false, p>=1 은 뽑지 않고 true
    state(): number;             // 지금 내부 상태(uint32)
  }
  export function createRng(seed: number): Rng;      // mulberry32
  export function rngFromState(state: number): Rng;
  ```
  ```ts
  // src/config.ts
  export const TICKS_PER_DAY = 24;
  export const DAYS_PER_YEAR = 360;
  export const WATER_NEED_PER_TICK = 4;   // 1인 1틱
  export const FOOD_NEED_PER_TICK = 2;
  export const PRODUCTION_MARGIN_PCT = 105;  // 초기 생산 = 초기 수요의 105%
  export const INITIAL_STOCK_DAYS = 7;
  export const STORAGE_DAYS = 14;
  ```

- [ ] **Step 1: 뼈대 작성**

`package.json`: `"name": "metro-sim"`, `"private": true`, `"type": "module"`, `"engines": {"node": ">=22.13"}`, scripts `"test": "tsx --test tests/*.test.ts"`, `"sim": "tsx src/cli.ts"`, `"typecheck": "tsc --noEmit"`. devDependencies `typescript ^5.9.0`, `tsx ^4.20.0`, `@types/node ^22.0.0`.
`tsconfig.json`: `target ES2022`, `module NodeNext`, `moduleResolution NodeNext`, `strict true`, `noEmit true`, `skipLibCheck true`, `include ["src", "tests"]`.
`.gitignore`: `node_modules/`, `*.sqlite`, `*.sqlite-*`.
`metro-sim/`에서 `npm install`을 실행한다.

- [ ] **Step 2: 실패하는 테스트 작성** (`tests/rng.test.ts`)

```ts
test("같은 시드는 같은 수열을 낸다", () => {
  const a = createRng(42), b = createRng(42);
  for (let i = 0; i < 1000; i++) assert.equal(a.next(), b.next());
});
test("다른 시드는 다른 수열을 낸다", () => {
  assert.notEqual(createRng(1).next(), createRng(2).next());
});
test("next 는 0 이상 1 미만이다", () => {
  const r = createRng(7);
  for (let i = 0; i < 10000; i++) { const x = r.next(); assert.ok(x >= 0 && x < 1); }
});
test("int 는 0..n-1 을 고르게 낸다", () => {
  const r = createRng(3), hits = new Array(5).fill(0);
  for (let i = 0; i < 50000; i++) hits[r.int(5)]++;
  for (const h of hits) assert.ok(h > 9000 && h < 11000);
  assert.throws(() => r.int(0), RangeError);
});
test("상태를 저장했다가 되살리면 이어지는 수열이 같다", () => {
  const a = createRng(9); for (let i = 0; i < 17; i++) a.next();
  const b = rngFromState(a.state());
  for (let i = 0; i < 100; i++) assert.equal(a.next(), b.next());
});
test("chance(0) 과 chance(1) 은 난수를 소모하지 않는다", () => {
  const a = createRng(5), s = a.state();
  assert.equal(a.chance(0), false); assert.equal(a.chance(1), true);
  assert.equal(a.state(), s);
});
```

- [ ] **Step 3: 실패 확인** — `cd metro-sim && npm test` → `rng.ts`가 없어 실패한다.
- [ ] **Step 4: `src/rng.ts`와 `src/config.ts` 구현** — mulberry32. 상태는 uint32 하나다.
- [ ] **Step 5: 통과 확인** — `npm test`와 `npm run typecheck`가 모두 통과한다.

---

### Task 2: 세계 데이터, 주민, 세계 생성

**Files:**
- Create: `metro-sim/data/world.json`, `metro-sim/src/residents.ts`, `metro-sim/src/world.ts`
- Test: `metro-sim/tests/world.test.ts`

**Interfaces:**
- Consumes: `createRng`, `Rng`, `src/config.ts` 상수
- Produces:
  ```ts
  // src/residents.ts
  export const TRAVELLING = -1;
  export interface NewResident { station: number; ageDays: number; female: boolean; }
  export class Residents {
    count: number;            // 지금까지 만든 주민 수(죽은 사람 포함). 번호는 0..count-1 이고 재사용하지 않는다
    alive: Uint8Array;
    station: Int16Array;      // 역 인덱스. 이동 중이면 TRAVELLING
    origin: Int16Array;       // 이동 중일 때 떠난 역 인덱스
    dest: Int16Array;         // 이동 중일 때 목적지 역 인덱스
    arriveTick: Int32Array;
    ageDays: Int32Array;
    female: Uint8Array;
    health: Uint8Array;       // 0..100
    thirst: Uint16Array;      // 물 부족 누적량. 한 틱에 (100 - 배급률%) 만큼 는다. 65535 에서 멈춘다
    hunger: Uint16Array;      // 식량 부족 누적량. 같은 방식
    constructor(capacity: number);
    add(r: NewResident): number;                 // 새 번호를 돌려준다. 용량이 차면 2배로 키운다
    aliveCountAt(stationIndex: number): number;  // 그 역에 있는 살아 있는 사람 수(이동 중 제외)
    aliveTotal(): number;                        // 이동 중 포함
  }
  ```
  ```ts
  // src/world.ts — 위 "공통 타입" 전부, 그리고
  export interface WorldData {
    stations: { id: string; name: string; lines: number[]; population: number }[];
    edges: Edge[];
  }
  export function loadWorldData(path: string): WorldData;   // 검증 실패 시 Error
  export function createWorld(data: WorldData, seed: number, scenario?: ScenarioEvent[]): World;
  export function stationIndex(world: World, id: string): number;   // 없으면 Error
  export function neighbors(world: World, stationIdx: number): { index: number; hours: number }[];
  ```

`data/world.json` 내용(값 그대로):

| id | name | lines | population |
| --- | --- | --- | ---: |
| `seoul-station` | 서울역 | [1, 4] | 900 |
| `city-hall` | 시청 | [1, 2] | 700 |
| `chungjeongno` | 충정로 | [2, 5] | 400 |
| `jongno3ga` | 종로3가 | [1, 3, 5] | 600 |
| `euljiro3ga` | 을지로3가 | [2, 3] | 400 |

구간(`a`, `b`, `hours`): `seoul-station`–`city-hall` 1, `city-hall`–`chungjeongno` 1, `city-hall`–`jongno3ga` 2, `city-hall`–`euljiro3ga` 2, `jongno3ga`–`euljiro3ga` 1.

`createWorld` 규칙:
- 주민은 역 순서대로, 역마다 `population`명을 만든다. 나이는 0~64세 균등(`rng.int(65 * DAYS_PER_YEAR)`), 성별은 `rng.chance(0.5)`, 건강 100, 갈증·허기 0.
- 역마다 `waterPerTick = ceil(population * WATER_NEED_PER_TICK * PRODUCTION_MARGIN_PCT / 100)`, 식량도 같은 식.
- 초기 재고 = `population * 필요량 * TICKS_PER_DAY * INITIAL_STOCK_DAYS`. 저장 한도 = 같은 식에 `STORAGE_DAYS`.
- 가동률은 둘 다 100. `world.tick = 0`.
- `loadWorldData`는 역 id 중복, 구간이 모르는 역을 가리킴, `hours < 1`, `population < 0`을 오류로 본다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/world.test.ts`)

```ts
const data = loadWorldData(new URL("../data/world.json", import.meta.url).pathname);
test("세계 데이터에는 역 5개와 3000명이 있다", () => {
  assert.equal(data.stations.length, 5);
  assert.equal(data.stations.reduce((n, s) => n + s.population, 0), 3000);
});
test("같은 시드로 만든 세계는 주민이 같다", () => {
  const a = createWorld(data, 1), b = createWorld(data, 1);
  assert.deepEqual(a.residents.ageDays.slice(0, 3000), b.residents.ageDays.slice(0, 3000));
  assert.deepEqual(a.residents.female.slice(0, 3000), b.residents.female.slice(0, 3000));
});
test("역별 인구와 재고가 규칙대로 잡힌다", () => {
  const w = createWorld(data, 1), i = stationIndex(w, "city-hall"), s = w.stations[i];
  assert.equal(w.residents.aliveCountAt(i), 700);
  assert.equal(s.waterPerTick, 2940);   // ceil(700*4*1.05)
  assert.equal(s.foodPerTick, 1470);
  assert.equal(s.water, 700 * 4 * 24 * 7);
  assert.equal(s.storageWater, 700 * 4 * 24 * 14);
  assert.equal(w.residents.aliveTotal(), 3000);
});
test("이웃 역을 양방향으로 찾는다", () => {
  const w = createWorld(data, 1);
  const n = neighbors(w, stationIndex(w, "city-hall")).map((x) => w.stations[x.index].id).sort();
  assert.deepEqual(n, ["chungjeongno", "euljiro3ga", "jongno3ga", "seoul-station"]);
});
test("주민 배열은 용량을 넘어도 자라고 기존 값을 지킨다", () => {
  const r = new Residents(2);
  r.add({ station: 0, ageDays: 10, female: true });
  r.add({ station: 1, ageDays: 20, female: false });
  const id = r.add({ station: 1, ageDays: 30, female: true });
  assert.equal(id, 2); assert.equal(r.count, 3);
  assert.equal(r.ageDays[0], 10); assert.equal(r.station[1], 1); assert.equal(r.health[2], 100);
  assert.equal(r.aliveCountAt(1), 2);
});
test("잘못된 세계 데이터는 거부한다", () => {
  // 임시 파일로 각각 검사: 역 id 중복, 구간이 없는 역을 가리킴, hours 0
});
```
마지막 테스트는 `fs.mkdtempSync`로 임시 JSON 세 개를 쓰고 각각 `assert.throws(() => loadWorldData(p))`를 확인한다.

- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: `data/world.json`, `src/residents.ts`, `src/world.ts` 구현**
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck`

---

### Task 3: 생산, 배급, 소비

**Files:**
- Create: `metro-sim/src/rules/economy.ts`
- Test: `metro-sim/tests/economy.test.ts`

**Interfaces:**
- Consumes: `World`, `SimEvent`, `Residents`, config 상수
- Produces:
  ```ts
  // src/rules/economy.ts
  // src/config.ts 에 추가
  export const RELIEF_PER_TICK = 200;   // 배급률 100% 인 틱에 thirst/hunger 가 줄어드는 양
  ```
  ```ts
  // 모든 역의 생산과 배급을 처리하고 역마다 stock 사건 하나를 돌려준다.
  export function runEconomy(world: World): SimEvent[];
  ```

규칙(물과 식량에 똑같이 적용한다. 아래는 물 기준):
1. 생산: `produced = floor(perTick * factorPct / 100)`을 재고에 더한다.
2. 배급: 그 역에 있는 살아 있는 주민 수를 `n`이라 하면 수요는 `n * WATER_NEED_PER_TICK`이다. `consumed = min(재고, 수요)`를 재고에서 뺀다. 모자라면 모두가 똑같이 덜 받는다.
3. 배급률: `rationPct = 수요 === 0 ? 100 : floor(100 * consumed / 수요)`.
4. 그 역의 주민마다 `rationPct === 100`이면 `thirst = max(0, thirst - RELIEF_PER_TICK)`, 아니면 `thirst = min(65535, thirst + (100 - rationPct))`.
5. 저장 한도: 배급 뒤 재고가 `storageWater`를 넘으면 넘는 양을 버린다(`wasted`).
6. 이동 중인 주민은 배급을 받지 못한다. thirst와 hunger가 100씩 는다(65535에서 멈춤).
7. stock 사건의 `data`: `{ water: { produced, consumed, wasted }, food: { produced, consumed, wasted }, rationPct: { water, food }, present: n }`. `station`은 역 id, `resident`는 `null`, `tick`은 `world.tick + 1`.
8. 난수를 쓰지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/economy.test.ts`)

```ts
test("평상시에는 모두가 받고 재고가 생산-소비만큼 변한다", () => {
  const w = createWorld(data, 1), i = stationIndex(w, "city-hall"), before = w.stations[i].water;
  const ev = runEconomy(w).find((e) => e.station === "city-hall")!;
  assert.equal(w.stations[i].water, before + 2940 - 2800);
  assert.deepEqual((ev.data as any).water, { produced: 2940, consumed: 2800, wasted: 0 });
  assert.equal((ev.data as any).rationPct.water, 100);
});
test("재고가 모자라면 모두가 똑같이 덜 받고 갈증이 부족한 비율만큼 는다", () => {
  const w = createWorld(data, 1), i = stationIndex(w, "city-hall"), s = w.stations[i];
  s.waterFactorPct = 0; s.water = 400;   // 수요 2800 의 14%
  const ev = runEconomy(w).find((e) => e.station === "city-hall")!;
  assert.equal(s.water, 0);
  assert.equal((ev.data as any).water.consumed, 400);
  assert.equal((ev.data as any).rationPct.water, 14);
  for (let r = 0; r < w.residents.count; r++) if (w.residents.station[r] === i) assert.equal(w.residents.thirst[r], 86);
});
test("배급이 충분한 틱에는 갈증이 200씩 줄고 0 밑으로 내려가지 않는다", () => {
  const w = createWorld(data, 1); w.residents.thirst[0] = 500; w.residents.thirst[1] = 100;
  runEconomy(w);
  assert.equal(w.residents.thirst[0], 300); assert.equal(w.residents.thirst[1], 0);
});
test("갈증은 65535 에서 멈춘다", () => {
  const w = createWorld(data, 1), s = w.stations[w.residents.station[0]];
  s.waterFactorPct = 0; s.water = 0; w.residents.thirst[0] = 65500;
  runEconomy(w);
  assert.equal(w.residents.thirst[0], 65535);
});
test("저장 한도를 넘는 생산은 버려지고 기록된다", () => {
  const w = createWorld(data, 1), s = w.stations[stationIndex(w, "city-hall")];
  s.water = s.storageWater;
  const ev = runEconomy(w).find((e) => e.station === "city-hall")!;
  assert.equal((ev.data as any).water.wasted, 140);
  assert.equal(s.water, s.storageWater);
});
test("가동률 30% 면 생산이 30% 로 준다", () => {
  const w = createWorld(data, 1), s = w.stations[stationIndex(w, "city-hall")];
  s.waterFactorPct = 30;
  const ev = runEconomy(w).find((e) => e.station === "city-hall")!;
  assert.equal((ev.data as any).water.produced, 882);
});
test("사람이 없는 역도 오류 없이 생산만 한다", () => {
  const w = createWorld(data, 1), i = stationIndex(w, "chungjeongno");
  for (let r = 0; r < w.residents.count; r++) if (w.residents.station[r] === i) w.residents.alive[r] = 0;
  const ev = runEconomy(w).find((e) => e.station === "chungjeongno")!;
  assert.equal((ev.data as any).present, 0);
  assert.equal((ev.data as any).water.consumed, 0);
});
test("이동 중인 주민은 배급을 받지 못한다", () => {
  const w = createWorld(data, 1); w.residents.station[0] = TRAVELLING;
  runEconomy(w);
  assert.equal(w.residents.thirst[0], 100); assert.equal(w.residents.hunger[0], 100);
});
```

- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: `src/rules/economy.ts` 구현**
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck`

---

### Task 4: 건강, 사망, 노화, 출생

**Files:**
- Create: `metro-sim/src/rules/health.ts`, `metro-sim/src/rules/demography.ts`
- Modify: `metro-sim/src/config.ts` (상수 추가)
- Test: `metro-sim/tests/health.test.ts`, `metro-sim/tests/demography.test.ts`

**Interfaces:**
- Consumes: `World`, `SimEvent`, `Residents`, `Rng`
- Produces:
  ```ts
  // src/config.ts 에 추가
  export const THIRST_HARM_AT = 7200;    // 물을 전혀 못 받은 채 72틱(3일)에 해당하는 누적량. 이 이상이면 건강이 깎인다
  export const THIRST_HARM_PER_TICK = 2;
  export const HUNGER_HARM_AT = 24000;   // 식량을 전혀 못 받은 채 240틱(10일)
  export const HUNGER_HARM_PER_TICK = 1;
  export const FERTILE_MIN_YEARS = 18;
  export const FERTILE_MAX_YEARS = 40;
  export const BIRTH_CHANCE_PER_DAY = 0.00035;   // 가임 여성 1인 1일. 카드 8의 360일 시험에 맞춰 조정할 수 있다
  export const MORTALITY_BASE_PER_DAY = 0.000001;
  export const MORTALITY_AGE_FACTOR = 0.09;      // 하루 사망 확률 = min(1, BASE * exp(FACTOR * 나이(년)))
  ```
  ```ts
  // src/rules/health.ts — 매 틱. 갈증·허기로 건강을 깎고, 건강 0 이면 죽인다. death 사건을 돌려준다.
  export function runHealth(world: World): SimEvent[];
  // src/rules/demography.ts — 하루의 마지막 틱에만 호출한다. 나이 +1일, 노화 사망, 출생.
  export function runDemography(world: World): SimEvent[];
  export function killResident(world: World, id: number, cause: DeathCause): SimEvent;  // alive=0 으로 만들고 death 사건을 만든다
  ```

규칙:
- `runHealth`: 살아 있는 주민마다(이동 중 포함) `thirst >= THIRST_HARM_AT`이면 건강 −2, `hunger >= HUNGER_HARM_AT`이면 건강 −1. 둘 다 아니고 `world.tick % 24 === 0`이면 건강 +1(최대 100). 건강이 0이 되면 사망. 원인은 이 틱에 갈증으로 깎였으면 `thirst`, 아니면 `hunger`.
- death 사건: `station`은 죽은 곳의 역 id(이동 중이면 `null`), `resident`는 번호, `data`는 `{ cause, ageDays }`.
- `runDemography`: 주민 번호 오름차순으로 한 번 돈다. 살아 있으면 `ageDays += 1`. 그 뒤 `rng.chance(사망 확률)`이면 `age`로 사망. 살아남았고 여성이고 나이가 18세 이상 40세 이하이고 이동 중이 아니면 `rng.chance(BIRTH_CHANCE_PER_DAY)`로 출생. 아기는 어머니의 역에 `ageDays 0`, 성별 `rng.chance(0.5)`로 추가한다.
- 이번 호출에서 태어난 아기는 이번 호출의 순회 대상이 아니다(시작할 때의 `count`까지만 돈다).
- birth 사건: `station`은 역 id, `resident`는 아기 번호, `data`는 `{ mother, female }`.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/health.test.ts`:
```ts
test("갈증이 7200 미만이면 건강이 깎이지 않는다", () => { /* thirst[0]=7199 → runHealth → health[0]===100 */ });
test("갈증이 7200 이상이면 틱마다 건강이 2씩 깎인다", () => { /* thirst[0]=7200 → health[0]===98 */ });
test("건강이 0이 되면 죽고 death 사건이 남는다", () => {
  const w = createWorld(data, 1); w.residents.thirst[0] = 9000; w.residents.health[0] = 2;
  const ev = runHealth(w);
  assert.equal(w.residents.alive[0], 0);
  assert.deepEqual(ev.map((e) => [e.type, e.resident, (e.data as any).cause]), [["death", 0, "thirst"]]);
});
test("허기만으로 죽으면 원인은 hunger 다", () => { /* hunger[0]=24000, health[0]=1 */ });
test("죽은 사람은 다시 처리하지 않는다", () => { /* 한 번 더 runHealth → 사건 0개 */ });
test("굶지도 목마르지도 않으면 하루에 한 번 건강이 1 회복된다", () => { /* health[0]=50, tick=24 → 51; tick=25 → 그대로 */ });
```
`tests/demography.test.ts`:
```ts
test("하루가 지나면 살아 있는 사람의 나이가 하루 는다", () => { /* ageDays[0] 이전값+1 */ });
test("아주 늙은 사람은 반드시 죽는다", () => {
  const w = createWorld(data, 1); w.residents.ageDays[0] = 200 * 360;
  const ev = runDemography(w);
  assert.equal(w.residents.alive[0], 0);
  assert.ok(ev.some((e) => e.type === "death" && e.resident === 0 && (e.data as any).cause === "age"));
});
test("출생은 어머니의 역에 주민을 더하고 birth 사건을 남긴다", () => {
  // 360일을 돌려 birth 사건이 1개 이상 나오고, 각 사건의 아기가 alive 이며 어머니와 같은 역에 있음을 확인
});
test("이동 중인 여성과 가임 연령 밖의 여성은 낳지 않는다", () => {
  // 모든 주민을 TRAVELLING 또는 10세로 만들고 360일 → birth 사건 0개
});
test("같은 시드면 출생과 사망이 같다", () => { /* 두 세계에서 30일치 사건 JSON 이 같다 */ });
```
주석으로 적은 본문은 모두 실제 assert로 채운다.

- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: `health.ts`, `demography.ts` 구현, `config.ts`에 상수 추가**
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck`

---

### Task 5: 이동

**Files:**
- Create: `metro-sim/src/rules/movement.ts`
- Modify: `metro-sim/src/config.ts`
- Test: `metro-sim/tests/movement.test.ts`

**Interfaces:**
- Consumes: `World`, `SimEvent`, `neighbors`, `Residents`, `TRAVELLING`
- Produces:
  ```ts
  // src/config.ts 에 추가
  export const LEAVE_THIRST_AT = 4800;    // 물을 전혀 못 받은 채 2일
  export const LEAVE_HUNGER_AT = 12000;   // 식량을 전혀 못 받은 채 5일
  export const LEAVE_CHANCE_PER_TICK = 0.05;
  ```
  ```ts
  // src/rules/movement.ts
  export function runArrivals(world: World): SimEvent[];    // arriveTick <= world.tick + 1 인 이동자를 목적지에 넣는다
  export function runDepartures(world: World): SimEvent[];  // 굶주리거나 목마른 주민이 더 나은 이웃 역으로 떠난다
  export function waterDaysLeft(world: World, stationIdx: number): number;  // 재고 / (그 역 인구 * 하루 필요량). 인구 0 이면 Infinity
  ```

규칙:
- 떠날 자격: 역에 있고 살아 있고 `thirst >= LEAVE_THIRST_AT` 또는 `hunger >= LEAVE_HUNGER_AT`.
- 목적지: 이웃 역 가운데 `waterDaysLeft`가 가장 큰 곳. 같으면 역 인덱스가 작은 곳. 그 값이 지금 역의 `waterDaysLeft`보다 크지 않으면 떠나지 않는다. 이웃이 없어도 떠나지 않는다.
- 자격이 있고 목적지가 있으면 `rng.chance(LEAVE_CHANCE_PER_TICK)`로 떠난다. 주민 번호 오름차순으로 판정한다.
- 떠나면 `station = TRAVELLING`, `origin`, `dest`, `arriveTick = world.tick + 1 + hours`. 이번 틱 번호가 `world.tick + 1`이기 때문이다.
- depart 사건: `station`은 떠난 역 id, `data`는 `{ to, arriveTick }`. arrive 사건: `station`은 도착한 역 id, `data`는 `{ from }`. `from`과 `to`는 역 id다.
- 1단계의 이주자는 이웃 역의 재고를 그냥 안다. 정보 격리는 2단계에서 넣는다. 함수 머리 주석에 이 사실을 적는다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/movement.test.ts`)

```ts
test("목마르지 않은 주민은 떠나지 않는다", () => { /* runDepartures → 사건 0개 */ });
test("목마른 주민은 물 사정이 가장 나은 이웃으로 떠난다", () => {
  // 시청 재고 0, 시청 주민 전원 thirst=6000. 서울역 재고를 가장 넉넉하게 둔다.
  // 400틱 반복 호출(world.tick 을 직접 올림) → depart 사건이 있고 모든 to 가 "seoul-station"
});
test("모든 이웃이 더 나쁘면 떠나지 않는다", () => { /* 이웃 재고 전부 0, 시청 재고 1 → 사건 0개 */ });
test("이웃이 없는 역에서는 떠나지 않고 오류도 없다", () => { /* edges=[] 인 세계 */ });
test("이동자는 hours 뒤에 도착한다", () => {
  // 주민 0을 직접 이동 상태로 만든다: station=TRAVELLING, origin=city-hall, dest=jongno3ga, arriveTick=10.
  // world.tick=8 에서 runArrivals → 사건 0개. world.tick=9 에서 runArrivals → arrive 1개, station 이 jongno3ga, data.from 이 "city-hall"
});
test("떠날 때 도착 틱은 이번 틱에 구간 시간을 더한 값이다", () => {
  // world.tick=5, 시청 주민 전원 thirst=6000, 종로3가만 재고가 넉넉하다(2시간 구간).
  // runDepartures 를 사건이 나올 때까지 반복(world.tick 은 5 로 고정) → 모든 depart 의 data.arriveTick === 8
});
test("이동 중에 죽은 사람은 도착하지 않는다", () => { /* alive=0 → runArrivals 사건 0개 */ });
```
주석 본문은 실제 assert로 채운다.

- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: `movement.ts` 구현, `config.ts`에 상수 추가**
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck`

---

### Task 6: 틱 순서와 시설 고장 시나리오

**Files:**
- Create: `metro-sim/src/scenario.ts`, `metro-sim/src/engine.ts`
- Test: `metro-sim/tests/engine.test.ts`

**Interfaces:**
- Consumes: `runArrivals`, `runEconomy`, `runHealth`, `runDemography`, `runDepartures`
- Produces:
  ```ts
  // src/scenario.ts
  export const SCENARIOS: Record<string, ScenarioEvent[]>;
  //   none: []
  //   "water-crisis": [{ tick: 73, station: "city-hall", resource: "water", factorPct: 30 }]   // 4일차 첫 틱
  export function applyScenario(world: World): SimEvent[];   // tick === world.tick + 1 인 항목을 적용하고 facility 사건을 돌려준다
  // src/engine.ts
  export function tick(world: World): SimEvent[];   // 한 틱 전진. 끝나면 world.tick 이 1 는다
  ```

`tick`의 순서(설계 6절). 이번 틱 번호는 `t = world.tick + 1`이고 모든 사건의 `tick`은 `t`다.
1. `applyScenario`
2. `runArrivals`
3. `runEconomy`
4. `runHealth`
5. `t % 24 === 0`이면 `runDemography`
6. `runDepartures`
7. `world.tick = t`

facility 사건: `station`은 역 id, `data`는 `{ resource, factorPct }`. 시나리오가 모르는 역을 가리키면 `createWorld`가 아니라 `applyScenario`가 Error를 던진다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/engine.test.ts`)

```ts
test("틱을 돌리면 tick 이 1 늘고 역마다 stock 사건이 하나씩 나온다", () => {
  const w = createWorld(data, 1), ev = tick(w);
  assert.equal(w.tick, 1);
  assert.equal(ev.filter((e) => e.type === "stock").length, 5);
  assert.ok(ev.every((e) => e.tick === 1));
});
test("같은 시드로 720틱을 돌리면 사건 목록이 완전히 같다", () => {
  const run = () => { const w = createWorld(data, 7); const all = []; for (let i = 0; i < 720; i++) all.push(...tick(w)); return JSON.stringify(all); };
  assert.equal(run(), run());
});
test("위기가 없으면 30일 동안 갈증·허기 사망이 없다", () => {
  // 720틱. death 사건 중 cause 가 thirst 또는 hunger 인 것이 0개
});
test("물 위기 시나리오는 73번째 틱에 시청 물 가동률을 30으로 낮춘다", () => {
  const w = createWorld(data, 1, SCENARIOS["water-crisis"]);
  for (let i = 0; i < 72; i++) tick(w);
  assert.equal(w.stations[stationIndex(w, "city-hall")].waterFactorPct, 100);
  const ev = tick(w);
  assert.equal(w.stations[stationIndex(w, "city-hall")].waterFactorPct, 30);
  assert.equal(ev.filter((e) => e.type === "facility").length, 1);
});
test("물 위기에서는 30일 안에 시청에서 떠나는 사람이 생긴다", () => {
  // 720틱. station 이 "city-hall" 인 depart 사건이 1개 이상
});
test("모르는 역을 가리키는 시나리오는 오류를 낸다", () => {
  const w = createWorld(data, 1, [{ tick: 1, station: "nowhere", resource: "water", factorPct: 0 }]);
  assert.throws(() => tick(w));
});
```
주석 본문은 실제 assert로 채운다.

- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: `scenario.ts`, `engine.ts` 구현**
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck`

---

### Task 7: 저장소, 스냅샷, 재개

**Files:**
- Create: `metro-sim/src/snapshot.ts`, `metro-sim/src/store.ts`, `metro-sim/src/simulation.ts`
- Test: `metro-sim/tests/simulation.test.ts`

**Interfaces:**
- Consumes: `tick`, `createWorld`, `World`, `SimEvent`, `rngFromState`, `node:sqlite`의 `DatabaseSync`
- Produces:
  ```ts
  // src/snapshot.ts
  export function serializeWorld(world: World): Uint8Array;
  export function deserializeWorld(bytes: Uint8Array): World;   // rng 상태, 주민 배열, 역, 구간, 시나리오, tick, seed 를 모두 되살린다
  export function worldFingerprint(data: WorldData, seed: number, scenario: ScenarioEvent[]): string;  // 세 값의 정규 JSON 을 sha256 한 16진 문자열
  ```
  ```ts
  // src/store.ts
  export interface StoredEvent extends SimEvent { id: number; }
  export class Store {
    constructor(path: string);                 // ":memory:" 가능. 표가 없으면 만든다
    getMeta(key: string): string | null;
    setMeta(key: string, value: string): void;
    lastTick(): number;                        // 저장된 마지막 틱. 없으면 0
    commitTick(tick: number, events: SimEvent[], snapshot: Uint8Array | null): void;  // 트랜잭션 하나
    latestSnapshot(): { tick: number; bytes: Uint8Array } | null;
    snapshotAt(tick: number): Uint8Array | null;
    events(fromTick?: number, toTick?: number): StoredEvent[];   // tick, id 오름차순. 범위는 양끝 포함
    eventCountAt(tick: number): number;
    close(): void;
  }
  ```
  ```ts
  // src/simulation.ts
  export interface SimulationOptions { dbPath: string; data: WorldData; seed: number; scenario?: ScenarioEvent[]; }
  export class Simulation {
    readonly world: World;
    readonly store: Store;
    static open(opts: SimulationOptions): Simulation;   // 새 DB 면 초기화하고, 있는 DB 면 이어 간다
    step(): SimEvent[];                                 // 한 틱 돌리고 저장한다
    run(ticks: number): void;
    close(): void;
  }
  ```

표 구조:
- `meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)`
- `ticks(tick INTEGER PRIMARY KEY, event_count INTEGER NOT NULL)`
- `events(id INTEGER PRIMARY KEY AUTOINCREMENT, tick INTEGER NOT NULL, type TEXT NOT NULL, station TEXT, resident INTEGER, data TEXT NOT NULL)` + `tick` 인덱스
- `snapshots(tick INTEGER PRIMARY KEY, bytes BLOB NOT NULL)`

규칙:
- `commitTick`은 `BEGIN`…`COMMIT` 한 번에 `ticks` 행, 사건 전부, 스냅샷(있으면)을 쓴다. 중간에 예외가 나면 `ROLLBACK`하고 다시 던진다. `tick !== lastTick() + 1`이면 Error.
- 스냅샷은 틱 0(초기 상태)과 `tick % 24 === 0`인 틱에 저장한다.
- `Simulation.open`, 새 DB: `meta.fingerprint`를 쓰고 틱 0 스냅샷을 저장한다.
- `Simulation.open`, 있는 DB: `meta.fingerprint`가 `worldFingerprint(data, seed, scenario)`와 다르면 `Error("다른 세계의 저장소입니다")`를 던진다. 같으면 최신 스냅샷을 불러오고, 그 틱부터 `lastTick()`까지 `tick(world)`를 저장 없이 다시 돌린다. 다시 돌린 각 틱의 사건 수가 `eventCountAt`과 다르면 `Error("재생 결과가 저장된 원장과 다릅니다")`를 던진다.
- 다시 돌릴 때 사건을 새로 쓰지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/simulation.test.ts`)

```ts
test("직렬화했다가 되살린 세계는 이어서 돌려도 결과가 같다", () => {
  const a = createWorld(data, 3); for (let i = 0; i < 50; i++) tick(a);
  const b = deserializeWorld(serializeWorld(a));
  const ea = [], eb = [];
  for (let i = 0; i < 100; i++) { ea.push(...tick(a)); eb.push(...tick(b)); }
  assert.equal(JSON.stringify(ea), JSON.stringify(eb));
});
test("틱마다 사건이 저장되고 하루마다 스냅샷이 남는다", () => {
  const sim = Simulation.open({ dbPath: ":memory:", data, seed: 1 }); sim.run(48);
  assert.equal(sim.store.lastTick(), 48);
  assert.equal(sim.store.latestSnapshot()!.tick, 48);
  assert.ok(sim.store.snapshotAt(0)); assert.ok(sim.store.snapshotAt(24)); assert.equal(sim.store.snapshotAt(25), null);
  assert.equal(sim.store.events(1, 1).filter((e) => e.type === "stock").length, 5);
});
test("닫았다가 다시 열면 마지막 틱 다음부터 이어 가고 사건이 중복되지 않는다", () => {
  // 임시 파일 DB. 60틱 돌리고 닫는다 → 다시 열어 60틱 더 → 사건 전체가, 한 번에 120틱 돌린 것과 JSON 이 같다
});
test("스냅샷 사이에서 멈춰도 그대로 이어진다", () => {
  // 31틱에서 닫고(마지막 스냅샷은 24) 다시 열면 world.tick === 31 이고, 이어서 돌린 결과가 연속 실행과 같다
});
test("저장에 실패한 틱은 흔적이 없다", () => {
  // store.commitTick 에 data 가 순환 참조인 사건을 넣어 예외를 내게 한다 → lastTick 과 events 개수가 그대로다
});
test("틱 번호가 이어지지 않으면 저장을 거부한다", () => {
  const s = new Store(":memory:"); assert.throws(() => s.commitTick(5, [], null));
});
test("다른 시드로 만든 저장소는 열지 않는다", () => {
  // 임시 파일 DB 를 seed 1 로 만들고 닫은 뒤 seed 2 로 open → /다른 세계의 저장소/ 오류
});
test("다른 시나리오로 만든 저장소도 열지 않는다", () => { /* scenario none 으로 만들고 water-crisis 로 open */ });
```
주석 본문은 실제 assert로 채운다. 임시 파일은 `fs.mkdtempSync(path.join(os.tmpdir(), "metro-sim-"))` 아래에 만든다.

- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: `snapshot.ts`, `store.ts`, `simulation.ts` 구현** — 스냅샷 형식은 구현자가 정한다(JSON 머리 + typed array 바이트를 권한다). 주민 배열은 `count`까지만 저장한다.
- [ ] **Step 4: 통과 확인** — `npm test`, `npm run typecheck`. `node:sqlite`의 ExperimentalWarning은 무시해도 된다.

---

### Task 8: 원장 대조, 명령행, 1단계 통과 시험

**Files:**
- Create: `metro-sim/src/audit.ts`, `metro-sim/src/cli.ts`, `metro-sim/README.md`
- Modify: `metro-sim/src/config.ts` (360일 시험이 실패할 때만 `BIRTH_CHANCE_PER_DAY` 조정)
- Test: `metro-sim/tests/audit.test.ts`, `metro-sim/tests/acceptance.test.ts`

**Interfaces:**
- Consumes: `Simulation`, `Store`, `deserializeWorld`, `SCENARIOS`, `loadWorldData`
- Produces:
  ```ts
  // src/audit.ts
  export interface AuditResult { ok: boolean; mismatches: string[]; }
  // 틱 0 스냅샷에서 출발해 사건만으로 역별 인구, 이동 중 인원, 역별 물·식량 재고를 다시 셈하고 world 와 견준다.
  export function audit(store: Store, world: World): AuditResult;
  export interface Summary {
    tick: number; day: number; population: number; travelling: number;
    births: number; deaths: { age: number; thirst: number; hunger: number };
    departures: number;
    stations: { id: string; name: string; population: number; water: number; food: number; waterDaysLeft: number }[];
  }
  export function summarize(store: Store, world: World): Summary;
  ```
  명령행: `npm run sim -- --days <n> [--seed <n>] [--scenario none|water-crisis] [--db <path>] [--data <path>]`
  기본값: `--seed 1`, `--scenario none`, `--db :memory:`, `--data data/world.json`. `--days`는 필수다. 끝나면 `audit` 결과와 `Summary`를 JSON 한 덩어리로 표준 출력에 쓴다. `audit.ok`가 false면 종료 코드 1이다. 모르는 옵션, 모르는 시나리오, 숫자가 아닌 값은 사용법을 표준 오류에 쓰고 종료 코드 2다.

`audit` 계산:
- 인구: 역별 초기 인구 + birth − death(역이 있는 것) − depart + arrive. 이동 중 = depart − arrive − death(역이 `null`인 것).
- 재고: 초기 재고 + Σ(`produced` − `consumed` − `wasted`).
- 불일치마다 `"city-hall water: 원장 12345, 실제 12340"` 꼴의 문자열을 넣는다.

`README.md`: 설치(`npm install`), 시험(`npm test`), 실행 예 두 줄, 물 위기 시나리오 설명, 이 단계에 없는 것(LLM, 화면, 바코드) 세 줄. 그 이상 쓰지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/audit.test.ts`:
```ts
test("30일을 돌린 뒤 인구와 재고가 원장과 일치한다", () => {
  const sim = Simulation.open({ dbPath: ":memory:", data, seed: 1 }); sim.run(720);
  assert.deepEqual(audit(sim.store, sim.world), { ok: true, mismatches: [] });
});
test("물 위기 시나리오에서도 원장과 일치한다", () => { /* water-crisis, 720틱 */ });
test("재고가 원장과 어긋나면 그 역과 물자를 알려 준다", () => {
  const sim = Simulation.open({ dbPath: ":memory:", data, seed: 1 }); sim.run(24);
  sim.world.stations[1].water += 5;
  const r = audit(sim.store, sim.world);
  assert.equal(r.ok, false); assert.equal(r.mismatches.length, 1); assert.match(r.mismatches[0], /city-hall water/);
});
test("인구가 원장과 어긋나면 알려 준다", () => { /* 주민 한 명의 alive 를 0 으로 직접 바꾼다 → ok false */ });
```
`tests/acceptance.test.ts` (설계 12절 1단계 통과 기준):
```ts
test("사건이 없으면 30일 동안 인구와 재고가 유지된다", () => {
  const sim = Simulation.open({ dbPath: ":memory:", data, seed: 1 });
  const stock0 = sim.world.stations.map((s) => [s.water, s.food]);
  sim.run(720);
  const s = summarize(sim.store, sim.world);
  assert.ok(Math.abs(s.population - 3000) <= 90);            // ±3%
  assert.equal(s.deaths.thirst + s.deaths.hunger, 0);
  sim.world.stations.forEach((st, i) => { assert.ok(st.water >= stock0[i][0]); assert.ok(st.food >= stock0[i][1]); });
});
test("사건이 없으면 360일 뒤 인구가 처음의 ±10% 안에 있다", () => { /* 8640틱, 2700 <= population <= 3300 */ });
test("같은 시드로 30일을 두 번 돌리면 원장이 완전히 같다", () => {
  // 두 Simulation 의 store.events() 를 id 포함 JSON 으로 견준다. seed 1 과 seed 2 의 원장은 다르다
});
test("물 위기는 위기 없음과 다른 결과를 낸다", () => {
  // 같은 시드. 물 위기의 시청 인구가 위기 없음보다 적고, departures 가 더 많다
});
test("명령행은 요약 JSON 을 내고 원장이 맞으면 0 으로 끝난다", () => {
  // child_process.spawnSync("npx", ["tsx", "src/cli.ts", "--days", "2"], { cwd: metro-sim 루트 })
  // status 0, JSON.parse(stdout).audit.ok === true, .summary.tick === 48
});
test("명령행은 잘못된 옵션에 2 로 끝난다", () => { /* --days 없음, --scenario nope, --seed abc 각각 status 2 */ });
```
주석 본문은 실제 assert로 채운다.

- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: `audit.ts`, `cli.ts` 구현, `README.md` 작성**
- [ ] **Step 4: 360일 시험이 실패하면 `BIRTH_CHANCE_PER_DAY`만 조정** — 다른 상수와 시험의 허용 범위는 바꾸지 않는다. 바꾼 값과 이유를 `config.ts` 주석 한 줄로 남긴다.
- [ ] **Step 5: 통과 확인** — `npm test`, `npm run typecheck`
- [ ] **Step 6: 실제 실행 확인**

Run: `cd metro-sim && npm run sim -- --days 30 --scenario water-crisis`
Expected: `audit.ok`가 `true`이고 `summary.stations`의 `city-hall` 인구가 700보다 적다. 종료 코드 0.

---

## 이 계획에 없는 것

- 설계 12절 1단계의 "최종 규모에 더할 이웃 환승역 후보를 뽑는다"는 이 계획에 넣지 않았다. 역 데이터의 출처와 이용 조건을 먼저 확인해야 하고, 후보 목록은 사용자가 확정한다. 별도 작업으로 다룬다.
- 선행 실측, 2단계 이후는 각각 별도 계획으로 쓴다.
