import { endianness } from "node:os";
import * as config from "./config.js";
import { canonicalHash } from "./hash.js";
import { Residents } from "./residents.js";
import { rngFromState } from "./rng.js";
import type { ScenarioEvent, World, WorldData } from "./world.js";

const SNAPSHOT_VERSION = 1;
type Header = Omit<World, "residents" | "rng"> & {
  version: number;
  rngState: number;
  count: number;
};

// 4바이트 머리 길이, UTF-8 JSON 머리, 아래 순서의 주민 배열. 모든 정수는 리틀 엔디언이다.
const fields = [
  "alive", "station", "origin", "dest", "arriveTick",
  "ageDays", "female", "health", "thirst", "hunger",
] as const;
const layout = new Residents(0);
const bytesPerResident = fields.reduce((n, key) => n + layout[key].BYTES_PER_ELEMENT, 0);
const bigEndian = endianness() === "BE";

function convertByteOrder(bytes: Buffer, width: number): void {
  if (!bigEndian) return;
  if (width === 2) bytes.swap16();
  if (width === 4) bytes.swap32();
}

export function serializeWorld(world: World): Uint8Array {
  const { residents, rng, ...rest } = world;
  const { count } = residents;
  const header: Header = { version: SNAPSHOT_VERSION, ...rest, rngState: rng.state(), count };
  const json = Buffer.from(JSON.stringify(header));
  const bytes = Buffer.alloc(4 + json.length + count * bytesPerResident);
  bytes.writeUInt32LE(json.length);
  bytes.set(json, 4);
  let offset = 4 + json.length;
  for (const key of fields) {
    const array = residents[key];
    const size = count * array.BYTES_PER_ELEMENT;
    bytes.set(new Uint8Array(array.buffer, array.byteOffset, size), offset);
    convertByteOrder(bytes.subarray(offset, offset + size), array.BYTES_PER_ELEMENT);
    offset += size;
  }
  return bytes;
}

export function deserializeWorld(bytes: Uint8Array): World {
  const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (input.length < 4) throw new Error("스냅샷 머리가 없습니다");
  let offset = 4 + input.readUInt32LE();
  if (offset > input.length) throw new Error("스냅샷 머리가 잘렸습니다");
  const header: Header = JSON.parse(input.toString("utf8", 4, offset));
  if (header.version !== SNAPSHOT_VERSION) throw new Error("지원하지 않는 스냅샷 버전입니다");
  const { version, count, rngState, ...rest } = header;
  if (!Number.isSafeInteger(count) || count < 0 || count * bytesPerResident !== input.length - offset) {
    throw new Error("스냅샷 주민 배열의 길이가 잘못되었습니다");
  }
  const residents = new Residents(count);
  residents.count = count;
  for (const key of fields) {
    const array = residents[key];
    const target = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    target.set(input.subarray(offset, offset + array.byteLength));
    convertByteOrder(target, array.BYTES_PER_ELEMENT);
    offset += array.byteLength;
  }
  return { ...rest, rng: rngFromState(rngState), residents };
}

export function worldFingerprint(data: WorldData, seed: number, scenario: ScenarioEvent[]): string {
  return canonicalHash({ config, data, seed, scenario });
}
