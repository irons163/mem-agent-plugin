import { createHash, randomUUID } from "node:crypto";
import {
  HindsightClient,
  HindsightError,
  type DocumentResponse,
  type RecallResult,
  type TagGroupLeaf,
  type TagGroupOrInput,
} from "@vectorize-io/hindsight-client";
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
import { normalizeRecallInput, normalizeRememberInput } from "../memory/validation.js";

const RESERVED_TAG_PREFIX = "mem-agent:";
const GLOBAL_TAG = `${RESERVED_TAG_PREFIX}scope:global`;
const KINDS = new Set<MemoryKind>(["fact", "decision", "preference", "pattern", "context", "other"]);

function projectTag(project: string): string {
  return `${RESERVED_TAG_PREFIX}scope:project:${createHash("sha256").update(project).digest("hex").slice(0, 24)}`;
}

function metadataStrings(input: RememberInput): Record<string, string> {
  return {
    mem_agent_kind: input.kind ?? "other",
    mem_agent_importance: String(input.importance ?? 3),
    mem_agent_project: input.project ?? "",
    mem_agent_source: input.source ?? "",
    mem_agent_metadata: JSON.stringify(input.metadata ?? {}),
  };
}

function kindFrom(value: unknown): MemoryKind {
  return typeof value === "string" && KINDS.has(value as MemoryKind)
    ? (value as MemoryKind)
    : "other";
}

function jsonMetadata(raw: unknown): Record<string, JsonValue> {
  if (typeof raw !== "string") return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, JsonValue>)
      : {};
  } catch {
    return {};
  }
}

function recordFromDocument(document: DocumentResponse): MemoryRecord {
  const tags = document.tags ?? [];
  const retained = (document.retain_params ?? {}) as Record<string, unknown>;
  const metadata = (document.document_metadata ?? retained.metadata ?? {}) as Record<string, unknown>;
  const scope = tags.includes(GLOBAL_TAG) ? "global" : "project";
  const project = scope === "project" && typeof metadata.mem_agent_project === "string"
    ? metadata.mem_agent_project || null
    : null;
  return {
    id: document.id,
    content: document.original_text ?? "",
    scope,
    project,
    kind: kindFrom(metadata.mem_agent_kind ?? retained.context),
    tags: tags.filter((tag) => !tag.startsWith(RESERVED_TAG_PREFIX)),
    importance: Number(metadata.mem_agent_importance ?? 3) || 3,
    source: typeof metadata.mem_agent_source === "string" ? metadata.mem_agent_source || null : null,
    metadata: jsonMetadata(metadata.mem_agent_metadata),
    createdAt: document.created_at,
    updatedAt: document.updated_at,
    lastAccessedAt: null,
    accessCount: 0,
  };
}

function recordFromRecall(result: RecallResult): MemoryRecord {
  const metadata = result.metadata ?? {};
  const tags = result.tags ?? [];
  const scope = tags.includes(GLOBAL_TAG) ? "global" : "project";
  const mentionedAt = result.mentioned_at ?? new Date(0).toISOString();
  return {
    id: result.document_id ?? result.id,
    content: result.text,
    scope,
    project:
      scope === "project" && typeof metadata.mem_agent_project === "string"
        ? metadata.mem_agent_project || null
        : null,
    kind: kindFrom(metadata.mem_agent_kind ?? result.context),
    tags: tags.filter((tag) => !tag.startsWith(RESERVED_TAG_PREFIX)),
    importance: Number(metadata.mem_agent_importance ?? 3) || 3,
    source: metadata.mem_agent_source || null,
    metadata: {
      ...jsonMetadata(metadata.mem_agent_metadata),
      providerFactId: result.id,
      ...(result.occurred_start ? { occurredAt: result.occurred_start } : {}),
    },
    createdAt: mentionedAt,
    updatedAt: mentionedAt,
    lastAccessedAt: null,
    accessCount: 0,
  };
}

function scopeGroups(scope: RecallScope, project?: string): Array<TagGroupLeaf | TagGroupOrInput> {
  const global: TagGroupLeaf = { tags: [GLOBAL_TAG], match: "all_strict" };
  if (scope === "global" || !project) return [global];
  const local: TagGroupLeaf = { tags: [projectTag(project)], match: "all_strict" };
  return scope === "project" ? [local] : [{ or: [global, local] }];
}

function wrapHindsightError(message: string, error: unknown): MemoryBackendError {
  const status = error instanceof HindsightError ? error.statusCode : undefined;
  return new MemoryBackendError(
    status ? `${message} (HTTP ${status}).` : message,
    status === 404 ? "NOT_FOUND" : "BACKEND_UNAVAILABLE",
    { cause: error },
  );
}

