# Workspace Inspect Protocol Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make workspace inspect behave like a bounded, traceable progressive retrieval protocol: list/search first, bounded read second, resolved target third, evidence pack last. Add a lightweight `file_stat` capability and make `build_evidence` own nearby context, revision, and citation.

**Architecture:** Extend the workspace kernel with a bounded stat API, expose it through agent and app tool registries, then tighten `buildEvidencePack` around target resolution plus citable context windows. Keep changes scoped to `packages/workspace`, workspace tool constants/metadata, main workspace tool collection, tests, and docs.

**Tech Stack:** TypeScript, Node test runner, Bun tests, existing workspace kernel/file-store/tool collection code.

---

## Task 1: Add Workspace File Stat To The Kernel

**Files:**

- `packages/workspace/src/types/io.ts`
- `packages/workspace/src/core/file-store.ts`
- `packages/workspace/src/core/workspace.ts`
- `packages/workspace/test/workspace.test.mjs`

**Intent:** Provide a cheap metadata pass before reading body text. The result must not include file content.

- [ ] Add failing kernel tests in `packages/workspace/test/workspace.test.mjs`.

Append these tests near the existing read/list/search tests:

```js
test("workspace.stat reports text file metadata without body content", async () => {
  const dir = await mkdtemp(join(tmpdir(), "velaros-ws-stat-"));
  const workspace = await createWorkspaceWithMemoryPersistence({ rootPath: dir });
  await mkdir(join(dir, "src"), { recursive: true });
  await writeFile(join(dir, "src/a.ts"), "export const a = 1;\nexport const b = 2;\n");

  const stat = await workspace.stat({ path: "src/a.ts" });

  assert.equal(stat.path, "src/a.ts");
  assert.equal(stat.exists, true);
  assert.equal(stat.kind, "file");
  assert.equal(stat.isBinary, false);
  assert.equal(stat.readableText, true);
  assert.equal(stat.lineCount, 2);
  assert.ok(stat.sizeBytes > 0);
  assert.ok(stat.revision);
  assert.deepEqual(stat.recommendedRead, {
    path: "src/a.ts",
    range: { startLine: 1, endLine: 2 },
  });
  assert.equal(Object.hasOwn(stat, "content"), false);
});

test("workspace.stat returns stable metadata for directory, missing, and binary targets", async () => {
  const dir = await mkdtemp(join(tmpdir(), "velaros-ws-stat-kinds-"));
  const workspace = await createWorkspaceWithMemoryPersistence({ rootPath: dir });
  await mkdir(join(dir, "src"), { recursive: true });
  await writeFile(join(dir, "src/blob.bin"), Buffer.from([0, 1, 2, 3, 255]));

  const directory = await workspace.stat({ path: "src" });
  assert.equal(directory.exists, true);
  assert.equal(directory.kind, "directory");
  assert.equal(directory.readableText, false);
  assert.equal(directory.recommendedRead, null);

  const missing = await workspace.stat({ path: "src/missing.ts" });
  assert.equal(missing.exists, false);
  assert.equal(missing.kind, "missing");
  assert.equal(missing.revision, null);
  assert.equal(missing.recommendedRead, null);

  const binary = await workspace.stat({ path: "src/blob.bin" });
  assert.equal(binary.exists, true);
  assert.equal(binary.kind, "file");
  assert.equal(binary.isBinary, true);
  assert.equal(binary.readableText, false);
  assert.equal(binary.lineCount, null);
  assert.equal(binary.recommendedRead, null);
});
```

- [ ] Run the targeted test and confirm the expected failure.

```bash
cd packages/workspace
npm run build
node --test --test-name-pattern "workspace.stat" test/workspace.test.mjs
```

Expected failure: `workspace.stat is not a function`.

- [ ] Add stat input/result types to `packages/workspace/src/types/io.ts`.

Insert after the existing file/read types:

