# ContextOS Tool Space Protocol

## Status

Implemented on the current branch. This is a breaking replacement for the older scattered tool-discovery helpers; there are no compatibility aliases.

## Goal

Keep the model's visible AI SDK tool set inside a fixed tool-space budget while still letting it discover and use rare tools on demand.

The runtime treats tools like operating-system pages:

- Every tool, capability, and plugin is represented by a small page-table card.
- Common control tools stay resident with full schema.
- Uncommon tools are summarized until the model explicitly pages them in.
- Each turn recomputes the AI SDK `tools` object from the resident set and the run profile budget.
- The budget is primarily schema-memory based; tool count is a soft guardrail.

## Concepts

### Page IDs

Tool-space targets are stable string IDs:

- `tool:<toolName>` for a concrete callable tool.
- `capability:<toolCategoryId>` for a tool category or virtual bundle.
- `plugin:<promptFeatureId>` for a user-enabled plugin or connector feature.

### Page State

Each page reports:

- `availability`: `visible`, `loadable`, `requires_approval`, `requires_user_action`, or `unavailable`.
- `schemaState`: `visible`, `hidden`, or `not_applicable`.
- `nextAction`: `call_tool`, `describe`, `replace_page`, `request_approval`, `request_user_action`, or `none`.
- `risk`: `none`, `read`, `write`, `execute`, `external`, or `destructive`.

### Resident Set

The resident set is the collection of tool schemas that may be exposed to the model on the next turn. It is derived from:

- default profile/category exposure;
- user-enabled categories and prompt features;
- explicit page-ins from `tool_space replace`;
- tool usage heat within the current session;
- schema character estimates from each tool's real AI SDK schema.

`maxToolSchemaChars` is the hard-ish budget. `maxToolCount` is a soft count guard with tolerance when schema size data exists, and a strict fallback only when schema size data is unavailable.

### Page-fault feedback

Page-ins only raise residency priority; they cannot exceed the byte budget. When the resident set (including explicit page-ins) overflows `maxToolSchemaChars`, lower-priority page-ins are evicted. The loop detects page-ins that were evicted this turn (`droppedTools ∩ explicit page-ins`) and injects a one-time system reminder telling the model the tool is not callable this turn and how to recover (page-out something else, or use `tool_reflect` for a one-shot call). The reminder is deduplicated per tool until the tool recovers into the resident set or is paged out, so persistent overflow does not spam history.

## Visible Control Tools

### `tool_space`

`tool_space` is the single ContextOS syscall for the tool page table.

Operations:

- `find`: intent search over page cards.
- `page`: cursor pagination over the page table.
- `read`: read page metadata and schema details without mutating state.
- `replace`: page-in and page-out targets, mutating the next-turn resident set.

For reflect-eligible targets (concrete tool pages whose availability is `visible` or `loadable` — i.e. already authorized), `read` with `detail: schema_preview` or `full` returns the tool's real JSON `inputSchema` (computed from the same surface used for AI SDK exposure), plus `reflectEligible: true`. This lets the model build valid `tool_reflect` arguments for a one-shot call without paging the tool into the fixed tool space. Unauthorized pages (`requires_approval` / `requires_user_action` / `unavailable`) and capability/plugin pages still receive only descriptive metadata, never authoritative parameters. The schema is returned as ordinary history text and does not count against the tool-exposure budget.

`replace` behavior:

- Page-in a visible tool: no-op.
- Page-in a loadable tool: mark the tool name as resident for later turns.
- Page-in a hidden tool whose category needs approval: request/enable the capability, then mark the concrete tool resident when approved.
- Page-in a capability page: enable or request the capability.
- Page-in a plugin page: return `requiresUserAction`; plugins are not silently enabled.
- Page-out a concrete tool: remove its explicit residency override.
- Page-out a capability page: disable non-protected categories; protected defaults are skipped.

### `tool_reflect`

`tool_reflect` is a hidden-style reflection proxy for one-shot calls to non-resident tools.

Rules:

- It may call an authorized hidden target without paging it into future turns.
- It refuses control tools to avoid recursive tool orchestration. "Control tool" is a single notion shared with the executor and sub-agent gating: the nested-call wrappers themselves plus any tool whose registry role is `control` (e.g. `dispatch_agent`, `update_plan`, `tool_space`). The same rule applies to `call_tool_with_timeout` and `call_tool_chain` targets/steps.
- It still runs through the normal executor, schema validation, role gates, permissions, confirmations, timeout handling, nested tool events, and audit path.
- Repeated use is a signal that the model should page the tool in with `tool_space replace`.

## Runtime Flow

```text
turn start
  -> build allowed categories/features/session overrides
  -> measure or estimate real tool schema size
  -> rank resident candidates
  -> apply maxToolSchemaChars budget and maxToolCount guard
  -> set current visible tool names
  -> build AI SDK tools from only those visible names
  -> stream model
  -> tool_space replace mutates session override state for next turn
  -> tool_reflect may execute a hidden target immediately through executor policy
```

## Prompt Contract

Stable role prompts mention only the protocol, not the full tool catalog. Runtime prompt segments may include a compact capability map, but the model must use `tool_space` for exploration and `tool_reflect` only for one-shot reflection.

The system-wide language is:

- Search or browse the page table before using rare capabilities.
- Read page metadata when the choice is ambiguous.
- Replace pages when complete schemas are needed.
- Wait until the next turn before calling newly paged-in tools.
- Ask for user action when a plugin page requires it.

## Verification

Core coverage:

- built-in tools expose `tool_space` and `tool_reflect`, and do not expose retired helper aliases;
- `find`, `page`, `read`, and `replace` cover visible, loadable, approval, plugin, page-out, and missing-page behavior;
- schema-memory run profiles keep resident tools inside the fixed budget;
- the executor allows `tool_reflect` to call an authorized hidden target but refuses control-role targets and keeps other wrappers constrained by current-turn visibility;
- `read` returns authoritative `inputSchema` for reflect-eligible tools and the session tracker reports each page-in eviction once until it recovers;
- prompt/runtime tests assert the protocol text and sub-agent control-tool filtering;
- renderer tests display `tool_space` page targets cleanly.
