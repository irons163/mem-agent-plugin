import { createHash, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { MemoryBackendError, type MemoryBackend } from "../memory/backend.js";
import type {
  BackendStatus,
  JsonValue,
  ListInput,
  MemoryMatch,
  MemoryRecord,
  RecallInput,
  RecallScope,
  RememberInput,
  RememberResult,
} from "../memory/types.js";
import { normalizeRecallInput, normalizeRememberInput } from "../memory/validation.js";

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function ensureSafeUrl(value: string): URL {
  const url = new URL(value);
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new MemoryBackendError(
      "GRAPHITI_URL must use HTTPS unless it points to a loopback host.",
      "INVALID_INPUT",
    );
  }
  return url;
}

function group(prefix: string, scope: "project" | "global", project?: string): string {
  return scope === "global" ? `${prefix}-global` : `${prefix}-project-${hash(project!)}`;
}

function groups(prefix: string, scope: RecallScope, project?: string): string[] {
  if (scope === "global" || !project) return [group(prefix, "global")];
  if (scope === "project") return [group(prefix, "project", project)];
  return [group(prefix, "global"), group(prefix, "project", project)];
}

interface GraphitiToolResult {
  isError?: boolean;
  structuredContent?: unknown;
  content?: unknown;
}

export interface GraphitiClientLike {
  connect?(transport: StreamableHTTPClientTransport): Promise<void>;
  callTool(input: { name: string; arguments: Record<string, unknown> }): Promise<GraphitiToolResult>;
  close(): Promise<void>;
}

function parseToolResult(result: GraphitiToolResult): Record<string, unknown> {
  if (result.isError) {
    throw new MemoryBackendError("Graphiti MCP tool returned an error.", "BACKEND_ERROR");
  }
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as Record<string, unknown>;
  }
  const content = Array.isArray(result.content)
    ? (result.content as Array<{ type?: string; text?: string }>)
    : [];
  const text = content.find((item) => item.type === "text" && typeof item.text === "string");
  if (text?.text) {
    try {
      const parsed = JSON.parse(text.text) as unknown;
      if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    } catch {
      return { message: text.text };
    }
  }
  return {};
}

function factRecord(fact: Record<string, unknown>, project?: string): MemoryRecord {
  const now = new Date(0).toISOString();
  return {
    id: String(fact.uuid ?? fact.id ?? randomUUID()),
    content: String(fact.fact ?? fact.name ?? fact.summary ?? ""),
    scope: project ? "project" : "global",
    project: project ?? null,
    kind: "fact",
    tags: [],
    importance: 3,
    source: "graphiti",
    metadata: {
      provider: "graphiti",
      ...(typeof fact.valid_at === "string" ? { validAt: fact.valid_at } : {}),
    } as Record<string, JsonValue>,
    createdAt: typeof fact.created_at === "string" ? fact.created_at : now,
    updatedAt: typeof fact.created_at === "string" ? fact.created_at : now,
    lastAccessedAt: null,
    accessCount: 0,
  };
}

export class GraphitiMcpBackend implements MemoryBackend {
  readonly name = "graphiti";
  private readonly client: GraphitiClientLike;
  private readonly transport: StreamableHTTPClientTransport | undefined;

  constructor(url: string, private readonly groupPrefix: string, client?: GraphitiClientLike) {
    const parsedUrl = ensureSafeUrl(url);
    this.client =
      client ??
      (new Client({ name: "mem-agent-plugin", version: "0.1.0" }) as unknown as GraphitiClientLike);
    this.transport = client ? undefined : new StreamableHTTPClientTransport(parsedUrl);
  }

  async initialize(): Promise<void> {
    try {
      if (this.transport) await this.client.connect!(this.transport);
    } catch (error) {
      throw new MemoryBackendError("Unable to connect to Graphiti MCP.", "BACKEND_UNAVAILABLE", {
        cause: error,
      });
    }
  }

  async remember(rawInput: RememberInput): Promise<RememberResult> {
    const input = normalizeRememberInput(rawInput);
    const correlationId = input.id ?? randomUUID();
    try {
      const response = parseToolResult(
        await this.client.callTool({
          name: "add_memory",
          arguments: {
            name: `mem-agent:${input.kind}:${correlationId}`,
            episode_body: input.content,
            group_id: group(this.groupPrefix, input.scope, input.project),
            source: "text",
            source_description: input.source ?? "mem-agent-plugin",
          },
        }),
      );
      if (typeof response.error === "string") {
        throw new Error(response.error);
      }
      return {
        provider: this.name,
        writeState: "accepted",
        memory: null,
        warnings: [
          "Graphiti queues writes and does not return a new episode UUID; get, update, and forget are unavailable through this preview adapter.",
          `Local correlation id: ${correlationId}`,
        ],
      };
    } catch (error) {
      throw new MemoryBackendError("Graphiti failed to queue memory.", "BACKEND_ERROR", {
        cause: error,
      });
    }
  }

  async recall(rawInput: RecallInput): Promise<MemoryMatch[]> {
    const input = normalizeRecallInput(rawInput);
    try {
      const response = parseToolResult(
        await this.client.callTool({
          name: "search_memory_facts",
          arguments: {
            query: input.query,
            group_ids: groups(this.groupPrefix, input.scope, input.project),
            max_facts: input.limit,
          },
        }),
      );
      if (typeof response.error === "string") throw new Error(response.error);
      const facts = Array.isArray(response.facts) ? response.facts : [];
      return facts
        .filter((fact): fact is Record<string, unknown> => Boolean(fact && typeof fact === "object"))
        .map((fact, index) => ({
          memory: factRecord(fact, input.scope === "global" ? undefined : input.project),
          score: 1 / (index + 1),
        }));
    } catch (error) {
      throw new MemoryBackendError("Graphiti recall failed.", "BACKEND_ERROR", { cause: error });
    }
  }

  async get(_id: string): Promise<MemoryRecord | null> {
    throw new MemoryBackendError(
      "Graphiti MCP preview cannot map a memory id to an episode.",
      "NOT_SUPPORTED",
    );
  }

  async list(_input: ListInput): Promise<MemoryRecord[]> {
    throw new MemoryBackendError(
      "Graphiti MCP preview supports search but not canonical memory listing.",
      "NOT_SUPPORTED",
    );
  }

  async forget(_id: string): Promise<boolean> {
    throw new MemoryBackendError(
      "Graphiti MCP preview cannot safely delete a canonical memory because queued writes return no episode UUID.",
      "NOT_SUPPORTED",
    );
  }

  async status(): Promise<BackendStatus> {
    try {
      const response = parseToolResult(await this.client.callTool({ name: "get_status", arguments: {} }));
      return {
        backend: this.name,
        healthy: typeof response.error !== "string",
        capabilities: ["remember", "recall"],
        writeConsistency: "eventual",
        details: { mode: "mcp-preview" },
      };
    } catch (error) {
      return {
        backend: this.name,
        healthy: false,
        capabilities: ["remember", "recall"],
        writeConsistency: "eventual",
        details: { mode: "mcp-preview", error: error instanceof Error ? error.message : String(error) },
      };
    }
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