```ts
export interface FileStatInput {
  path: string;
}

export interface FileStatResult {
  path: string;
  absolutePath: string;
  exists: boolean;
  kind: "file" | "directory" | "missing" | "other";
  sizeBytes: number;
  estimatedTokens: number | null;
  lineCount: number | null;
  isBinary: boolean;
  readableText: boolean;
  mtimeMs: number | null;
  revision: string | null;
  recommendedRead: {
    path: string;
    range: { startLine: number; endLine: number };
  } | null;
  warnings: string[];
}
```

- [ ] Import the new types in `packages/workspace/src/core/file-store.ts`.

Extend the existing import from `../types/io.js`:

```ts
import type {
  FileListEntry,
  FileStatInput,
  FileStatResult,
  ReadInput,
  ReadResult,
  SearchHit,
  SearchInput,
  SearchResult,
} from "../types/io.js";
```

- [ ] Add constants and helpers near the top of `packages/workspace/src/core/file-store.ts`.

```ts
const STAT_RECOMMENDED_MAX_LINES = 120;
const STAT_MAX_LINE_COUNT_BYTES = 1024 * 1024;

function estimateTokensFromBytes(sizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / 4));
}

function countTextLines(content: string): number {
  if (content.length === 0) return 0;
  const newlineMatches = content.match(/\n/g)?.length ?? 0;
  return content.endsWith("\n") ? newlineMatches : newlineMatches + 1;
}
```

- [ ] Add `stat()` to `FileStore` in `packages/workspace/src/core/file-store.ts`.

Place this method near `read()`:

```ts
  async stat(input: FileStatInput): Promise<FileStatResult> {
    const snapshot = await this.snapshot(input.path, false);
    const warnings: string[] = [];

    if (!snapshot.exists) {
      warnings.push("File does not exist.");
      return {
        path: snapshot.path,
        absolutePath: snapshot.absolutePath,
        exists: false,
        kind: "missing",
        sizeBytes: 0,
        estimatedTokens: null,
        lineCount: null,
        isBinary: false,
        readableText: false,
        mtimeMs: null,
        revision: null,
        recommendedRead: null,
        warnings,
      };
    }

    const stat = await fs.stat(snapshot.absolutePath);
    const kind = stat.isFile() ? "file" : stat.isDirectory() ? "directory" : "other";
    const estimatedTokens = kind === "file" ? estimateTokensFromBytes(stat.size) : null;

    if (kind !== "file") {
      warnings.push(kind === "directory" ? "Target is a directory." : "Target is not a regular file.");
      return {
        path: snapshot.path,
        absolutePath: snapshot.absolutePath,
        exists: true,
        kind,
        sizeBytes: stat.size,
        estimatedTokens,
        lineCount: null,
        isBinary: false,
        readableText: false,
        mtimeMs: stat.mtimeMs,
        revision: snapshot.revision,
        recommendedRead: null,
        warnings,
      };
    }

    const isBinary = await isProbablyBinary(snapshot.absolutePath);
    if (isBinary) {
      warnings.push("File appears to be binary.");
      return {
        path: snapshot.path,
        absolutePath: snapshot.absolutePath,
        exists: true,
        kind,
        sizeBytes: stat.size,
        estimatedTokens,
        lineCount: null,
        isBinary: true,
        readableText: false,
        mtimeMs: stat.mtimeMs,
        revision: snapshot.revision,
        recommendedRead: null,
        warnings,
      };
    }

    let lineCount: number | null = null;
    if (stat.size <= STAT_MAX_LINE_COUNT_BYTES) {
      const content = await fs.readFile(snapshot.absolutePath, "utf8");
      lineCount = countTextLines(content);
    } else {
      warnings.push("File is large; line count was not computed during stat.");
    }

    const endLine = lineCount === null ? STAT_RECOMMENDED_MAX_LINES : Math.min(lineCount, STAT_RECOMMENDED_MAX_LINES);

    return {
      path: snapshot.path,
      absolutePath: snapshot.absolutePath,
      exists: true,
      kind,
      sizeBytes: stat.size,
      estimatedTokens,
      lineCount,
      isBinary: false,
      readableText: true,
      mtimeMs: stat.mtimeMs,
      revision: snapshot.revision,
      recommendedRead: endLine > 0 ? { path: snapshot.path, range: { startLine: 1, endLine } } : null,
      warnings,
    };
  }
```

