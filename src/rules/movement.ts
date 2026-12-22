import {
  LEAVE_CHANCE_PER_TICK,
  LEAVE_HUNGER_AT,
  LEAVE_THIRST_AT,
  TICKS_PER_DAY,
  WATER_NEED_PER_TICK,
} from "../config.js";
import { TRAVELLING } from "../residents.js";
import { neighbors, type SimEvent, type Station, type World } from "../world.js";

function daysOfWater(station: Station, population: number): number {
  if (population === 0) {
    const produced = Math.floor(station.waterPerTick * station.waterFactorPct / 100);
    return station.water === 0 && produced === 0 ? 0 : Infinity;
  }
  return station.water / (population * WATER_NEED_PER_TICK * TICKS_PER_DAY);
}

export function waterDaysLeft(world: World, stationIdx: number): number {
  return daysOfWater(world.stations[stationIdx], world.residents.aliveCountAt(stationIdx));
}

export function runArrivals(world: World): SimEvent[] {
  const r = world.residents;
  const tick = world.tick + 1;
  const events: SimEvent[] = [];
  for (let id = 0; id < r.count; id++) {
    if (!r.alive[id] || r.station[id] !== TRAVELLING || r.arriveTick[id] > tick) continue;

    r.station[id] = r.dest[id];
    events.push({
      tick,
      type: "arrive",
      station: world.stations[r.dest[id]].id,
      resident: id,
      data: { from: world.stations[r.origin[id]].id },
    });
  }
  return events;
}

// 1단계의 이주자는 이웃 역의 재고를 안다. 정보 격리는 2단계에서 적용한다.
export function runDepartures(world: World): SimEvent[] {
  const r = world.residents;
  const tick = world.tick + 1;
  const events: SimEvent[] = [];
  const present = new Uint32Array(world.stations.length);
  for (let id = 0; id < r.count; id++) {
    if (r.alive[id] && r.station[id] !== TRAVELLING) present[r.station[id]]++;
  }

  const routes = world.stations.map((_, i) => neighbors(world, i));
  const daysLeft = (i: number) => daysOfWater(world.stations[i], present[i]);
  for (let id = 0; id < r.count; id++) {
    const origin = r.station[id];
    if (!r.alive[id] || origin === TRAVELLING) continue;
    if (r.thirst[id] < LEAVE_THIRST_AT && r.hunger[id] < LEAVE_HUNGER_AT) continue;

    let best: { index: number; hours: number } | undefined;
    let bestDays = daysLeft(origin);
    for (const route of routes[origin]) {
      const days = daysLeft(route.index);
      if (days > bestDays || (days === bestDays && best && route.index < best.index)) {
        best = route;
        bestDays = days;
      }
    }
    if (!best || !world.rng.chance(LEAVE_CHANCE_PER_TICK)) continue;

    present[origin]--;
    r.station[id] = TRAVELLING;
    r.origin[id] = origin;
    r.dest[id] = best.index;
    r.arriveTick[id] = tick + best.hours;
    events.push({
      tick,
      type: "depart",
      station: world.stations[origin].id,
      resident: id,
      data: { to: world.stations[best.index].id, arriveTick: r.arriveTick[id] },
    });
  }
  return events;
}
