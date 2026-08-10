import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HindsightMemoryBackend } from "../src/backends/hindsight.js";

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
}

function send(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

describe("HindsightMemoryBackend contract", () => {
  const documents = new Map<string, Record<string, unknown>>();
  let baseUrl: string;
  let backend: HindsightMemoryBackend;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const prefix = "/v1/default/banks/test-bank";
    if (request.method === "GET" && url.pathname === "/version") {
      return send(response, 200, { api_version: "test", features: {} });
    }
    if (request.method === "POST" && url.pathname === `${prefix}/memories`) {
      const payload = await body(request);
      const item = (payload.items as Array<Record<string, unknown>>)[0]!;
      const id = String(item.document_id);
      const now = new Date().toISOString();
      documents.set(id, {
        id,
        bank_id: "test-bank",
        original_text: item.content,
        content_hash: null,
        created_at: now,
        updated_at: now,
        memory_unit_count: 1,
        tags: item.tags,
        document_metadata: item.metadata,
        retain_params: { context: item.context, metadata: item.metadata },
      });
      return send(response, 200, {
        success: true,
        bank_id: "test-bank",
        items_count: 1,
        async: false,
      });
    }
    if (request.method === "POST" && url.pathname === `${prefix}/memories/recall`) {
      const document = [...documents.values()][0];
      return send(response, 200, {
        results: document
          ? [
              {
                id: "fact-1",
                text: document.original_text,
                type: "world",
                context: "decision",
                mentioned_at: document.created_at,
                document_id: document.id,
                metadata: document.document_metadata,
                tags: document.tags,
                scores: { final: 0.8 },
              },
            ]
          : [],
      });
    }
    if (request.method === "GET" && url.pathname === `${prefix}/documents`) {
      return send(response, 200, {
        items: [...documents.values()],
        total: documents.size,
        limit: 100,
        offset: 0,
      });
    }
    const documentMatch = url.pathname.match(new RegExp(`^${prefix}/documents/([^/]+)$`));
    if (documentMatch) {
      const id = decodeURIComponent(documentMatch[1]!);
      if (request.method === "GET") {
        const document = documents.get(id);
        return send(response, document ? 200 : 404, document ?? { detail: "not found" });
      }
      if (request.method === "DELETE") {
        const deleted = documents.delete(id);
        return send(response, deleted ? 200 : 404, { memory_units_deleted: deleted ? 1 : 0 });
      }
    }
    send(response, 404, { detail: `${request.method} ${url.pathname}` });
  });

  beforeEach(async () => {
    documents.clear();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test server address.");
    baseUrl = `http://127.0.0.1:${address.port}`;
    backend = new HindsightMemoryBackend(baseUrl, "test-bank");
    await backend.initialize();
  });

  afterEach(async () => {
    await backend.close();
    server.close();
    await once(server, "close");
  });

  it("maps canonical ids, scope, recall, listing, status, and deletion", async () => {
    const stored = await backend.remember({
      content: "Use semantic releases",
      scope: "global",
      kind: "decision",
      tags: ["release"],
      metadata: { rationale: "consistent changelogs" },
    });
    expect(stored.writeState).toBe("stored");
    expect(stored.memory?.scope).toBe("global");

    const recalled = await backend.recall({ query: "releases", scope: "global" });
    expect(recalled[0]?.memory.id).toBe(stored.memory?.id);
    expect(recalled[0]?.memory.metadata.providerFactId).toBe("fact-1");
    expect(recalled[0]?.score).toBe(0.8);

    expect(await backend.list({ scope: "global" })).toHaveLength(1);
    expect((await backend.status()).healthy).toBe(true);
    expect(await backend.forget(stored.memory!.id)).toBe(true);
    expect(await backend.get(stored.memory!.id)).toBeNull();
  });

  it("rejects caller-supplied scope tags", async () => {
    await expect(
      backend.remember({
        content: "Project-only context",
        scope: "project",
        project: "acme/private-project",
        tags: ["mem-agent:scope:global"],
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