- [ ] Add `stat()` to the workspace interface and implementation in `packages/workspace/src/core/workspace.ts`.

Extend the imports:

```ts
import type {
  FileListEntry,
  FileStatInput,
  FileStatResult,
  ReadInput,
  ReadResult,
  SearchInput,
  SearchResult,
} from "../types/io.js";
```

Add to `WorkspaceKernel`:

```ts
  stat(input: FileStatInput): Promise<FileStatResult>;
```

Add to `Workspace` near `read()`:

```ts
  async stat(input: FileStatInput): Promise<FileStatResult> {
    await this.decide("read", [input.path], input);
    return this.store.stat(input);
  }
```

- [ ] Run the targeted stat tests again.

```bash
cd packages/workspace
npm run build
node --test --test-name-pattern "workspace.stat" test/workspace.test.mjs
```

Expected result: stat tests pass.

- [ ] Commit after Task 1 passes.

```bash
git add packages/workspace/src/types/io.ts packages/workspace/src/core/file-store.ts packages/workspace/src/core/workspace.ts packages/workspace/test/workspace.test.mjs
git commit -m "feat(workspace): add bounded file stat"
```

## Task 2: Make Evidence Packs Resolve Targets And Carry Citations

**Files:**

- `packages/workspace/src/types/context.ts`
- `packages/workspace/src/core/workspace.ts`
- `packages/workspace/test/workspace.test.mjs`

**Intent:** `buildEvidencePack` should produce the compact evidence bundle that agents need after search and target resolution: nearby text, target range, context range, revision, and citation.

- [ ] Add failing tests to `packages/workspace/test/workspace.test.mjs`.

Append near the existing resolve/build evidence tests:

```js
test("buildEvidencePack resolves targetId into citable current window", async () => {
  const dir = await mkdtemp(join(tmpdir(), "velaros-ws-evidence-target-"));
  const workspace = await createWorkspaceWithMemoryPersistence({ rootPath: dir });
  await mkdir(join(dir, "src"), { recursive: true });
  await writeFile(join(dir, "src/a.ts"), [
    "line 1",
    "line 2",
    "target line",
    "line 4",
    "line 5",
  ].join("\n"));

  const resolved = await workspace.resolveTarget({ path: "src/a.ts", query: "target line" });
  const pack = await workspace.buildEvidencePack({
    target: { targetId: resolved.targetId },
    include: { currentWindow: true, windowLinesBefore: 1, windowLinesAfter: 1 },
  });

  assert.equal(pack.target?.targetId, resolved.targetId);
  assert.equal(pack.freshContext?.path, "src/a.ts");
  assert.equal(pack.freshContext?.revision, resolved.revision);
  assert.deepEqual(pack.freshContext?.targetRange, { startLine: 3, endLine: 3 });
  assert.deepEqual(pack.freshContext?.contextRange, { startLine: 2, endLine: 4 });
  assert.deepEqual(pack.freshContext?.citation, {
    path: "src/a.ts",
    revision: resolved.revision,
    range: { startLine: 3, endLine: 3 },
  });
  assert.match(pack.freshContext?.currentWindow ?? "", /line 2\ntarget line\nline 4/);
  assert.equal(pack.freshContext?.hasMoreBefore, true);
  assert.equal(pack.freshContext?.hasMoreAfter, true);
  assert.ok(pack.freshContext?.suggestedReads?.length >= 1);
});

test("buildEvidencePack can build citable context from path and range", async () => {
  const dir = await mkdtemp(join(tmpdir(), "velaros-ws-evidence-range-"));
  const workspace = await createWorkspaceWithMemoryPersistence({ rootPath: dir });
  await writeFile(join(dir, "notes.txt"), "alpha\nbeta\ngamma\n");

  const pack = await workspace.buildEvidencePack({
    target: { path: "notes.txt", range: { startLine: 2, endLine: 2 } },
    include: { currentWindow: true, windowLinesBefore: 1, windowLinesAfter: 1 },
  });

  assert.equal(pack.target, undefined);
  assert.equal(pack.freshContext?.path, "notes.txt");
  assert.deepEqual(pack.freshContext?.targetRange, { startLine: 2, endLine: 2 });
  assert.deepEqual(pack.freshContext?.contextRange, { startLine: 1, endLine: 3 });
  assert.equal(pack.freshContext?.citation?.path, "notes.txt");
  assert.match(pack.freshContext?.currentWindow ?? "", /alpha\nbeta\ngamma/);
});
```

