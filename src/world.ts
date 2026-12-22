import { readFileSync } from "node:fs";
import {
  DAYS_PER_YEAR,
  FOOD_NEED_PER_TICK,
  INITIAL_STOCK_DAYS,
  PRODUCTION_MARGIN_PCT,
  STORAGE_DAYS,
  TICKS_PER_DAY,
  WATER_NEED_PER_TICK,
} from "./config.js";
import { Residents } from "./residents.js";
import { createRng, type Rng } from "./rng.js";

export type ResourceKind = "water" | "food";
export type DeathCause = "age" | "thirst" | "hunger";
export type SimEventType = "stock" | "birth" | "death" | "depart" | "arrive" | "facility";

export interface SimEvent {
  tick: number;
  type: SimEventType;
  station: string | null;
  resident: number | null;
  data: Record<string, unknown>;
}

export interface Station {
  id: string;
  name: string;
  lines: number[];
  water: number;
  food: number;
  waterPerTick: number;
  foodPerTick: number;
  waterFactorPct: number;
  foodFactorPct: number;
  storageWater: number;
  storageFood: number;
}

export interface Edge {
  a: string;
  b: string;
  hours: number;
}

export interface ScenarioEvent {
  tick: number;
  station: string;
  resource: ResourceKind;
  factorPct: number;
}

export interface World {
  tick: number;
  seed: number;
  rng: Rng;
  stations: Station[];
  edges: Edge[];
  residents: Residents;
  scenario: ScenarioEvent[];
}

export interface WorldData {
  stations: { id: string; name: string; lines: number[]; population: number }[];
  edges: Edge[];
}

export function loadWorldData(path: string): WorldData {
  const data: WorldData = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(data?.stations) || !Array.isArray(data.edges)) {
    throw new Error("역과 구간 목록이 필요합니다");
  }

  const ids = new Set<string>();
  for (const { id, name, lines, population } of data.stations) {
    if (typeof id !== "string" || typeof name !== "string" ||
        !Array.isArray(lines) || !lines.every(Number.isFinite)) {
      throw new Error("역 정보의 형식이 잘못되었습니다");
    }
    if (ids.has(id)) throw new Error(`역 id가 중복됩니다 (${id})`);
    if (!Number.isSafeInteger(population) || population < 0) {
      throw new Error(`역 인구는 0 이상의 정수여야 합니다 (${id})`);
    }
    ids.add(id);
  }

  for (const { a, b, hours } of data.edges) {
    if (!ids.has(a) || !ids.has(b)) throw new Error(`알 수 없는 역을 잇는 구간입니다 (${a}, ${b})`);
    if (!Number.isSafeInteger(hours) || hours < 1) {
      throw new Error(`구간 이동 시간은 1 이상의 정수여야 합니다 (${a}, ${b})`);
    }
  }
  return data;
}

function createStation({ id, name, lines, population }: WorldData["stations"][number]): Station {
  const waterNeed = population * WATER_NEED_PER_TICK;
  const foodNeed = population * FOOD_NEED_PER_TICK;
  return {
    id,
    name,
    lines: [...lines],
    water: waterNeed * TICKS_PER_DAY * INITIAL_STOCK_DAYS,
    food: foodNeed * TICKS_PER_DAY * INITIAL_STOCK_DAYS,
    waterPerTick: Math.ceil(waterNeed * PRODUCTION_MARGIN_PCT / 100),
    foodPerTick: Math.ceil(foodNeed * PRODUCTION_MARGIN_PCT / 100),
    waterFactorPct: 100,
    foodFactorPct: 100,
    storageWater: waterNeed * TICKS_PER_DAY * STORAGE_DAYS,
    storageFood: foodNeed * TICKS_PER_DAY * STORAGE_DAYS,
  };
}

export function createWorld(data: WorldData, seed: number, scenario?: ScenarioEvent[]): World {
  for (const { tick, factorPct, resource } of scenario ?? []) {
    if (!Number.isSafeInteger(tick) || tick < 1) {
      throw new Error("시나리오 틱은 1 이상의 정수여야 합니다");
    }
    if (!Number.isInteger(factorPct) || factorPct < 0 || factorPct > 100) {
      throw new Error("시설 가동률은 0부터 100 사이의 정수여야 합니다");
    }
    if (resource !== "water" && resource !== "food") {
      throw new Error("시나리오 물자는 water 또는 food여야 합니다");
    }
  }

  const total = data.stations.reduce((sum, s) => sum + s.population, 0);
  const world: World = {
    tick: 0,
    seed,
    rng: createRng(seed),
    stations: data.stations.map(createStation),
    edges: data.edges.map((edge) => ({ ...edge })),
    residents: new Residents(total),
    scenario: (scenario ?? []).map((event) => ({ ...event })),
  };

  for (const [station, { population }] of data.stations.entries()) {
    for (let i = 0; i < population; i++) {
      world.residents.add({
        station,
        ageDays: world.rng.int(65 * DAYS_PER_YEAR),
        female: world.rng.chance(0.5),
      });
    }
  }
  return world;
}

export function stationIndex(world: World, id: string): number {
  const index = world.stations.findIndex((station) => station.id === id);
  if (index === -1) throw new Error(`알 수 없는 역입니다 (${id})`);
  return index;
}

export function neighbors(world: World, stationIdx: number): { index: number; hours: number }[] {
  const id = world.stations[stationIdx].id;
  const result = [];
  for (const { a, b, hours } of world.edges) {
    if (a === id) result.push({ index: stationIndex(world, b), hours });
    else if (b === id) result.push({ index: stationIndex(world, a), hours });
  }
  return result;
}
