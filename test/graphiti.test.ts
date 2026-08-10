import { describe, expect, it } from "vitest";
import {
  GraphitiMcpBackend,
  type GraphitiClientLike,
} from "../src/backends/graphiti.js";

class FakeGraphitiClient implements GraphitiClientLike {
  calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];

  async callTool(input: { name: string; arguments: Record<string, unknown> }) {
    this.calls.push(input);
    if (input.name === "search_memory_facts") {
      return {
        structuredContent: {
          facts: [
            {
              uuid: "edge-1",
              fact: "The project uses SQLite by default",
              created_at: "2026-08-09T00:00:00Z",
            },
          ],
        },
      };
    }
    if (input.name === "get_status") return { structuredContent: { status: "ok" } };
    return { structuredContent: { message: "queued" } };
  }

  async close(): Promise<void> {}
}

describe("GraphitiMcpBackend preview contract", () => {
  it("returns an honest accepted receipt and maps search facts", async () => {
    const client = new FakeGraphitiClient();
    const backend = new GraphitiMcpBackend("http://127.0.0.1:8000/mcp/", "test", client);
    await backend.initialize();

    const receipt = await backend.remember({
      content: "The project uses SQLite by default",
      scope: "project",
      project: "acme/widgets",
      kind: "decision",
    });
    expect(receipt).toMatchObject({ provider: "graphiti", writeState: "accepted", memory: null });
    expect(receipt.warnings?.join(" ")).toContain("does not return a new episode UUID");

    const recalled = await backend.recall({
      query: "database",
      project: "acme/widgets",
      scope: "both",
    });
    expect(recalled[0]?.memory).toMatchObject({
      id: "edge-1",
      content: "The project uses SQLite by default",
      project: "acme/widgets",
    });
    const searchCall = client.calls.find((call) => call.name === "search_memory_facts");
    expect(searchCall?.arguments.group_ids).toHaveLength(2);

    await expect(backend.forget("edge-1")).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
    expect((await backend.status()).writeConsistency).toBe("eventual");
  });

  it("rejects non-loopback plaintext endpoints", () => {
    expect(
      () => new GraphitiMcpBackend("http://graphiti.example.com/mcp/", "test", new FakeGraphitiClient()),
    ).toThrow(/HTTPS/);
  });
});