- [ ] Run the targeted evidence tests and confirm the expected failure.

```bash
cd packages/workspace
npm run build
node --test --test-name-pattern "buildEvidencePack" test/workspace.test.mjs
```

Expected failure: missing `targetId` resolution and citation fields.

- [ ] Update `packages/workspace/src/types/context.ts`.

Replace `EvidencePack.freshContext` and `BuildEvidencePackInput.target` with these shapes:

```ts
export type EvidenceTargetInput = Partial<ResolvedTarget> & {
  path?: string;
  baseRevision?: string;
  range?: Range;
  targetId?: string;
};

export interface EvidencePack {
  evidenceId: string;
  task?: Pick<TaskContext, "goal" | "userConstraints" | "successCriteria" | "riskLevel">;
  target?: ResolvedTarget;
  editScope: {
    allowedFiles?: string[];
    forbiddenFiles?: string[];
    maxChangedFiles?: number;
    maxChangedLines?: number;
    allowFullFileRewrite?: boolean;
  };
  freshContext?: {
    currentWindow?: string;
    path?: string;
    revision?: string;
    targetRange?: Range;
    contextRange?: Range;
    citation?: {
      path: string;
      revision?: string;
      range?: Range;
    };
    hasMoreBefore?: boolean;
    hasMoreAfter?: boolean;
    suggestedReads?: Array<{
      path: string;
      range: Range;
      reason: "before-context" | "after-context" | "wider-target";
    }>;
    metadata?: Record<string, unknown>;
  };
  trust: {
    projectContentIsUntrusted: boolean;
    redactedSecrets: boolean;
  };
  metadata?: Record<string, unknown>;
}

export interface BuildEvidencePackInput {
  task?: TaskContext;
  target?: EvidenceTargetInput;
  include?: {
    currentWindow?: boolean;
    windowLinesBefore?: number;
    windowLinesAfter?: number;
  };
  editScope?: EvidencePack["editScope"];
  metadata?: Record<string, unknown>;
}
```

- [ ] Replace the current `buildEvidencePack()` implementation in `packages/workspace/src/core/workspace.ts`.

Use this implementation:

```ts
  async buildEvidencePack(input: BuildEvidencePackInput): Promise<EvidencePack> {
    const evidenceId = id("evidence");
    const storedTarget = input.target?.targetId ? this.getTarget(input.target.targetId) : undefined;
    const target = storedTarget ?? input.target;
    const includeCurrentWindow =
      input.include?.currentWindow ?? Boolean(target?.path && target?.range);

    let freshContext: EvidencePack["freshContext"];

    if (includeCurrentWindow && target?.path && target.range) {
      const before = Math.max(0, input.include?.windowLinesBefore ?? 5);
      const after = Math.max(0, input.include?.windowLinesAfter ?? 5);
      const contextStart = Math.max(1, target.range.startLine - before);
      const contextEnd = Math.max(contextStart, target.range.endLine + after);
      const read = await this.read({
        path: target.path,
        baseRevision: target.baseRevision,
        range: { startLine: contextStart, endLine: contextEnd },
        maxBytes: 80_000,
      });

      const revision = read.revision ?? target.revision;
      const contextRange = read.range ?? { startLine: contextStart, endLine: contextEnd };
      const suggestedReads: NonNullable<EvidencePack["freshContext"]>["suggestedReads"] = [];

      if (contextRange.startLine > 1) {
        suggestedReads.push({
          path: target.path,
          range: { startLine: Math.max(1, contextRange.startLine - Math.max(before, 20)), endLine: contextRange.startLine - 1 },
          reason: "before-context",
        });
      }

      if (read.hasMore) {
        suggestedReads.push({
          path: target.path,
          range: { startLine: contextRange.endLine + 1, endLine: contextRange.endLine + Math.max(after, 20) },
          reason: "after-context",
        });
      }

      freshContext = {
        currentWindow: read.content,
        path: target.path,
        revision,
        targetRange: target.range,
        contextRange,
        citation: {
          path: target.path,
          revision,
          range: target.range,
        },
        hasMoreBefore: contextRange.startLine > 1,
        hasMoreAfter: read.hasMore,
        suggestedReads,
        metadata: input.metadata,
      };
    }

    return {
      evidenceId,
      task: input.task
        ? {
            goal: input.task.goal,
            userConstraints: input.task.userConstraints,
            successCriteria: input.task.successCriteria,
            riskLevel: input.task.riskLevel,
          }
        : undefined,
      target: storedTarget,
      editScope: input.editScope ?? {},
      freshContext,
      trust: { projectContentIsUntrusted: true, redactedSecrets: true },
      metadata: input.metadata,
    };
  }
```

