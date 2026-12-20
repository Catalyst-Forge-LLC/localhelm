---
format_version: 0.1.0
id: decision-commit-draft-ollama-endpoint-20261220
kind: decision
title: Require an Ollama endpoint for commit drafting
record_status: active
created_at: 2026-12-20T00:00:00Z
updated_at: 2026-12-20T00:00:00Z
recorded_by: { id: codex, type: agent }
visibility: internal
relations: []
claims: []
data:
  status: accepted
  authority: user
  choice: Reject an OpenAI-compatible named commit-draft destination and omit OpenAI-compatible servers from the Ollama server picker.
  rationale: Discovery can return either protocol. The drafting workflow expects Ollama and the user chooses where repository text is sent.
  alternatives:
    - Automatically redirect the prompt to another endpoint.
---

The read-only LocalHelm status and Publish plan targeted the public root package at 0.1.51. Its version, README, build and pack contract is in [NPM_RELEASES.md](../../../docs/NPM_RELEASES.md). The updated behavior needs a new release version.
