import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { MemoryBackendError, type MemoryBackend } from "../memory/backend.js";
import type {
  BackendStatus,
  JsonValue,
  ListInput,
  MemoryKind,
  MemoryMatch,
  MemoryRecord,
  RecallInput,
  RecallScope,
  RememberInput,
  RememberResult,
} from "../memory/types.js";
import {
  ftsQuery,
  normalizeRecallInput,
  normalizeRememberInput,
} from "../memory/validation.js";

// Keep the specifier opaque so older bundler feature tables do not rewrite the
// relatively new built-in module to a third-party package named `sqlite`.
const sqliteModuleName = Buffer.from("bm9kZTpzcWxpdGU=", "base64").toString("utf8");
const { DatabaseSync: DatabaseSyncConstructor } = (await import(sqliteModuleName)) as typeof import("node:sqlite");

interface MemoryRow {
  id: string;
  content: string;
  scope: "project" | "global";
  project: string | null;
  kind: MemoryKind;
  tags_json: string;
  importance: number;
  source: string | null;
  metadata_json: string;
  created_at: string;
  updated_at: string;
  last_accessed_at: string | null;
  access_count: number;
}

interface RankedMemoryRow extends MemoryRow {
  rank: number;
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function mapRow(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    content: row.content,
    scope: row.scope,
    project: row.project,
    kind: row.kind,
    tags: parseJson<string[]>(row.tags_json, []),
    importance: row.importance,
    source: row.source,
    metadata: parseJson<Record<string, JsonValue>>(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastAccessedAt: row.last_accessed_at,
    accessCount: row.access_count,
  };
}

function scopeClause(
  scope: RecallScope,
  project: string | undefined,
  params: SQLInputValue[],
  alias = "m",
): string {
  if (scope === "global") return `${alias}.scope = 'global'`;
  if (scope === "project") {
    if (!project) return "0 = 1";
    params.push(project);
    return `${alias}.scope = 'project' AND ${alias}.project = ?`;
  }
  if (!project) return `${alias}.scope = 'global'`;
  params.push(project);
  return `(${alias}.scope = 'global' OR (${alias}.scope = 'project' AND ${alias}.project = ?))`;
}

function tagsMatch(memory: MemoryRecord, tags: string[]): boolean {
  return tags.length === 0 || tags.every((tag) => memory.tags.includes(tag));
}

export class SqliteMemoryBackend implements MemoryBackend {
  readonly name = "sqlite";
  private database: DatabaseSync | undefined;

  constructor(private readonly path: string) {}

  async initialize(): Promise<void> {
    mkdirSync(dirname(this.path), { recursive: true });
    this.database = new DatabaseSyncConstructor(this.path);
    this.database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        scope TEXT NOT NULL CHECK (scope IN ('project', 'global')),
        project TEXT,
        kind TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        importance INTEGER NOT NULL DEFAULT 3 CHECK (importance BETWEEN 1 AND 5),
        source TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_accessed_at TEXT,
        access_count INTEGER NOT NULL DEFAULT 0,
        CHECK ((scope = 'global' AND project IS NULL) OR (scope = 'project' AND project IS NOT NULL))
      );

