import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type BackendName = "sqlite" | "graphiti" | "hindsight";

export interface AppConfig {
  backend: BackendName;
  dataDir: string;
  sqlitePath: string;
  graphitiUrl?: string;
  graphitiGroupPrefix: string;
  hindsightUrl?: string;
  hindsightApiKey?: string;
  hindsightBankId?: string;
}

function defaultDataDir(): string {
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "mem-agent-plugin");
  }
  if (process.platform === "win32") {
    return join(
      process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
      "mem-agent-plugin",
    );
  }
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "mem-agent-plugin");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const backendValue = (env.MEM_AGENT_BACKEND ?? "sqlite").toLowerCase();
  if (!["sqlite", "graphiti", "hindsight"].includes(backendValue)) {
    throw new Error(
      `Invalid MEM_AGENT_BACKEND '${backendValue}'. Expected sqlite, graphiti, or hindsight.`,
    );
  }

  const dataDir = resolve(env.MEM_AGENT_DATA_DIR ?? env.PLUGIN_DATA ?? defaultDataDir());
  return {
    backend: backendValue as BackendName,
    dataDir,
    sqlitePath: resolve(env.MEM_AGENT_SQLITE_PATH ?? join(dataDir, "memory.db")),
    ...(env.GRAPHITI_URL ? { graphitiUrl: env.GRAPHITI_URL } : {}),
    graphitiGroupPrefix: env.GRAPHITI_GROUP_PREFIX?.trim() || "mem-agent",
    ...(backendValue === "hindsight" || env.HINDSIGHT_API_URL
      ? { hindsightUrl: (env.HINDSIGHT_API_URL ?? "http://localhost:8888").replace(/\/$/, "") }
      : {}),
    ...(env.HINDSIGHT_API_KEY ? { hindsightApiKey: env.HINDSIGHT_API_KEY } : {}),
    ...(backendValue === "hindsight" || env.HINDSIGHT_BANK_ID
      ? { hindsightBankId: env.HINDSIGHT_BANK_ID?.trim() || "mem-agent" }
      : {}),
  };
}
