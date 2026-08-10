import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod/v4";
import { createBackend } from "./backends/factory.js";
import { loadConfig } from "./config.js";
import { MemoryBackendError, type MemoryBackend } from "./memory/backend.js";

const kindSchema = z.enum(["fact", "decision", "preference", "pattern", "context", "other"]);
const scopeSchema = z.enum(["project", "global"]);
const recallScopeSchema = z.enum(["project", "global", "both"]);
const metadataSchema = z.record(z.string(), z.json());

function success(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}

function failure(error: unknown) {
  const payload =
    error instanceof MemoryBackendError
      ? { error: error.code, message: error.message }
      : { error: "INTERNAL_ERROR", message: error instanceof Error ? error.message : String(error) };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

export function createMcpServer(backend: MemoryBackend): McpServer {
  const server = new McpServer({ name: "mem-agent-plugin", version: "0.1.0" });

  server.registerTool(
    "memory_remember",
    {
      description:
        "Store or update a durable memory. Never store secrets. Use project scope with a stable project identifier, or global scope for cross-project preferences and facts.",
      inputSchema: {
        id: z.string().min(1).optional().describe("Existing memory id to update; omit to create."),
        content: z.string().min(1).max(100_000).describe("Durable fact, decision, or context."),
        scope: scopeSchema.default("project"),
        project: z
          .string()
          .min(1)
          .optional()
          .describe("Stable repository URL/name or absolute workspace path for project scope."),
        kind: kindSchema.default("other"),
        tags: z.array(z.string().min(1)).max(32).default([]),
        importance: z.number().int().min(1).max(5).default(3),
        source: z.string().optional().describe("Non-secret provenance such as task or file name."),
        metadata: metadataSchema.default({}),
      },
    },
    async (input) => {
      try {
        return success(await backend.remember(input));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "memory_recall",
    {
      description:
        "Search durable memories. With scope=both, results include global memories and project memories for the supplied project.",
      inputSchema: {
        query: z.string().min(1),
        scope: recallScopeSchema.default("both"),
        project: z.string().min(1).optional(),
        kinds: z.array(kindSchema).default([]),
        tags: z.array(z.string().min(1)).max(32).default([]),
        limit: z.number().int().min(1).max(100).default(10),
      },
    },
    async (input) => {
      try {
        return success(await backend.recall(input));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "memory_get",
    {
      description: "Fetch one durable memory by id.",
      inputSchema: { id: z.string().min(1) },
    },
    async ({ id }) => {
      try {
        const memory = await backend.get(id);
        return memory ? success(memory) : failure(new MemoryBackendError("Memory not found.", "NOT_FOUND"));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "memory_list",
    {
      description: "List recent durable memories with optional project, scope, kind, and tag filters.",
      inputSchema: {
        scope: recallScopeSchema.default("both"),
        project: z.string().min(1).optional(),
        kinds: z.array(kindSchema).default([]),
        tags: z.array(z.string().min(1)).max(32).default([]),
        limit: z.number().int().min(1).max(100).default(50),
        offset: z.number().int().min(0).default(0),
      },
    },
    async (input) => {
      try {
        return success(await backend.list(input));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "memory_forget",
    {
      description: "Permanently delete one durable memory by id.",
      inputSchema: {
        id: z.string().min(1),
        confirm: z.literal(true).describe("Must be true because deletion is permanent."),
      },
    },
    async ({ id }) => {
      try {
        return success({ id, deleted: await backend.forget(id) });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "memory_status",
    {
      description: "Report the selected memory backend, health, storage location, and record count.",
      inputSchema: {},
    },
    async () => {
      try {
        return success(await backend.status());
      } catch (error) {
        return failure(error);
      }
    },
  );

  return server;
}

async function main(): Promise<void> {
  const backend = await createBackend(loadConfig());
  const server = createMcpServer(backend);
  const shutdown = async () => {
    await server.close();
    await backend.close();
  };
  process.once("SIGINT", () => void shutdown().finally(() => process.exit(0)));
  process.once("SIGTERM", () => void shutdown().finally(() => process.exit(0)));
  await server.connect(new StdioServerTransport());
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
