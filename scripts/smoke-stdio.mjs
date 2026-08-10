import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const dataDir = await mkdtemp(join(tmpdir(), "mem-agent-plugin-smoke-"));
const client = new Client({ name: "mem-agent-smoke", version: "1.0.0" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [process.env.MEM_AGENT_SMOKE_SERVER ?? resolve("dist/server.js")],
  env: { ...process.env, MEM_AGENT_DATA_DIR: dataDir, MEM_AGENT_BACKEND: "sqlite" },
  stderr: "pipe",
});

try {
  await client.connect(transport);
  const tools = await client.listTools();
  if (!tools.tools.some((tool) => tool.name === "memory_remember")) {
    throw new Error("Bundled stdio server did not expose memory tools.");
  }
  const status = await client.callTool({ name: "memory_status", arguments: {} });
  if (status.isError) throw new Error("Bundled stdio server status failed.");
  console.log(`Bundled stdio MCP smoke test passed (${tools.tools.length} tools).`);
} finally {
  await client.close();
  await rm(dataDir, { recursive: true, force: true });
}
