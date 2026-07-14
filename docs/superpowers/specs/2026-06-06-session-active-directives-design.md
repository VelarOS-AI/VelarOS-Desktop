# Session Active Directives Design

**Goal:** Let the agent persist explicit user constraints for the current chat session and inject them into every later prompt turn until the user or agent archives them.

**Scope:** Session only. This feature must not create global, workspace-level, or cross-session rules.

## Problem

Users often express constraints such as "禁止使用 HTML", "以后不要自动重建索引", or "这个会话里不要再开分支". These are stronger than ordinary chat history and weaker than global settings. If they remain only in transcript history, they can be lost during compaction or buried behind lower-priority recalled context. If they are stored as memory or `systemPromptAppend`, they can leak across sessions or become hard to remove.

## Design

Represent these constraints as **active directives** stored in the existing `ActiveContextStore`.

- Storage shape: `ActiveContextArtifact` with `kind: 'requirement'`, `scope: 'session'`, `status: 'active'`.
- Directive marker: `metadata.directive === true`.
- Directive type: `metadata.directiveType` is one of `prohibition`, `preference`, `process`, `requirement`, or `other`.
- Scope is always session. Tool schemas must not expose `workspace` or `global`.

Prompt construction gets a dedicated high-priority segment:

- Segment id: `runtime.session-active-directives`.
- Stability: `dynamic`.
- Source: `user`, so prompt budgeting must not trim it.
- Priority: after role/skill, before general runtime advice, memory, knowledge, project rules, and user appendix.
- Text states that these directives are explicit current-session constraints and only stop applying after an archive tool call or clear user cancellation.

## Tools

Add global builtin control tools:

- `upsert_active_directive`: add or update a session directive.
- `archive_active_directive`: archive one or more active session directives by id, title, or directive type.
- `list_active_directives`: inspect currently active session directives.

These tools are general runtime tools, not memory tools. They operate through `ctx.activeContext`, so they reuse existing session persistence and debug visibility.

## Heuristic Guidance

Do not silently store every negative sentence. The model should persist only explicit current-session rules.

Strong add signals:

- `禁止...`
- `不要再...`
- `以后不要...`
- `这个会话里...不允许...`

Strong cancel signals:

- `取消这个限制`
- `不需要这个禁令了`
- `以后可以...了`
- `刚才那条不要固定了`

Ambiguous complaints should not be persisted without asking.

## Testing

Tests must prove:

- Active directive tools are registered as builtin tools.
- Upsert forces `kind: 'requirement'` and `scope: 'session'`.
- Archive only archives directive artifacts and does not remove ordinary active requirements accidentally.
- Prompt segment injects active directives with high priority and `source: 'user'`.
- Prompt segment is not trimmed under prompt budget.
- Prompt guidance tells the model to call the directive tools for explicit add/remove requests.
