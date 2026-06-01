# ContextOS Tool Space Implementation Plan

## Objective

Replace scattered tool discovery and capability-loading flows with one operating-system-style tool space:

- one public syscall: `tool_space`;
- one hidden-style reflection proxy: `tool_reflect`;
- fixed schema-memory resident set per run profile;
- dynamic AI SDK `tools` exposure each turn;
- no compatibility aliases for the retired helper family.

## Implemented Shape

### Tool Space

`tool_space` supports:

- `find`: ranked intent search over tool, capability, and plugin pages.
- `page`: cursor pagination over the page table.
- `read`: non-mutating page metadata and lightweight schema previews.
- `replace`: page-in and page-out for concrete tools, capabilities, virtual workspace bundles, and plugin pages.

Targets use:

- `tool:<toolName>`
- `capability:<toolCategoryId>`
- `plugin:<promptFeatureId>`

### Reflection Proxy

`tool_reflect` supports one-shot hidden target calls through the normal executor path. It does not make the target resident, and it refuses control tools.

### Fixed Tool Space

Run profiles now budget by schema memory:

- `tiny`: 32k schema chars, 6 tool soft guard.
- `compact`: 80k schema chars, 18 tool soft guard.
- `balanced`: 120k schema chars, 64 tool soft guard.
- `expanded`: 320k schema chars, 128 tool soft guard.

When schema size data is available, `maxToolSchemaChars` is the main budget and `maxToolCount` has tolerance. When schema size data is missing, count is the fallback guard.

### Dynamic AI SDK Exposure

The solo loop already rebuilds `allowedTools` per turn and passes only those names into `toolRegistry.toAiTools(...)`. `tool_space replace` mutates session override state, so the next loop turn remounts the AI SDK visible tools with the updated resident set.

## Verification Checklist

- Built-in tool registry exposes `tool_space` and `tool_reflect`.
- Retired helper names are absent from built-in tools.
- `tool_space` covers find, page, read, page-in, page-out, approval, workspace bundle, and plugin action cases.
- Direct page-in of a hidden tool enables its capability first, then marks the concrete tool resident.
- `tool_reflect` can call an authorized hidden target and still obeys policy, validation, timeout, and audit events.
- Run profile tests verify schema-memory budgeting, soft count tolerance, hot-tool retention, and page-in priority.
- Prompt tests verify the runtime protocol wording and sub-agent control filtering.
- Renderer summary tests show `pageIn/pageOut` targets as localized labels.

## Focused Test Commands

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts src/test/main/agent/RunProfile.test.ts src/test/main/agent/ToolExecutor.test.ts
bun test src/test/main/agent/ContextBuilder.test.ts src/test/main/agent/SoloModeAgentProfile.test.ts src/test/main/agent/CodingSessionTracker.test.ts
bun test src/test/services/agent/TurnRunnerSubAgentTools.test.ts src/test/main/agent/prompts/PromptSegmentCatalog.test.ts src/test/main/agent/PromptState.test.ts
bun test src/test/renderer/hooks/chatStreamToolState.test.ts src/test/renderer/utils/toolCallSummary.utils.test.ts
```
