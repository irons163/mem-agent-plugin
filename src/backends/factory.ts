import type { AppConfig } from "../config.js";
import { MemoryBackendError, type MemoryBackend } from "../memory/backend.js";
import { SqliteMemoryBackend } from "./sqlite.js";
import { GraphitiMcpBackend } from "./graphiti.js";
import { HindsightMemoryBackend } from "./hindsight.js";

export async function createBackend(config: AppConfig): Promise<MemoryBackend> {
  let backend: MemoryBackend;
  switch (config.backend) {
    case "sqlite":
      backend = new SqliteMemoryBackend(config.sqlitePath);
      break;
    case "graphiti":
      if (!config.graphitiUrl) {
        throw new MemoryBackendError("GRAPHITI_URL is required for the Graphiti backend.", "NOT_CONFIGURED");
      }
      backend = new GraphitiMcpBackend(config.graphitiUrl, config.graphitiGroupPrefix);
      break;
    case "hindsight":
      backend = new HindsightMemoryBackend(
        config.hindsightUrl!,
        config.hindsightBankId!,
        config.hindsightApiKey,
      );
      break;
  }
  await backend.initialize();
  return backend;
}