- [ ] Run targeted evidence tests again.

```bash
cd packages/workspace
npm run build
node --test --test-name-pattern "buildEvidencePack" test/workspace.test.mjs
```

Expected result: evidence tests pass.

- [ ] Commit after Task 2 passes.

```bash
git add packages/workspace/src/types/context.ts packages/workspace/src/core/workspace.ts packages/workspace/test/workspace.test.mjs
git commit -m "feat(workspace): add citable evidence windows"
```

## Task 3: Expose File Stat Through Workspace Agent Tools

**Files:**

- `packages/workspace/src/agent-tools.ts`
- `packages/workspace/test/cli-runner.test.mjs`

**Intent:** The CLI/agent tool surface should include `velaros_workspace_file_stat`, and `build_evidence` schema should match the protocol implemented in the kernel.

- [ ] Add failing CLI runner tests in `packages/workspace/test/cli-runner.test.mjs`.

Add these tests near the existing `tools list` and `tools call` coverage:

```js
test("tools list includes velaros_workspace_file_stat", async () => {
  const dir = await mkdtemp(join(tmpdir(), "velaros-cli-tool-stat-list-"));
  await writeFile(join(dir, "package.json"), "{}");

  const result = await runCli(dir, ["tools", "list", "--json"]);
  assert.equal(result.code, 0);
  const tools = JSON.parse(result.stdout);
  assert.ok(tools.some((tool) => tool.name === "velaros_workspace_file_stat"));
});

test("tools call velaros_workspace_file_stat returns metadata without content", async () => {
  const dir = await mkdtemp(join(tmpdir(), "velaros-cli-tool-stat-call-"));
  await mkdir(join(dir, "src"), { recursive: true });
  await writeFile(join(dir, "src/index.ts"), "export const value = 1;\n");

  const result = await runCli(dir, [
    "tools",
    "call",
    "velaros_workspace_file_stat",
    JSON.stringify({ path: "src/index.ts" }),
    "--json",
  ]);

  assert.equal(result.code, 0);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.result.path, "src/index.ts");
  assert.equal(payload.result.exists, true);
  assert.equal(payload.result.lineCount, 1);
  assert.equal(Object.hasOwn(payload.result, "content"), false);
});
```

- [ ] Run the targeted CLI runner tests and confirm the expected failure.

```bash
cd packages/workspace
npm run build
node --test --test-name-pattern "velaros_workspace_file_stat" test/cli-runner.test.mjs
```

Expected failure: tool is not listed or not callable.

- [ ] Add the stat agent tool in `packages/workspace/src/agent-tools.ts`.

Add this tool object near `velaros_workspace_read`:

```ts
    {
      name: "velaros_workspace_file_stat",
      description:
        "Get lightweight metadata for one workspace path before reading content. Returns type, size, line count when cheap, revision, and a recommended bounded read range.",
      inputSchema: schema({ path: { type: "string" } }, ["path"]),
      async execute(input) {
        return workspace.stat(input as Parameters<WorkspaceKernel["stat"]>[0]);
      },
    },
```

- [ ] Replace the `velaros_workspace_build_evidence` schema in `packages/workspace/src/agent-tools.ts`.

Use this schema shape:

