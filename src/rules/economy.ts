import { FOOD_NEED_PER_TICK, RELIEF_PER_TICK, WATER_NEED_PER_TICK } from "../config.js";
import { TRAVELLING } from "../residents.js";
import type { SimEvent, World } from "../world.js";

function distribute(stock: number, perTick: number, factorPct: number, demand: number, limit: number) {
  const produced = Math.floor(perTick * factorPct / 100);
  const available = stock + produced;
  const consumed = Math.min(available, demand);
  const rationPct = demand === 0 ? 100 : Math.floor(100 * consumed / demand);
  const wasted = Math.max(0, available - consumed - limit);
  return {
    remaining: available - consumed - wasted,
    rationPct,
    changes: { produced, consumed, wasted },
  };
}

function updateDeficit(value: number, rationPct: number): number {
  return rationPct === 100
    ? Math.max(0, value - RELIEF_PER_TICK)
    : Math.min(65535, value + (100 - rationPct));
}

export function runEconomy(world: World): SimEvent[] {
  const r = world.residents;
  const counts = new Uint32Array(world.stations.length);
  for (let id = 0; id < r.count; id++) {
    if (r.alive[id] && r.station[id] !== TRAVELLING) counts[r.station[id]]++;
  }

  const events: SimEvent[] = [];
  const rations = world.stations.map((s, index) => {
    const present = counts[index];
    const water = distribute(s.water, s.waterPerTick, s.waterFactorPct, present * WATER_NEED_PER_TICK, s.storageWater);
    const food = distribute(s.food, s.foodPerTick, s.foodFactorPct, present * FOOD_NEED_PER_TICK, s.storageFood);
    s.water = water.remaining;
    s.food = food.remaining;
    const rationPct = { water: water.rationPct, food: food.rationPct };
    events.push({
      tick: world.tick + 1,
      type: "stock",
      station: s.id,
      resident: null,
      data: { water: water.changes, food: food.changes, rationPct, present },
    });
    return rationPct;
  });

  for (let id = 0; id < r.count; id++) {
    if (!r.alive[id]) continue;
    const station = r.station[id];
    const ration = station === TRAVELLING ? null : rations[station];
    r.thirst[id] = updateDeficit(r.thirst[id], ration?.water ?? 0);
    r.hunger[id] = updateDeficit(r.hunger[id], ration?.food ?? 0);
  }
  return events;
}
