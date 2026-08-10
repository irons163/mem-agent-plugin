import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteMemoryBackend } from "../src/backends/sqlite.js";

describe("SqliteMemoryBackend", () => {
  let directory: string;
  let backend: SqliteMemoryBackend;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "mem-agent-plugin-test-"));
    backend = new SqliteMemoryBackend(join(directory, "memory.db"));
    await backend.initialize();
  });

  afterEach(async () => {
    await backend.close();
    await rm(directory, { recursive: true, force: true });
  });

  it("stores, reads, updates, and deletes a memory", async () => {
    const createdResult = await backend.remember({
      content: "Use pnpm for this repository",
      scope: "project",
      project: "github.com/acme/widgets",
      kind: "decision",
      tags: ["tooling"],
      importance: 4,
    });
    const created = createdResult.memory!;

    expect((await backend.get(created.id))?.content).toBe("Use pnpm for this repository");

    const updatedResult = await backend.remember({
      id: created.id,
      content: "Use npm for this repository",
      scope: "project",
      project: "github.com/acme/widgets",
      kind: "decision",
      tags: ["tooling"],
      importance: 5,
    });
    const updated = updatedResult.memory!;
    expect(updated.createdAt).toBe(created.createdAt);
    expect(updated.content).toBe("Use npm for this repository");

    expect(await backend.forget(created.id)).toBe(true);
    expect(await backend.get(created.id)).toBeNull();
  });

  it("keeps project memories isolated while sharing global memories", async () => {
    await backend.remember({
      content: "Project alpha uses PostgreSQL",
      scope: "project",
      project: "alpha",
      kind: "fact",
    });
    await backend.remember({
      content: "Project beta uses SQLite",
      scope: "project",
      project: "beta",
      kind: "fact",
    });
    await backend.remember({
      content: "Prefer concise commit messages globally",
      scope: "global",
      kind: "preference",
    });

    const alpha = await backend.recall({ query: "Project PostgreSQL", project: "alpha" });
    expect(alpha).toHaveLength(1);
    expect(alpha[0]?.memory.project).toBe("alpha");

    const global = await backend.recall({ query: "concise commit", project: "beta" });
    expect(global).toHaveLength(1);
    expect(global[0]?.memory.scope).toBe("global");

    const betaList = await backend.list({ project: "beta" });
    expect(betaList.map((memory) => memory.project)).not.toContain("alpha");
    expect(betaList).toHaveLength(2);
  });

  it("validates project scope and supports kind and tag filters", async () => {
    await expect(
      backend.remember({ content: "missing project", scope: "project" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await backend.remember({
      content: "The API uses cursor pagination",
      scope: "project",
      project: "alpha",
      kind: "pattern",
      tags: ["api", "pagination"],
    });
    await backend.remember({
      content: "The UI uses a blue theme",
      scope: "project",
      project: "alpha",
      kind: "preference",
      tags: ["ui"],
    });

    const results = await backend.list({
      project: "alpha",
      kinds: ["pattern"],
      tags: ["api"],
    });
    expect(results).toHaveLength(1);
    expect(results[0]?.content).toContain("cursor pagination");
  });
});
