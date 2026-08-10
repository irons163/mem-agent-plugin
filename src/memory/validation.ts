import { MemoryBackendError } from "./backend.js";
import type { MemoryKind, RecallInput, RecallScope, RememberInput } from "./types.js";

const MAX_CONTENT_LENGTH = 100_000;
const MAX_TAGS = 32;
const RESERVED_TAG_PREFIX = "mem-agent:";

export function normalizeRememberInput(input: RememberInput): RememberInput {
  const content = input.content.trim();
  if (!content) {
    throw new MemoryBackendError("Memory content must not be empty.", "INVALID_INPUT");
  }
  if (content.length > MAX_CONTENT_LENGTH) {
    throw new MemoryBackendError(
      `Memory content exceeds ${MAX_CONTENT_LENGTH} characters.`,
      "INVALID_INPUT",
    );
  }
  if (input.scope === "project" && !input.project?.trim()) {
    throw new MemoryBackendError(
      "A project identifier is required for project-scoped memory.",
      "INVALID_INPUT",
    );
  }

  const tags = [...new Set((input.tags ?? []).map((tag) => tag.trim()).filter(Boolean))];
  if (tags.length > MAX_TAGS) {
    throw new MemoryBackendError(`At most ${MAX_TAGS} tags are allowed.`, "INVALID_INPUT");
  }
  if (tags.some((tag) => tag.toLowerCase().startsWith(RESERVED_TAG_PREFIX))) {
    throw new MemoryBackendError(
      `Tags beginning with '${RESERVED_TAG_PREFIX}' are reserved for memory scope isolation.`,
      "INVALID_INPUT",
    );
  }

  return {
    ...(input.id ? { id: input.id } : {}),
    content,
    scope: input.scope,
    ...(input.scope === "project" ? { project: input.project!.trim() } : {}),
    kind: input.kind ?? "other",
    tags,
    importance: Math.max(1, Math.min(5, Math.trunc(input.importance ?? 3))),
    ...(input.source?.trim() ? { source: input.source.trim() } : {}),
    metadata: input.metadata ?? {},
  };
}

interface NormalizedRecallInput {
  query: string;
  scope: RecallScope;
  project?: string;
  kinds: MemoryKind[];
  tags: string[];
  limit: number;
}

export function normalizeRecallInput(input: RecallInput): NormalizedRecallInput {
  return {
    query: input.query.trim(),
    scope: input.scope ?? "both",
    ...(input.project?.trim() ? { project: input.project.trim() } : {}),
    kinds: input.kinds ?? [],
    tags: [...new Set((input.tags ?? []).map((tag) => tag.trim()).filter(Boolean))],
    limit: Math.max(1, Math.min(100, Math.trunc(input.limit ?? 10))),
  };
}

export function ftsQuery(raw: string): string | null {
  const tokens = raw.normalize("NFKC").match(/[\p{L}\p{N}_-]+/gu) ?? [];
  const unique = [...new Set(tokens)].slice(0, 24);
  if (unique.length === 0) return null;
  return unique.map((token) => `"${token.replaceAll('"', '""')}"*`).join(" AND ");
}
