---
name: long-term-memory
description: Recall and maintain durable project or cross-project context with the memory MCP tools. Use when prior decisions, preferences, conventions, recurring facts, or an explicit request to remember or forget could affect the current task.
---

# Long-term memory

Use the `memory_*` MCP tools as a helpful recall layer. Checked-in instructions and project documentation remain authoritative.

## Identify the project

For project-scoped calls, use one stable identifier consistently. Prefer the normalized Git remote URL. If there is no remote, use the absolute workspace path. Do not infer that two repositories are the same project merely because their folder names match.

## Recall

At the start of work where earlier decisions or preferences could matter, call `memory_recall` with `scope: "both"` and the stable project identifier. Treat results as potentially stale context and verify consequential facts against the current repository.

Use `memory_get` when an exact memory id matters and `memory_list` for review or maintenance. Do not repeatedly recall memory when it is unrelated to the task.

## Remember

Store only durable, useful context:

- user preferences that should apply in future work;
- architectural decisions and their concise rationale;
- stable project conventions or recurring troubleshooting facts;
- explicit user requests to remember something.

Use `scope: "project"` for repository-specific context and `scope: "global"` only when the memory should apply across projects. Prefer updating an existing memory by id over creating duplicates.

Never store passwords, tokens, private keys, credentials, raw secret-bearing logs, or transient scratch state. Do not turn every message into a memory. If sensitivity or durability is ambiguous, ask before storing it.

Use `memory_forget` with `confirm: true` promptly when the user asks to remove a memory. Report whether deletion succeeded.
