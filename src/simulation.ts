import { TICKS_PER_DAY } from "./config.js";
import { tick } from "./engine.js";
import { deserializeWorld, serializeWorld, worldFingerprint } from "./snapshot.js";
import { Store } from "./store.js";
import { createWorld, type ScenarioEvent, type SimEvent, type World, type WorldData } from "./world.js";

export interface SimulationOptions {
  dbPath: string;
  data: WorldData;
  seed: number;
  scenario?: ScenarioEvent[];
}

function restore(store: Store): World {
  const snapshot = store.latestSnapshot();
  if (!snapshot) throw new Error("스냅샷이 없습니다");
  const world = deserializeWorld(snapshot.bytes);
  const last = store.lastTick();
  while (world.tick < last) {
    const events = tick(world);
    store.verifyTick(world.tick, events);
  }
  return world;
}

export class Simulation {
  private constructor(readonly world: World, readonly store: Store) {}

  static open(opts: SimulationOptions): Simulation {
    const { dbPath, data, seed, scenario = [] } = opts;
    const fingerprint = worldFingerprint(data, seed, scenario);
    const store = new Store(dbPath);
    try {
      const saved = store.getMeta("fingerprint");
      if (saved === null && store.lastTick() === 0 && !store.latestSnapshot()) {
        const world = createWorld(data, seed, scenario);
        store.initialize(fingerprint, serializeWorld(world));
        return new Simulation(world, store);
      }
      if (saved !== fingerprint) throw new Error("다른 세계의 저장소입니다");
      return new Simulation(restore(store), store);
    } catch (error) {
      store.close();
      throw error;
    }
  }

  step(): SimEvent[] {
    try {
      const events = tick(this.world);
      const snapshot = this.world.tick % TICKS_PER_DAY === 0 ? serializeWorld(this.world) : null;
      this.store.commitTick(this.world.tick, events, snapshot);
      return events;
    } catch (error) {
      // 실패한 틱의 메모리 변경도 버려 같은 틱부터 다시 시도할 수 있게 한다.
      try {
        Object.assign(this.world, restore(this.store));
      } catch (recoveryError) {
        const message = recoveryError instanceof Error ? recoveryError.message : String(recoveryError);
        throw new Error(`이전 틱 복구에 실패했습니다. ${message}`, { cause: error });
      }
      throw error;
    }
  }

  run(ticks: number): void {
    for (let i = 0; i < ticks; i++) this.step();
  }

  close(): void {
    this.store.close();
  }
}
