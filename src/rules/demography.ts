import {
  BIRTH_CHANCE_PER_DAY,
  DAYS_PER_YEAR,
  FERTILE_MAX_YEARS,
  FERTILE_MIN_YEARS,
  MORTALITY_AGE_FACTOR,
  MORTALITY_BASE_PER_DAY,
} from "../config.js";
import { TRAVELLING } from "../residents.js";
import type { DeathCause, SimEvent, World } from "../world.js";

export function killResident(world: World, id: number, cause: DeathCause): SimEvent {
  const r = world.residents;
  r.alive[id] = 0;
  const station = r.station[id];
  return {
    tick: world.tick + 1,
    type: "death",
    station: station === TRAVELLING ? null : world.stations[station].id,
    resident: id,
    data: { cause, ageDays: r.ageDays[id] },
  };
}

export function runDemography(world: World): SimEvent[] {
  const r = world.residents;
  const events: SimEvent[] = [];
  const initialCount = r.count;
  for (let id = 0; id < initialCount; id++) {
    if (!r.alive[id]) continue;

    r.ageDays[id]++;
    const years = r.ageDays[id] / DAYS_PER_YEAR;
    const mortality = Math.min(1, MORTALITY_BASE_PER_DAY * Math.exp(MORTALITY_AGE_FACTOR * years));
    if (world.rng.chance(mortality)) {
      events.push(killResident(world, id, "age"));
      continue;
    }

    const station = r.station[id];
    if (!r.female[id] || station === TRAVELLING) continue;
    const age = Math.floor(years);
    if (age < FERTILE_MIN_YEARS || age > FERTILE_MAX_YEARS) continue;
    if (!world.rng.chance(BIRTH_CHANCE_PER_DAY)) continue;

    const female = world.rng.chance(0.5);
    const baby = r.add({ station, ageDays: 0, female });
    events.push({
      tick: world.tick + 1,
      type: "birth",
      station: world.stations[station].id,
      resident: baby,
      data: { mother: id, female },
    });
  }
  return events;
}
