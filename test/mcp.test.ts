import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteMemoryBackend } from "../src/backends/sqlite.js";
import { createMcpServer } from "../src/server.js";

describe("memory MCP server", () => {
  let directory: string;
  let backend: SqliteMemoryBackend;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "mem-agent-plugin-mcp-"));
    backend = new SqliteMemoryBackend(join(directory, "memory.db"));
    await backend.initialize();
  });

  afterEach(async () => {
    await backend.close();
    await rm(directory, { recursive: true, force: true });
  });

  it("handshakes, lists tools, and stores and recalls through MCP", async () => {
    const server = createMcpServer(backend);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
      "memory_forget",
      "memory_get",
      "memory_list",
      "memory_recall",
      "memory_remember",
      "memory_status",
    ]);

    const remember = await client.callTool({
      name: "memory_remember",
      arguments: {
        content: "The release command is npm run release",
        scope: "project",
        project: "acme/release-tool",
        kind: "decision",
      },
    });
    expect(remember.isError).not.toBe(true);
    const rememberText = Array.isArray(remember.content)
      ? (remember.content.find((item) => item.type === "text") as { text?: string } | undefined)?.text
      : undefined;
    expect(JSON.parse(rememberText ?? "{}")).toMatchObject({ writeState: "stored" });

    const recall = await client.callTool({
      name: "memory_recall",
      arguments: { query: "release command", project: "acme/release-tool" },
    });
    expect(recall.isError).not.toBe(true);
    const recallText = Array.isArray(recall.content)
      ? (recall.content.find((item) => item.type === "text") as { text?: string } | undefined)?.text
      : undefined;
    expect(recallText).toContain("npm run release");

    await client.close();
    await server.close();
  });
});
