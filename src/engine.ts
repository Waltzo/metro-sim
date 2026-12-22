import { TICKS_PER_DAY } from "./config.js";
import { runDemography } from "./rules/demography.js";
import { runEconomy } from "./rules/economy.js";
import { runHealth } from "./rules/health.js";
import { runArrivals, runDepartures } from "./rules/movement.js";
import { applyScenario } from "./scenario.js";
import type { SimEvent, World } from "./world.js";

export function tick(world: World): SimEvent[] {
  const t = world.tick + 1;
  const events = applyScenario(world);
  events.push(...runArrivals(world));
  events.push(...runEconomy(world));
  events.push(...runHealth(world));
  if (t % TICKS_PER_DAY === 0) events.push(...runDemography(world));
  events.push(...runDepartures(world));
  world.tick = t;
  return events;
}
