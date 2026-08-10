import { lstat, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function json(path) {
  return JSON.parse(await readFile(join(root, path), "utf8"));
}

const [plugin, mcp, pluginSchema, mcpSchema] = await Promise.all([
  json("plugin.json"),
  json("mcp.json"),
  json("schemas/agent-plugins-1.0.0-plugin.schema.json"),
  json("schemas/agent-plugins-1.0.0-mcp.schema.json"),
]);

const ajv = new Ajv2020({ allErrors: true, strict: true });
for (const [name, schema, value] of [
  ["plugin.json", pluginSchema, plugin],
  ["mcp.json", mcpSchema, mcp],
]) {
  const validate = ajv.compile(schema);
  if (!validate(value)) {
    throw new Error(`${name} is invalid:\n${JSON.stringify(validate.errors, null, 2)}`);
  }
}

for (const relativePath of ["plugin.json", "mcp.json", ".codex-plugin/plugin.json", ".mcp.json"]) {
  const stat = await lstat(join(root, relativePath));
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(`${relativePath} must be a regular, non-symlink file.`);
  }
}

for (const [name, server] of Object.entries(mcp.mcpServers)) {
  if (server.type === "stdio" && /\s/.test(server.command)) {
    throw new Error(`mcpServers.${name}.command must be one executable token.`);
  }
}

if (plugin.$schema.replace("plugin.schema.json", "mcp.schema.json") !== mcp.$schema) {
  throw new Error("plugin.json and mcp.json target different Agent Plugins versions.");
}

console.log("Portable Agent Plugins 1.0 manifests are valid.");
