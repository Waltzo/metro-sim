import { parseArgs } from "node:util";
import { audit, summarize } from "./audit.js";
import { TICKS_PER_DAY } from "./config.js";
import { SCENARIOS } from "./scenario.js";
import { Simulation } from "./simulation.js";
import { loadWorldData } from "./world.js";

function readOptions() {
  const { values } = parseArgs({
    options: {
      days: { type: "string" },
      seed: { type: "string", default: "1" },
      scenario: { type: "string", default: "none" },
      db: { type: "string", default: ":memory:" },
      data: { type: "string", default: "data/world.json" },
    },
  });
  const days = Number(values.days);
  const seed = Number(values.seed);
  if (!/^\d+$/.test(values.days ?? "") || !Number.isSafeInteger(days * TICKS_PER_DAY) ||
      !/^\d+$/.test(values.seed) || !Number.isSafeInteger(seed) ||
      !Object.hasOwn(SCENARIOS, values.scenario)) {
    throw new Error("잘못된 실행 옵션입니다");
  }
  return { days, seed, scenario: SCENARIOS[values.scenario], dbPath: values.db, dataPath: values.data };
}

function main(): number {
  let opts;
  try {
    opts = readOptions();
  } catch {
    console.error("사용법: npm run sim -- --days <n> [--seed <n>] [--scenario none|water-crisis] [--db <path>] [--data <path>]");
    return 2;
  }

  const { days, seed, scenario, dbPath, dataPath } = opts;
  const sim = Simulation.open({ dbPath, data: loadWorldData(dataPath), seed, scenario });
  try {
    sim.run(days * TICKS_PER_DAY);
    const result = audit(sim.store, sim.world);
    const summary = summarize(sim.store, sim.world);
    console.log(JSON.stringify({ audit: result, summary }));
    return result.ok ? 0 : 1;
  } finally {
    sim.close();
  }
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 3;
}
