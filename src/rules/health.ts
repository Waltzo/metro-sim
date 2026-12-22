import {
  HUNGER_HARM_AT,
  HUNGER_HARM_PER_TICK,
  THIRST_HARM_AT,
  THIRST_HARM_PER_TICK,
  TICKS_PER_DAY,
} from "../config.js";
import type { SimEvent, World } from "../world.js";
import { killResident } from "./demography.js";

export function runHealth(world: World): SimEvent[] {
  const r = world.residents;
  const events: SimEvent[] = [];
  const canRecover = world.tick % TICKS_PER_DAY === 0;

  for (let id = 0; id < r.count; id++) {
    if (!r.alive[id]) continue;
    const thirsty = r.thirst[id] >= THIRST_HARM_AT;
    const hungry = r.hunger[id] >= HUNGER_HARM_AT;
    if (!thirsty && !hungry) {
      if (canRecover) r.health[id] = Math.min(100, r.health[id] + 1);
      continue;
    }

    const harm = (thirsty ? THIRST_HARM_PER_TICK : 0) + (hungry ? HUNGER_HARM_PER_TICK : 0);
    r.health[id] = Math.max(0, r.health[id] - harm);
    if (r.health[id] === 0) {
      events.push(killResident(world, id, thirsty ? "thirst" : "hunger"));
    }
  }
  return events;
}
