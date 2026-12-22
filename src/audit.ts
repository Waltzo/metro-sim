import { TICKS_PER_DAY } from "./config.js";
import { TRAVELLING } from "./residents.js";
import { waterDaysLeft } from "./rules/movement.js";
import { deserializeWorld } from "./snapshot.js";
import type { Store } from "./store.js";
import type { DeathCause, World } from "./world.js";

export interface AuditResult {
  ok: boolean;
  mismatches: string[];
}

export interface Summary {
  tick: number;
  day: number;
  population: number;
  travelling: number;
  births: number;
  deaths: { age: number; thirst: number; hunger: number };
  departures: number;
  stations: {
    id: string;
    name: string;
    population: number;
    water: number;
    food: number;
    waterDaysLeft: number;
  }[];
}

function travellingCount(world: World): number {
  const r = world.residents;
  let count = 0;
  for (let id = 0; id < r.count; id++) {
    if (r.alive[id] && r.station[id] === TRAVELLING) count++;
  }
  return count;
}

export function audit(store: Store, world: World): AuditResult {
  const bytes = store.snapshotAt(0);
  if (!bytes) throw new Error("초기 스냅샷이 없습니다");
  const initial = deserializeWorld(bytes);
  const residents = Array.from({ length: initial.residents.count }, (_, id) => ({
    alive: initial.residents.alive[id],
    station: initial.residents.station[id],
  }));
  const ledger = new Map(initial.stations.map((station, i) => [
    station.id, { ...station, index: i, population: initial.residents.aliveCountAt(i) },
  ]));
  let travelling = travellingCount(initial);
  const mismatches: string[] = [];

  for (const { station, type, data, resident } of store.events(1, world.tick)) {
    if (type !== "stock" && type !== "facility") {
      if (resident === null || (type === "birth" ? resident !== residents.length : !residents[resident]?.alive)) {
        mismatches.push(`원장의 주민 번호가 잘못되었습니다 (${resident}, ${type})`);
        continue;
      }
      if (type === "death") residents[resident].alive = 0;
    }
    if (type === "death" && station === null) {
      travelling--;
      continue;
    }
    const entry = station === null ? undefined : ledger.get(station);
    if (!entry) {
      mismatches.push(`원장에 알 수 없는 역이 있습니다 (${station})`);
      continue;
    }
    switch (type) {
      case "facility":
        if (data.resource === "water") entry.waterFactorPct = Number(data.factorPct);
        else if (data.resource === "food") entry.foodFactorPct = Number(data.factorPct);
        else mismatches.push(`${station} 시설 사건의 물자가 잘못되었습니다`);
        break;
      case "birth":
        residents.push({ alive: 1, station: entry.index });
        entry.population++;
        break;
      case "death":
        entry.population--;
        break;
      case "depart":
        residents[resident!].station = TRAVELLING;
        entry.population--;
        travelling++;
        break;
      case "arrive":
        residents[resident!].station = entry.index;
        entry.population++;
        travelling--;
        break;
      case "stock":
        for (const resource of ["water", "food"] as const) {
          const { produced, consumed, wasted } = data[resource] as {
            produced: number; consumed: number; wasted: number;
          };
          entry[resource] += produced - consumed - wasted;
        }
        break;
    }
  }

  function compare(label: string, expected: number, actual: number) {
    if (expected !== actual) mismatches.push(`${label}: 원장 ${expected}, 실제 ${actual}`);
  }

  compare("tick", store.lastTick(), world.tick);
  for (const [i, station] of world.stations.entries()) {
    const entry = ledger.get(station.id);
    if (!entry) {
      mismatches.push(`초기 스냅샷에 없는 역입니다 (${station.id})`);
      continue;
    }
    compare(`${station.id} population`, entry.population, world.residents.aliveCountAt(i));
    compare(`${station.id} water`, entry.water, station.water);
    compare(`${station.id} food`, entry.food, station.food);
    compare(`${station.id} waterFactorPct`, entry.waterFactorPct, station.waterFactorPct);
    compare(`${station.id} foodFactorPct`, entry.foodFactorPct, station.foodFactorPct);
    ledger.delete(station.id);
  }
  for (const id of ledger.keys()) mismatches.push(`현재 세계에 없는 역입니다 (${id})`);
  compare("travelling", travelling, travellingCount(world));
  compare("residents", residents.length, world.residents.count);
  for (let id = 0; id < Math.min(residents.length, world.residents.count); id++) {
    compare(`resident ${id} alive`, residents[id].alive, world.residents.alive[id]);
    compare(`resident ${id} station`, residents[id].station, world.residents.station[id]);
  }
  return { ok: mismatches.length === 0, mismatches };
}

export function summarize(store: Store, world: World): Summary {
  let births = 0;
  let departures = 0;
  const deaths = { age: 0, thirst: 0, hunger: 0 };
  for (const { type, data } of store.events(1, world.tick)) {
    if (type === "birth") births++;
    if (type === "death") deaths[data.cause as DeathCause]++;
    if (type === "depart") departures++;
  }
  return {
    tick: world.tick,
    day: Math.floor(world.tick / TICKS_PER_DAY),
    population: world.residents.aliveTotal(),
    travelling: travellingCount(world),
    births,
    deaths,
    departures,
    stations: world.stations.map(({ id, name, water, food }, i) => ({
      id, name, population: world.residents.aliveCountAt(i), water, food,
      waterDaysLeft: waterDaysLeft(world, i),
    })),
  };
}
