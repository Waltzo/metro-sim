import { DatabaseSync, type StatementSync } from "node:sqlite";
import { canonicalHash } from "./hash.js";
import type { SimEvent } from "./world.js";

export interface StoredEvent extends SimEvent { id: number }

export class Store {
  private readonly db: DatabaseSync;
  private readonly latestTick: StatementSync;
  private insertTick?: StatementSync;
  private readonly insertEvent: StatementSync;
  private readonly insertSnapshot: StatementSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ticks(
        tick INTEGER PRIMARY KEY, event_count INTEGER NOT NULL, events_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events(
        id INTEGER PRIMARY KEY AUTOINCREMENT, tick INTEGER NOT NULL, type TEXT NOT NULL,
        station TEXT, resident INTEGER, data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_tick ON events(tick);
      CREATE TABLE IF NOT EXISTS snapshots(tick INTEGER PRIMARY KEY, bytes BLOB NOT NULL);
    `);
    this.latestTick = this.db.prepare("SELECT MAX(tick) AS tick FROM ticks");
    this.insertEvent = this.db.prepare(
      "INSERT INTO events(tick, type, station, resident, data) VALUES (?, ?, ?, ?, ?)",
    );
    this.insertSnapshot = this.db.prepare("INSERT INTO snapshots(tick, bytes) VALUES (?, ?)");
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
    return row ? String(row.value) : null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)").run(key, value);
  }

  private transaction(write: () => void): void {
    this.db.exec("BEGIN");
    try {
      write();
      this.db.exec("COMMIT");
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // SQLite가 이미 롤백한 경우에도 최초 저장 오류를 유지한다.
      }
      throw error;
    }
  }

  initialize(fingerprint: string, bytes: Uint8Array): void {
    this.transaction(() => {
      this.setMeta("fingerprint", fingerprint);
      this.insertSnapshot.run(0, bytes);
    });
  }

  lastTick(): number {
    return Number(this.latestTick.get()!.tick ?? 0);
  }

  commitTick(tick: number, events: SimEvent[], snapshot: Uint8Array | null): void {
    this.transaction(() => {
      if (tick !== this.lastTick() + 1) throw new Error("틱 번호가 이어지지 않습니다");
      for (const event of events) {
        if (event.tick !== tick) throw new Error("사건의 틱 번호가 다릅니다");
        this.insertEvent.run(tick, event.type, event.station, event.resident, JSON.stringify(event.data));
      }
      // 이전 스키마의 저장소는 지문을 확인한 뒤에만 새 열을 참조한다.
      this.insertTick ??= this.db.prepare("INSERT INTO ticks(tick, event_count, events_hash) VALUES (?, ?, ?)");
      this.insertTick.run(tick, events.length, canonicalHash(events));
      if (snapshot !== null) this.insertSnapshot.run(tick, snapshot);
    });
  }

  latestSnapshot(): { tick: number; bytes: Uint8Array } | null {
    const row = this.db.prepare("SELECT tick, bytes FROM snapshots ORDER BY tick DESC LIMIT 1").get();
    return row ? { tick: Number(row.tick), bytes: row.bytes as Uint8Array } : null;
  }

  snapshotAt(tick: number): Uint8Array | null {
    const row = this.db.prepare("SELECT bytes FROM snapshots WHERE tick = ?").get(tick);
    return row ? row.bytes as Uint8Array : null;
  }

  events(fromTick = 0, toTick = Number.MAX_SAFE_INTEGER): StoredEvent[] {
    const rows = this.db.prepare(`
      SELECT id, tick, type, station, resident, data FROM events
      WHERE tick BETWEEN ? AND ? ORDER BY tick, id
    `).all(fromTick, toTick);
    return rows.map((row) => ({
      id: Number(row.id),
      tick: Number(row.tick),
      type: row.type as SimEvent["type"],
      station: row.station as string | null,
      resident: row.resident as number | null,
      data: JSON.parse(String(row.data)),
    }));
  }

  eventCountAt(tick: number): number {
    const row = this.db.prepare(`
      SELECT event_count, (SELECT COUNT(*) FROM events WHERE tick = ticks.tick) AS actual
      FROM ticks WHERE tick = ?
    `).get(tick);
    if (!row) return 0;
    if (row.event_count !== row.actual) throw new Error("재생 결과가 저장된 원장과 다릅니다");
    return Number(row.actual);
  }

  verifyTick(tick: number, events: SimEvent[]): void {
    const hash = this.db.prepare("SELECT events_hash FROM ticks WHERE tick = ?").get(tick)?.events_hash;
    const stored = this.events(tick, tick).map(({ id, ...event }) => event);
    if (this.eventCountAt(tick) !== events.length ||
        hash !== canonicalHash(events) || hash !== canonicalHash(stored)) {
      throw new Error("재생 결과가 저장된 원장과 다릅니다");
    }
  }

  close(): void {
    this.db.close();
  }
}
