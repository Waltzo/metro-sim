import { stationIndex, type ScenarioEvent, type SimEvent, type World } from "./world.js";

export const SCENARIOS: Record<string, ScenarioEvent[]> = {
  none: [],
  "water-crisis": [{ tick: 73, station: "city-hall", resource: "water", factorPct: 30 }],
};

export function applyScenario(world: World): SimEvent[] {
  const events: SimEvent[] = [];
  for (const { tick, station, resource, factorPct } of world.scenario) {
    if (tick !== world.tick + 1) continue;
    const s = world.stations[stationIndex(world, station)];
    if (resource === "water") s.waterFactorPct = factorPct;
    else s.foodFactorPct = factorPct;
    events.push({ tick, type: "facility", station, resident: null, data: { resource, factorPct } });
  }
  return events;
}
