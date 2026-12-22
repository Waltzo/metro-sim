export const TRAVELLING = -1;

export interface NewResident {
  station: number;
  ageDays: number;
  female: boolean;
}

function grow<T extends Uint8Array | Uint16Array | Int16Array | Int32Array>(
  ArrayType: new (length: number) => T,
  current: T,
): T {
  const expanded = new ArrayType(Math.max(1, current.length * 2));
  expanded.set(current);
  return expanded;
}

export class Residents {
  count = 0;
  alive: Uint8Array;
  station: Int16Array;
  origin: Int16Array;
  dest: Int16Array;
  arriveTick: Int32Array;
  ageDays: Int32Array;
  female: Uint8Array;
  health: Uint8Array;
  thirst: Uint16Array;
  hunger: Uint16Array;

  constructor(capacity: number) {
    this.alive = new Uint8Array(capacity);
    this.station = new Int16Array(capacity);
    this.origin = new Int16Array(capacity);
    this.dest = new Int16Array(capacity);
    this.arriveTick = new Int32Array(capacity);
    this.ageDays = new Int32Array(capacity);
    this.female = new Uint8Array(capacity);
    this.health = new Uint8Array(capacity);
    this.thirst = new Uint16Array(capacity);
    this.hunger = new Uint16Array(capacity);
  }

  add(r: NewResident): number {
    if (this.count === this.alive.length) {
      this.alive = grow(Uint8Array, this.alive);
      this.station = grow(Int16Array, this.station);
      this.origin = grow(Int16Array, this.origin);
      this.dest = grow(Int16Array, this.dest);
      this.arriveTick = grow(Int32Array, this.arriveTick);
      this.ageDays = grow(Int32Array, this.ageDays);
      this.female = grow(Uint8Array, this.female);
      this.health = grow(Uint8Array, this.health);
      this.thirst = grow(Uint16Array, this.thirst);
      this.hunger = grow(Uint16Array, this.hunger);
    }

    const id = this.count++;
    this.alive[id] = 1;
    this.station[id] = r.station;
    this.ageDays[id] = r.ageDays;
    this.female[id] = Number(r.female);
    this.health[id] = 100;
    return id;
  }

  aliveCountAt(stationIndex: number): number {
    if (stationIndex === TRAVELLING) return 0;
    let total = 0;
    for (let id = 0; id < this.count; id++) {
      if (this.alive[id] && this.station[id] === stationIndex) total++;
    }
    return total;
  }

  aliveTotal(): number {
    let total = 0;
    for (let id = 0; id < this.count; id++) {
      if (this.alive[id]) total++;
    }
    return total;
  }
}
