export const MEMORY_SCOPES = ["project", "global"] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

export const MEMORY_KINDS = [
  "fact",
  "decision",
  "preference",
  "pattern",
  "context",
  "other",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface MemoryRecord {
  id: string;
  content: string;
  scope: MemoryScope;
  project: string | null;
  kind: MemoryKind;
  tags: string[];
  importance: number;
  source: string | null;
  metadata: Record<string, JsonValue>;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string | null;
  accessCount: number;
}

export interface RememberInput {
  id?: string | undefined;
  content: string;
  scope: MemoryScope;
  project?: string | undefined;
  kind?: MemoryKind | undefined;
  tags?: string[] | undefined;
  importance?: number | undefined;
  source?: string | undefined;
  metadata?: Record<string, JsonValue> | undefined;
}

export type RecallScope = MemoryScope | "both";

export interface RecallInput {
  query: string;
  scope?: RecallScope | undefined;
  project?: string | undefined;
  kinds?: MemoryKind[] | undefined;
  tags?: string[] | undefined;
  limit?: number | undefined;
}

export interface ListInput {
  scope?: RecallScope | undefined;
  project?: string | undefined;
  kinds?: MemoryKind[] | undefined;
  tags?: string[] | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export interface MemoryMatch {
  memory: MemoryRecord;
  score: number;
}

export interface RememberResult {
  provider: string;
  writeState: "stored" | "accepted";
  memory: MemoryRecord | null;
  warnings?: string[];
}

export interface BackendStatus {
  backend: string;
  healthy: boolean;
  location?: string;
  memoryCount?: number;
  capabilities?: string[];
  writeConsistency?: "immediate" | "eventual";
  details?: Record<string, JsonValue>;
}