export class HindsightMemoryBackend implements MemoryBackend {
  readonly name = "hindsight";
  private readonly client: HindsightClient;

  constructor(
    baseUrl: string,
    private readonly bankId: string,
    apiKey?: string,
  ) {
    this.client = new HindsightClient({
      baseUrl,
      ...(apiKey ? { apiKey } : {}),
      userAgent: "mem-agent-plugin/0.1.0",
    });
  }

  async initialize(): Promise<void> {}

  async remember(rawInput: RememberInput): Promise<RememberResult> {
    const input = normalizeRememberInput(rawInput);
    const id = input.id ?? randomUUID();
    const tags = [
      ...input.tags!,
      input.scope === "global" ? GLOBAL_TAG : projectTag(input.project!),
    ];
    try {
      const response = await this.client.retain(this.bankId, input.content, {
        context: input.kind,
        metadata: metadataStrings(input),
        documentId: id,
        tags,
        async: false,
        observationScopes: "combined",
      });
      if (!response.success) {
        throw new Error("Hindsight reported an unsuccessful retain operation.");
      }
      const memory = await this.get(id);
      return { provider: this.name, writeState: "stored", memory };
    } catch (error) {
      throw wrapHindsightError("Hindsight failed to retain memory", error);
    }
  }

  async recall(rawInput: RecallInput): Promise<MemoryMatch[]> {
    const input = normalizeRecallInput(rawInput);
    const tagGroups: Array<TagGroupLeaf | TagGroupOrInput> = [
      ...scopeGroups(input.scope, input.project),
      ...(input.tags.length > 0
        ? [{ tags: input.tags, match: "all_strict" } satisfies TagGroupLeaf]
        : []),
    ];
    try {
      const response = await this.client.recall(this.bankId, input.query, {
        types: ["world", "experience"],
        tagGroups,
        includeEntities: false,
      });
      return response.results
        .map((result) => ({
          memory: recordFromRecall(result),
          score: result.scores?.final ?? 0,
        }))
        .filter(({ memory }) => input.kinds.length === 0 || input.kinds.includes(memory.kind))
        .slice(0, input.limit);
    } catch (error) {
      throw wrapHindsightError("Hindsight recall failed", error);
    }
  }

  async get(id: string): Promise<MemoryRecord | null> {
    try {
      const document = await this.client.getDocument(this.bankId, id);
      return document ? recordFromDocument(document) : null;
    } catch (error) {
      throw wrapHindsightError("Hindsight document lookup failed", error);
    }
  }

  async list(input: ListInput): Promise<MemoryRecord[]> {
    const limit = Math.max(1, Math.min(100, Math.trunc(input.limit ?? 50)));
    const offset = Math.max(0, Math.trunc(input.offset ?? 0));
    try {
      const response = await this.client.listDocuments(this.bankId, {
        limit: Math.min(500, Math.max(limit + offset, (limit + offset) * 4)),
        offset: 0,
      });
      return (response.items as unknown as DocumentResponse[])
        .map(recordFromDocument)
        .filter((memory) => {
          const scope = input.scope ?? "both";
          const inScope =
            scope === "global"
              ? memory.scope === "global"
              : scope === "project"
                ? memory.scope === "project" && memory.project === input.project
                : memory.scope === "global" || memory.project === input.project;
          const kindMatches = !input.kinds?.length || input.kinds.includes(memory.kind);
          const tagsMatch = !input.tags?.length || input.tags.every((tag) => memory.tags.includes(tag));
          return inScope && kindMatches && tagsMatch;
        })
        .slice(offset, offset + limit);
    } catch (error) {
      throw wrapHindsightError("Hindsight document listing failed", error);
    }
  }

  async forget(id: string): Promise<boolean> {
    try {
      if (!(await this.client.getDocument(this.bankId, id))) return false;
      await this.client.deleteDocument(this.bankId, id);
      return true;
    } catch (error) {
      throw wrapHindsightError("Hindsight document deletion failed", error);
    }
  }

  async status(): Promise<BackendStatus> {
    try {
      const version = await this.client.getVersion();
      return {
        backend: this.name,
        healthy: true,
        location: this.bankId,
        capabilities: ["remember", "recall", "get", "list", "forget", "update"],
        writeConsistency: "immediate",
        details: { apiVersion: version.api_version },
      };
    } catch (error) {
      return {
        backend: this.name,
        healthy: false,
        location: this.bankId,
        capabilities: ["remember", "recall", "get", "list", "forget", "update"],
        writeConsistency: "immediate",
        details: { error: error instanceof Error ? error.message : String(error) },
      };
    }
  }

  async close(): Promise<void> {}
}