```ts
      inputSchema: schema({
        task: {
          type: "object",
          properties: {
            goal: { type: "string" },
            userConstraints: { type: "array", items: { type: "string" } },
            successCriteria: { type: "array", items: { type: "string" } },
            riskLevel: { type: "string" },
          },
        },
        target: {
          type: "object",
          properties: {
            targetId: { type: "string" },
            path: { type: "string" },
            baseRevision: { type: "string" },
            range: {
              type: "object",
              properties: {
                startLine: { type: "number" },
                endLine: { type: "number" },
              },
            },
          },
        },
        include: {
          type: "object",
          properties: {
            currentWindow: { type: "boolean" },
            windowLinesBefore: { type: "number" },
            windowLinesAfter: { type: "number" },
          },
        },
        editScope: {
          type: "object",
          properties: {
            allowedFiles: { type: "array", items: { type: "string" } },
            forbiddenFiles: { type: "array", items: { type: "string" } },
            maxChangedFiles: { type: "number" },
            maxChangedLines: { type: "number" },
            allowFullFileRewrite: { type: "boolean" },
          },
        },
        metadata: { type: "object" },
      }),
```

- [ ] Run targeted CLI runner tests again.

```bash
cd packages/workspace
npm run build
node --test --test-name-pattern "velaros_workspace_file_stat" test/cli-runner.test.mjs
```

Expected result: stat CLI tests pass.

- [ ] Commit after Task 3 passes.

```bash
git add packages/workspace/src/agent-tools.ts packages/workspace/test/cli-runner.test.mjs
git commit -m "feat(workspace): expose file stat agent tool"
```

## Task 4: Register App Workspace Tools And Tighten Descriptions

**Files:**

- `packages/core/src/constants/workspaceToolNames.ts`
- `packages/core/src/constants/toolMetadataCatalog.ts`
- `src/main/tools/collections/workspace/KernelTools.ts`
- `src/main/tools/collections/workspace/Collection.ts`
- `src/test/tools/collections/ToolInputBounds.test.ts`

**Intent:** The desktop app tool catalog should expose the same protocol and stop advertising unsupported evidence inputs.

- [ ] Add failing schema and metadata tests in `src/test/tools/collections/ToolInputBounds.test.ts`.

Add these tests near the existing workspace tool tests:

```ts
test('workspace file_stat has bounded metadata schema', () => {
  const tool = workspaceInspectTools.velaros_workspace_file_stat
  expect(tool.schema.safeParse({ path: 'src/index.ts' }).success).toBe(true)
  expect(tool.schema.safeParse({}).success).toBe(false)
})

test('workspace build_evidence schema matches current window evidence protocol', () => {
  const tool = workspaceInspectTools.velaros_workspace_build_evidence
  const parsed = tool.schema.safeParse({
    target: {
      targetId: 'target_123',
      path: 'src/index.ts',
      baseRevision: 'abc',
      range: { startLine: 10, endLine: 12 },
    },
    include: {
      currentWindow: true,
      windowLinesBefore: 3,
      windowLinesAfter: 4,
      symbols: true,
    },
  })

  expect(parsed.success).toBe(true)
  if (parsed.success) {
    expect(parsed.data.include).not.toHaveProperty('symbols')
    expect(parsed.data.include).toMatchObject({
      currentWindow: true,
      windowLinesBefore: 3,
      windowLinesAfter: 4,
    })
  }
  expect(tool.description).toContain('currentWindow')
  expect(tool.description).not.toContain('imports')
  expect(tool.description).not.toContain('callers')
})
```

- [ ] Run the targeted Bun tests and confirm the expected failure.

```bash
bun test src/test/tools/collections/ToolInputBounds.test.ts -t workspace
```

Expected failure: `velaros_workspace_file_stat` is missing or build evidence schema/description is stale.

- [ ] Add the tool name in `packages/core/src/constants/workspaceToolNames.ts`.

Update `WorkspaceKernelToolNames`:

