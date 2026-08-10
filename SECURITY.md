# Security policy

## Data handled by this plugin

The MCP tools accept user- or agent-supplied memory content, project identifiers, tags, provenance, and metadata. SQLite keeps that data locally. Hindsight and Graphiti send it to the configured service and, depending on that service, onward to configured LLM or embedding providers.

Never store credentials, private keys, authentication cookies, `.env` contents, or secret-bearing logs. Use an opaque project alias when a repository URL or local path is sensitive.

## Deployment guidance

- Keep SQLite database permissions limited to the current user and back it up only to trusted storage.
- Keep Graphiti's experimental MCP HTTP endpoint on loopback unless it is protected by an authenticated reverse proxy or equivalent control.
- Use HTTPS for remote Hindsight or Graphiti endpoints.
- Supply API keys through the process environment or client secret mechanism, never in `plugin.json`, `mcp.json`, `.mcp.json`, source files, or marketplace metadata.
- Review external backend retention, model-provider, telemetry, and deletion policies before use.

## Reporting

This repository does not yet publish a private security contact. Until one is added, do not open a public issue containing secrets or sensitive memory data. Share a minimal reproduction with all memory content and credentials removed.