      CREATE INDEX IF NOT EXISTS memories_scope_project_idx
        ON memories(scope, project, updated_at DESC);
      CREATE INDEX IF NOT EXISTS memories_kind_idx
        ON memories(kind, updated_at DESC);

      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        id UNINDEXED,
        content,
        tags,
        kind,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `);
  }

  private db(): DatabaseSync {
    if (!this.database) {
      throw new MemoryBackendError("SQLite backend is not initialized.", "BACKEND_ERROR");
    }
    return this.database;
  }

  async remember(rawInput: RememberInput): Promise<RememberResult> {
    const input = normalizeRememberInput(rawInput);
    const db = this.db();
    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    const existing = db.prepare("SELECT created_at FROM memories WHERE id = ?").get(id) as
      | { created_at: string }
      | undefined;

    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`
        INSERT INTO memories (
          id, content, scope, project, kind, tags_json, importance, source,
          metadata_json, created_at, updated_at, last_accessed_at, access_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)
        ON CONFLICT(id) DO UPDATE SET
          content = excluded.content,
          scope = excluded.scope,
          project = excluded.project,
          kind = excluded.kind,
          tags_json = excluded.tags_json,
          importance = excluded.importance,
          source = excluded.source,
          metadata_json = excluded.metadata_json,
          updated_at = excluded.updated_at
      `).run(
        id,
        input.content,
        input.scope,
        input.scope === "project" ? input.project! : null,
        input.kind!,
        JSON.stringify(input.tags),
        input.importance!,
        input.source ?? null,
        JSON.stringify(input.metadata),
        existing?.created_at ?? now,
        now,
      );
      db.prepare("DELETE FROM memories_fts WHERE id = ?").run(id);
      db.prepare(
        "INSERT INTO memories_fts(id, content, tags, kind) VALUES (?, ?, ?, ?)",
      ).run(id, input.content, input.tags!.join(" "), input.kind!);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw new MemoryBackendError("Failed to store memory in SQLite.", "BACKEND_ERROR", {
        cause: error,
      });
    }

    return {
      provider: this.name,
      writeState: "stored",
      memory: (await this.getWithoutTouch(id))!,
    };
  }

  async recall(rawInput: RecallInput): Promise<MemoryMatch[]> {
    const input = normalizeRecallInput(rawInput);
    const match = ftsQuery(input.query);
    if (!match) return [];

    const params: SQLInputValue[] = [match];
    const clauses = [scopeClause(input.scope, input.project, params)];
    if (input.kinds.length > 0) {
      clauses.push(`m.kind IN (${input.kinds.map(() => "?").join(", ")})`);
      params.push(...input.kinds);
    }
    const fetchLimit = Math.min(500, Math.max(input.limit, input.limit * 8));
    params.push(fetchLimit);

    const rows = this.db()
      .prepare(`
        SELECT m.*, bm25(memories_fts, 0.0, 1.0, 0.4, 0.2) AS rank
        FROM memories_fts
        JOIN memories m ON m.id = memories_fts.id
        WHERE memories_fts MATCH ? AND ${clauses.join(" AND ")}
        ORDER BY rank ASC, m.importance DESC, m.updated_at DESC
        LIMIT ?
      `)
      .all(...params) as unknown as RankedMemoryRow[];

    const now = new Date().toISOString();
    const matches = rows
      .map((row) => ({
        memory: mapRow(row),
        score: Number((1 / (1 + Math.abs(row.rank)) + row.importance * 0.01).toFixed(6)),
      }))
      .filter(({ memory }) => tagsMatch(memory, input.tags))
      .slice(0, input.limit);

    if (matches.length > 0) {
      const update = this.db().prepare(
        "UPDATE memories SET last_accessed_at = ?, access_count = access_count + 1 WHERE id = ?",
      );
      this.db().exec("BEGIN IMMEDIATE");
      try {
        for (const item of matches) {
          update.run(now, item.memory.id);
          item.memory.lastAccessedAt = now;
          item.memory.accessCount += 1;
        }
        this.db().exec("COMMIT");
      } catch (error) {
        this.db().exec("ROLLBACK");
        throw error;
      }
    }

    return matches;
  }

  private async getWithoutTouch(id: string): Promise<MemoryRecord | null> {
    const row = this.db().prepare("SELECT * FROM memories WHERE id = ?").get(id) as unknown as
      | MemoryRow
      | undefined;
    return row ? mapRow(row) : null;
  }

  async get(id: string): Promise<MemoryRecord | null> {
    const memory = await this.getWithoutTouch(id);
    if (!memory) return null;
    const now = new Date().toISOString();
    this.db()
      .prepare("UPDATE memories SET last_accessed_at = ?, access_count = access_count + 1 WHERE id = ?")
      .run(now, id);
    return { ...memory, lastAccessedAt: now, accessCount: memory.accessCount + 1 };
  }

  async list(input: ListInput): Promise<MemoryRecord[]> {
    const scope = input.scope ?? "both";
    const limit = Math.max(1, Math.min(100, Math.trunc(input.limit ?? 50)));
    const offset = Math.max(0, Math.trunc(input.offset ?? 0));
    const params: SQLInputValue[] = [];
    const clauses = [scopeClause(scope, input.project?.trim() || undefined, params)];
    if ((input.kinds?.length ?? 0) > 0) {
      clauses.push(`kind IN (${input.kinds!.map(() => "?").join(", ")})`);
      params.push(...input.kinds!);
    }
    const fetchLimit = Math.min(500, Math.max(limit + offset, (limit + offset) * 4));
    params.push(fetchLimit);

    const rows = this.db()
      .prepare(`
        SELECT m.* FROM memories m
        WHERE ${clauses.join(" AND ")}
        ORDER BY importance DESC, updated_at DESC
        LIMIT ?
      `)
      .all(...params) as unknown as MemoryRow[];

    const tags = input.tags ?? [];
    return rows.map(mapRow).filter((memory) => tagsMatch(memory, tags)).slice(offset, offset + limit);
  }

  async forget(id: string): Promise<boolean> {
    const db = this.db();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM memories_fts WHERE id = ?").run(id);
      const result = db.prepare("DELETE FROM memories WHERE id = ?").run(id);
      db.exec("COMMIT");
      return Number(result.changes) > 0;
    } catch (error) {
      db.exec("ROLLBACK");
      throw new MemoryBackendError("Failed to delete memory from SQLite.", "BACKEND_ERROR", {
        cause: error,
      });
    }
  }

  async status(): Promise<BackendStatus> {
    const row = this.db().prepare("SELECT COUNT(*) AS count FROM memories").get() as
      | { count: number }
      | undefined;
    return {
      backend: this.name,
      healthy: true,
      location: this.path,
      memoryCount: Number(row?.count ?? 0),
      capabilities: ["remember", "recall", "get", "list", "forget", "update"],
      writeConsistency: "immediate",
      details: { search: "sqlite-fts5" },
    };
  }

  async close(): Promise<void> {
    this.database?.close();
    this.database = undefined;
  }
}