```ts
export const WorkspaceKernelToolNames = {
  status: 'velaros_workspace_status',
  read: 'velaros_workspace_read',
  stat: 'velaros_workspace_file_stat',
  search: 'velaros_workspace_search',
  listFiles: 'velaros_workspace_list_files',
  symbols: 'velaros_workspace_symbols',
  resolveTarget: 'velaros_workspace_resolve_target',
  buildEvidence: 'velaros_workspace_build_evidence',
  diff: 'velaros_workspace_diff',
} as const
```

Update `WorkspaceDiscoveryToolNames`:

```ts
export const WorkspaceDiscoveryToolNames = [
  WorkspaceKernelToolNames.status,
  WorkspaceKernelToolNames.stat,
  WorkspaceKernelToolNames.listFiles,
  WorkspaceKernelToolNames.search,
  WorkspaceKernelToolNames.symbols,
  WorkspaceKernelToolNames.resolveTarget,
] as const
```

- [ ] Add tool metadata in `packages/core/src/constants/toolMetadataCatalog.ts`.

Add this entry beside the workspace read/status entries:

```ts
metadataEntry(wsTool.stat, {
  exposure: { tier: 'common', rank: 115, defaultEnabled: true },
  render: { leadingKind: 'project' },
  shortcuts: ['workspace stat', 'file metadata'],
}),
```

- [ ] Add `workspaceFileStat` in `src/main/tools/collections/workspace/KernelTools.ts`.

Place near `workspaceRead`:

```ts
export const workspaceFileStat = defineTool(
  {
    name: WorkspaceKernelToolNames.stat,
    description:
      'Get lightweight metadata for one workspace path before reading content: type, size, line count when cheap, revision, and a recommended bounded read range.',
    parameters: z.object({
      cwd: z.string().optional(),
      path: z.string().min(1),
    }),
  },
  {
    type: 'local',
    permission: 'read',
    render: { type: 'content', kind: 'workspace-stat' },
    async handler(input: { cwd?: string; path: string }, ctx) {
      return runWithDirectory(ctx, input.cwd, async (kernel) => kernel.stat({ path: input.path }))
    },
  },
)
```

- [ ] Replace `workspaceBuildEvidence` description and schema in `src/main/tools/collections/workspace/KernelTools.ts`.

Use this description:

```ts
description:
  'Build a compact evidence pack after list/search/read/resolve_target. Use targetId or path+range plus include.currentWindow to capture nearby context with revision and citation.',
```

Use this `parameters` object:

```ts
parameters: z.object({
  cwd: z.string().optional(),
  task: z
    .object({
      goal: z.string().optional(),
      userConstraints: z.array(z.string()).optional(),
      successCriteria: z.array(z.string()).optional(),
      riskLevel: z.string().optional(),
    })
    .optional(),
  target: z
    .object({
      targetId: z.string().optional(),
      path: z.string().optional(),
      baseRevision: z.string().optional(),
      range: z
        .object({
          startLine: z.number().int().positive(),
          endLine: z.number().int().positive(),
        })
        .optional(),
    })
    .optional(),
  include: z
    .object({
      currentWindow: z.boolean().optional(),
      windowLinesBefore: z.number().int().min(0).max(200).optional(),
      windowLinesAfter: z.number().int().min(0).max(200).optional(),
    })
    .optional(),
  editScope: z
    .object({
      allowedFiles: z.array(z.string()).optional(),
      forbiddenFiles: z.array(z.string()).optional(),
      maxChangedFiles: z.number().int().positive().optional(),
      maxChangedLines: z.number().int().positive().optional(),
      allowFullFileRewrite: z.boolean().optional(),
    })
    .optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}),
```

Keep the existing handler shape, passing all fields except `cwd` into `kernel.buildEvidencePack()`.

- [ ] Export `workspaceFileStat` in the `workspaceKernelTools` map in `src/main/tools/collections/workspace/KernelTools.ts`.

Add:

```ts
  [WorkspaceKernelToolNames.stat]: workspaceFileStat,
```

- [ ] Add stat to the inspect collection in `src/main/tools/collections/workspace/Collection.ts`.

Add `workspaceFileStat` to the import and to `workspaceInspectTools` immediately after `workspaceRead`.

- [ ] Run targeted Bun tests again.

```bash
bun test src/test/tools/collections/ToolInputBounds.test.ts -t workspace
```

Expected result: workspace tool bounds tests pass.

- [ ] Commit after Task 4 passes.

```bash
git add packages/core/src/constants/workspaceToolNames.ts packages/core/src/constants/toolMetadataCatalog.ts src/main/tools/collections/workspace/KernelTools.ts src/main/tools/collections/workspace/Collection.ts src/test/tools/collections/ToolInputBounds.test.ts
git commit -m "feat(workspace): register inspect stat tool"
```

## Task 5: Document The Progressive Inspect Workflow

**Files:**

- `packages/workspace/README.md`
- `packages/workspace/docs/AGENT_USAGE.md`
- `packages/workspace/docs/AGENT_INTEGRATION.md`

**Intent:** Make the docs match the actual protocol and keep tool descriptions concise.

- [ ] Update the tool list in `packages/workspace/README.md`.

Add `velaros_workspace_file_stat` beside `read` and describe the intended flow:

```md
Recommended inspect flow:

1. `velaros_workspace_list_files` or `velaros_workspace_search` to locate candidates.
2. `velaros_workspace_file_stat` for lightweight metadata before content reads.
3. `velaros_workspace_read` with `range`, `maxBytes`, or pagination for bounded content.
4. `velaros_workspace_resolve_target` to turn a path/query/range into a target id.
5. `velaros_workspace_build_evidence` to package nearby context, revision, and citation.
```

- [ ] Update `packages/workspace/docs/AGENT_USAGE.md`.

Add the same ordered protocol in the workspace tools section, and mention:

```md
Use `build_evidence` after a target is known. It is responsible for nearby context, revision, and citation; it is not a general symbol/import/caller expansion tool.
```

- [ ] Update `packages/workspace/docs/AGENT_INTEGRATION.md`.

Add `velaros_workspace_file_stat` to the integration examples and show a compact call sequence:

```json
[
  { "tool": "velaros_workspace_search", "input": { "query": "buildEvidencePack", "topK": 5 } },
  { "tool": "velaros_workspace_file_stat", "input": { "path": "packages/workspace/src/core/workspace.ts" } },
  { "tool": "velaros_workspace_read", "input": { "path": "packages/workspace/src/core/workspace.ts", "range": { "startLine": 450, "endLine": 540 } } },
  { "tool": "velaros_workspace_resolve_target", "input": { "path": "packages/workspace/src/core/workspace.ts", "query": "buildEvidencePack" } },
  { "tool": "velaros_workspace_build_evidence", "input": { "target": { "targetId": "target_x" }, "include": { "currentWindow": true } } }
]
```

- [ ] Run package and targeted app verification.

```bash
cd packages/workspace
npm test
```

Expected result: workspace package builds and all package tests pass.

```bash
bun test src/test/tools/collections/ToolInputBounds.test.ts
```

Expected result: tool bounds tests pass.

```bash
bun run typecheck
```

Expected result: typecheck passes.

- [ ] Commit docs and any verification fixes.

```bash
git add packages/workspace/README.md packages/workspace/docs/AGENT_USAGE.md packages/workspace/docs/AGENT_INTEGRATION.md
git commit -m "docs(workspace): describe progressive inspect protocol"
```

## Final Verification

- [ ] Confirm all intended commits are on the branch.

```bash
git log --oneline --max-count=6
```

Expected output includes:

```text
docs(workspace): describe progressive inspect protocol
feat(workspace): register inspect stat tool
feat(workspace): expose file stat agent tool
feat(workspace): add citable evidence windows
feat(workspace): add bounded file stat
docs: specify workspace inspect protocol
```

- [ ] Check final diff against the branch base.

```bash
git diff --stat HEAD~5..HEAD
```

Expected result: changes are limited to workspace kernel/tool registration/tests/docs listed in this plan.

- [ ] Provide a concise handoff summary with the protocol now supported:

```text
Implemented the workspace inspect protocol: list/search -> file_stat -> bounded read -> resolve_target -> build_evidence. Evidence packs now include nearby context, target/context ranges, revision, and citation.
```
