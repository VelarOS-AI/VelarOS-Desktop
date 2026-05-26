import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import {
  refineContentSearchInput,
  requiredNonNegativeMaxDepth,
  requiredResultLimit,
  validateToolArgsWithNormalization,
} from '@velaros/agent-runtime'
import { browserTools } from '@velaros/browser-tools'
import { knowledgeTools, memoryRecallTools,memoryTools } from '@velaros/memory-knowledge'
import { officeTools } from '@velaros/office-tools'
import { systemTools } from '@velaros/system-tools'

import { builtinTools } from '../../../main/tools/collections/builtin/Collection'
import { richOutputTools } from '../../../main/tools/collections/richOutput/Collection'
import { widgetTools } from '../../../main/tools/collections/Widget'
import {
  workspaceEditTools,
  workspaceExecuteTools,
  workspaceInspectTools,
} from '../../../main/tools/collections/workspace/Collection'

const allBuiltinToolDefinitions = {
  ...builtinTools,
  ...workspaceInspectTools,
  ...workspaceEditTools,
  ...workspaceExecuteTools,
  ...browserTools,
  ...knowledgeTools,
  ...memoryTools,
  ...officeTools,
  ...memoryRecallTools,
  ...systemTools,
  ...widgetTools,
  ...richOutputTools,
}

interface ToolSurfaceForTest {
  schema: z.ZodType
}

function getToolSurfaces(tool: unknown): Array<[string, ToolSurfaceForTest]> {
  return Object.entries((tool as { surfaces?: Record<string, ToolSurfaceForTest> }).surfaces ?? {})
}

const globalSearchSchema = z
  .object({
    query: z.string().min(1),
    mode: z.enum(['paths', 'content']).optional(),
    limit: requiredResultLimit(200, 'limit'),
    maxDepth: requiredNonNegativeMaxDepth(16, 'maxDepth'),
    maxResultsPerFile: z.number().int().positive().max(20).optional(),
  })
  .superRefine(refineContentSearchInput)

test('velaros_workspace_read requires an upper bound and exactly one of path or paths', () => {
  assert.equal(
    workspaceInspectTools.velaros_workspace_read.schema.safeParse({
      path: 'src/index.ts',
      startLine: 10,
    }).success,
    false
  )

  assert.equal(
    workspaceInspectTools.velaros_workspace_read.schema.safeParse({
      path: 'src/index.ts',
      paths: ['a.ts'],
      maxChars: 100,
    }).success,
    false
  )

  assert.equal(
    workspaceInspectTools.velaros_workspace_read.schema.safeParse({
      path: 'src/index.ts',
      range: { endLine: 120 },
    }).success,
    true
  )

  assert.equal(
    workspaceInspectTools.velaros_workspace_read.schema.safeParse({
      paths: ['src/a.ts', 'src/b.ts'],
      maxChars: 4000,
    }).success,
    true
  )
})

test('velaros_workspace_file_stat has lightweight metadata schema', () => {
  assert.equal(
    workspaceInspectTools.velaros_workspace_file_stat.schema.safeParse({
      path: 'src/index.ts',
    }).success,
    true
  )
  assert.equal(workspaceInspectTools.velaros_workspace_file_stat.schema.safeParse({}).success, false)
})

test('velaros_workspace_build_evidence schema matches current window evidence protocol', () => {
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

  assert.equal(parsed.success, true)
  if (!parsed.success) {
    throw new Error('expected build_evidence schema to parse current window protocol')
  }
  assert.equal(Object.hasOwn(parsed.data.include ?? {}, 'symbols'), false)
  assert.deepEqual(parsed.data.include, {
    currentWindow: true,
    windowLinesBefore: 3,
    windowLinesAfter: 4,
  })
  assert.match(tool.description, /currentWindow/)
  assert.doesNotMatch(tool.description, /imports/)
  assert.doesNotMatch(tool.description, /callers/)
})

test('workspace inspect tool descriptions include the forced progressive evidence protocol', () => {
  const inspectProtocolTools = [
    'velaros_workspace_list_files',
    'velaros_workspace_search',
    'velaros_workspace_file_stat',
    'velaros_workspace_read',
    'velaros_workspace_symbols',
    'velaros_workspace_resolve_target',
    'velaros_workspace_build_evidence',
  ] as const

  for (const toolName of inspectProtocolTools) {
    const description = workspaceInspectTools[toolName].description
    assert.match(description, /强制流程/)
    assert.match(
      description,
      /list_files\/search -> file_stat\/read\(bounded\) -> resolve_target -> build_evidence/
    )
    assert.match(description, /EvidencePack/)
    assert.match(description, /citation/)
    assert.match(description, /revision/)
  }
})

test('velaros_workspace_prepare_edit schema accepts wrapped operations only', () => {
  const wrapped = workspaceEditTools.velaros_workspace_prepare_edit.schema.safeParse({
    operations: [
      {
        operation: {
          type: 'append_text',
          path: 'CHANGELOG.md',
          text: '\n- Fix workspace queueing.\n',
        },
      },
    ],
  })
  assert.equal(wrapped.success, true)

  const shorthand = workspaceEditTools.velaros_workspace_prepare_edit.schema.safeParse({
    operations: [
      {
        type: 'replace_text',
        path: 'src/app.ts',
        oldText: 'return false',
        newText: 'return true',
      },
    ],
  })
  assert.equal(shorthand.success, false)

  const jsonString = workspaceEditTools.velaros_workspace_prepare_edit.schema.safeParse({
    operations: JSON.stringify([
      {
        type: 'append_text',
        path: 'CHANGELOG.md',
        text: '\n- Keep errors structured.\n',
      },
    ]),
  })
  assert.equal(jsonString.success, false)
})

test('velaros_workspace_prepare_edit tool surfaces accept compact edit inputs', () => {
  const prepareEdit = workspaceEditTools.velaros_workspace_prepare_edit
  const preset = prepareEdit.surfaces?.preset?.schema.safeParse({
    path: 'src/app.ts',
    oldText: 'return false',
    newText: 'return true',
    baseRevision: 'rev-1',
  })
  assert.equal(preset?.success, true)
  if (!preset?.success) {
    throw new Error('expected preset surface to parse')
  }
  assert.deepEqual(prepareEdit.surfaces?.preset?.normalize?.(preset.data, null as never), {
    operations: [
      {
        operation: {
          type: 'replace_text',
          path: 'src/app.ts',
          oldText: 'return false',
          newText: 'return true',
        },
        reason: undefined,
      },
    ],
    baseRevision: 'rev-1',
    dryRun: false,
    cwd: undefined,
    confirmRisk: undefined,
  })

  const guided = prepareEdit.surfaces?.guided?.schema.safeParse({
    edits: [
      {
        type: 'append_text',
        path: 'CHANGELOG.md',
        text: '\n- Keep schemas smaller.\n',
      },
    ],
  })
  assert.equal(guided?.success, true)
})

test('workspace commit and amend schemas accept wrapped repair operations', () => {
  const commit = workspaceEditTools.velaros_workspace_commit_edit.schema.safeParse({
    operations: [
      {
        operation: {
          type: 'replace_text',
          path: 'src/app.ts',
          oldText: 'return false',
          newText: 'return true',
        },
      },
    ],
    checks: ['syntax'],
    split: 'auto',
  })
  assert.equal(commit.success, true)

  const amend = workspaceEditTools.velaros_workspace_amend_edit.schema.safeParse({
    transactionId: 'tx_123',
    operations: [
      {
        operation: {
          type: 'replace_text',
          path: 'src/app.ts',
          oldText: 'bad',
          newText: 'good',
        },
      },
    ],
  })
  assert.equal(amend.success, true)
})

test('tool argument normalizer restores JSON-string arrays and numeric scalars before schema parse', () => {
  const normalized = validateToolArgsWithNormalization(
    workspaceEditTools.velaros_workspace_prepare_edit.schema,
    {
      operations: JSON.stringify([
        {
          operation: {
            type: 'insert_text_at_anchor',
            path: 'src/app.ts',
            anchorText: 'export function run()',
            position: 'before',
            text: '// note\n',
            expectedMatches: '1',
          },
        },
      ]),
    }
  )

  assert.equal(normalized.success, true)
  if (normalized.success) {
    const operations = normalized.args.operations as Array<{
      operation: { expectedMatches?: unknown }
    }>
    assert.equal(operations[0]?.operation.expectedMatches, 1)
    assert.equal(normalized.data.operations[0]?.operation.type, 'insert_text_at_anchor')
  }

  const invalid = validateToolArgsWithNormalization(
    workspaceEditTools.velaros_workspace_prepare_edit.schema,
    {
      operations: '[not json',
    }
  )
  assert.equal(invalid.success, false)
})

test('tool argument normalizer treats missing args as an empty object for no-arg tools', () => {
  const normalized = validateToolArgsWithNormalization(z.object({}), undefined)
  assert.equal(normalized.success, true)
  if (normalized.success) {
    assert.deepEqual(normalized.args, {})
    assert.deepEqual(normalized.data, {})
    assert.equal(normalized.normalized, true)
  }

  const required = validateToolArgsWithNormalization(
    z.object({
      command: z.string().min(1),
    }),
    undefined
  )
  assert.equal(required.success, false)
})

test('tool argument normalizer restores arrays without corrupting string fields', () => {
  const normalized = validateToolArgsWithNormalization(
    workspaceInspectTools.velaros_workspace_read.schema,
    {
      paths: JSON.stringify(['src/a.ts', 'src/b.ts']),
      maxChars: '4000',
      cwd: '123',
    }
  )

  assert.equal(normalized.success, true)
  if (normalized.success) {
    assert.deepEqual(normalized.args.paths, ['src/a.ts', 'src/b.ts'])
    assert.equal(normalized.args.maxChars, 4000)
    assert.equal(normalized.args.cwd, '123')
  }
})

test('tool argument normalizer leaves JSON-looking strings alone when schema accepts them', () => {
  const normalized = validateToolArgsWithNormalization(
    workspaceEditTools.velaros_workspace_prepare_edit.schema,
    {
      operations: [
        {
          operation: {
            type: 'replace_text',
            path: 'src/app.ts',
            oldText: '{"kind":"literal"}',
            newText: 'updated',
          },
        },
      ],
    }
  )

  assert.equal(normalized.success, true)
  if (normalized.success) {
    const operation = normalized.data.operations[0]?.operation
    assert.equal(operation?.type, 'replace_text')
    if (operation?.type === 'replace_text') {
      assert.equal(operation.oldText, '{"kind":"literal"}')
    }
  }
})

test('tool argument normalizer does not accept shorthand operation objects', () => {
  const normalized = validateToolArgsWithNormalization(
    workspaceEditTools.velaros_workspace_prepare_edit.schema,
    {
      operations: [
        {
          type: 'replace_text',
          path: 'src/app.ts',
          oldText: 'return false',
          newText: 'return true',
        },
      ],
    }
  )

  assert.equal(normalized.success, false)
})

test('tool argument normalizer restores object strings such as read ranges', () => {
  const normalized = validateToolArgsWithNormalization(
    workspaceInspectTools.velaros_workspace_read.schema,
    {
      path: 'src/app.ts',
      range: JSON.stringify({ endLine: '120' }),
    }
  )

  assert.equal(normalized.success, true)
  if (normalized.success) {
    assert.deepEqual(normalized.args.range, { endLine: 120 })
  }
})

test('tool argument normalizer restores boolean strings only when schema requires boolean', () => {
  const normalized = validateToolArgsWithNormalization(
    workspaceEditTools.velaros_workspace_prepare_edit.schema,
    {
      operations: [
        {
          operation: {
            type: 'create_file',
            path: 'src/new.ts',
            content: 'export {}\n',
            overwrite: 'false',
          },
        },
      ],
      dryRun: 'true',
    }
  )

  assert.equal(normalized.success, true)
  if (normalized.success) {
    const operations = normalized.args.operations as Array<{
      operation: { overwrite?: unknown }
    }>
    assert.equal(normalized.args.dryRun, true)
    assert.equal(operations[0]?.operation.overwrite, false)
  }
})

test('velaros_workspace_list_files requires maxDepth when recursive traversal is requested', () => {
  const result = workspaceInspectTools.velaros_workspace_list_files.schema.safeParse({
    recursive: true,
    limit: 50,
  })

  assert.equal(result.success, false)
  assert.match(result.error.issues[0]?.message ?? '', /maxDepth/)
})

test('velaros_workspace_list_files requires maxDepth when filtering by query/glob/extensions', () => {
  const missingDepth = workspaceInspectTools.velaros_workspace_list_files.schema.safeParse({
    limit: 20,
    query: 'ChatMessageHelper',
  })
  assert.equal(missingDepth.success, false)

  const ok = workspaceInspectTools.velaros_workspace_list_files.schema.safeParse({
    limit: 20,
    query: 'ChatMessageHelper',
    maxDepth: 6,
  })
  assert.equal(ok.success, true)
})

test('global_search content mode requires per-file limits', () => {
  const result = globalSearchSchema.safeParse({
    query: 'serializeToolResultForModel',
    mode: 'content',
    limit: 20,
    maxDepth: 4,
  })

  assert.equal(result.success, false)
  assert.match(result.error.issues[0]?.message ?? '', /maxResultsPerFile/)
})

test('registered global_search schema requires per-file limits in content mode', () => {
  const result = systemTools.global_search.schema.safeParse({
    query: 'serializeToolResultForModel',
    mode: 'content',
    limit: 20,
    maxDepth: 4,
  })

  assert.equal(result.success, false)
})

test('registered global_search schema accepts unrestricted search opt-in', () => {
  const result = systemTools.global_search.schema.safeParse({
    query: 'wechat-note',
    mode: 'paths',
    limit: 20,
    maxDepth: 12,
    unrestricted: true,
  })

  assert.equal(result.success, true)
})

test('registered global_search schema stays a top-level object schema', () => {
  assert.equal(systemTools.global_search.schema instanceof z.ZodObject, true)
})

test('all bundled tool schemas stay top-level object schemas', () => {
  for (const [name, tool] of Object.entries(allBuiltinToolDefinitions)) {
    assert.equal(
      tool.schema instanceof z.ZodObject,
      true,
      `${name} must expose a top-level object schema`
    )
  }
})

test('all bundled tool surface schemas stay top-level object schemas', () => {
  for (const [name, tool] of Object.entries(allBuiltinToolDefinitions)) {
    for (const [profile, surface] of getToolSurfaces(tool)) {
      assert.equal(
        surface.schema instanceof z.ZodObject,
        true,
        `${name}:${profile} must expose a top-level object schema`
      )
    }
  }
})

test('all bundled tool schemas can be represented as JSON Schema', () => {
  for (const [name, tool] of Object.entries(allBuiltinToolDefinitions)) {
    assert.doesNotThrow(
      () => z.toJSONSchema(tool.schema),
      `${name} must expose a JSON Schema-compatible input schema`
    )
  }
})

test('all bundled tool surface schemas can be represented as JSON Schema', () => {
  for (const [name, tool] of Object.entries(allBuiltinToolDefinitions)) {
    for (const [profile, surface] of getToolSurfaces(tool)) {
      assert.doesNotThrow(
        () => z.toJSONSchema(surface.schema),
        `${name}:${profile} must expose a JSON Schema-compatible input schema`
      )
    }
  }
})

test('port list tool requires explicit limit', () => {
  assert.equal(systemTools.list_open_ports.schema.safeParse({}).success, false)
  assert.equal(systemTools.list_open_ports.schema.safeParse({ limit: 20 }).success, true)
})

test('command tool accepts explicit output budgets', () => {
  assert.equal(
    systemTools.run_command.schema.safeParse({
      command: 'echo ok',
      maxOutputChars: 4000,
    }).success,
    true
  )

  assert.equal(
    workspaceExecuteTools.velaros_workspace_run_command.schema.safeParse({
      command: 'echo ok',
      maxOutputChars: 4000,
    }).success,
    true
  )
})

test('command tool only becomes concurrency-safe with explicit safe parallel commands', () => {
  assert.equal(
    workspaceExecuteTools.velaros_workspace_run_command.schema.safeParse({
      command: 'echo ok',
      parallel: true,
    }).success,
    true
  )

  assert.equal(
    workspaceExecuteTools.velaros_workspace_run_command.isConcurrencySafe?.({
      command: 'echo ok',
    }),
    false
  )
  assert.equal(
    workspaceExecuteTools.velaros_workspace_run_command.isConcurrencySafe?.({
      command: 'echo ok',
      parallel: true,
    }),
    true
  )
  assert.equal(
    workspaceExecuteTools.velaros_workspace_run_command.isConcurrencySafe?.({
      command: 'npm run dev',
      parallel: true,
    }),
    false
  )
})

test('registered velaros_workspace_list_files accepts glob path searches with maxDepth', () => {
  assert.equal(
    workspaceInspectTools.velaros_workspace_list_files.schema.safeParse({
      glob: '**/*.spec.ts',
      limit: 20,
      maxDepth: 6,
    }).success,
    true
  )
  assert.equal(
    workspaceInspectTools.velaros_workspace_list_files.schema.safeParse({
      limit: 20,
      maxDepth: 6,
      view: 'tree',
    }).success,
    true
  )
})

test('manage_workspace_roots auto-enables workspace categories after entering a project root', async () => {
  const enabledCategoryRequests: string[][] = []
  const result = await systemTools.manage_workspace_roots.execute(
    { action: 'switch', path: '/repo' },
    {
      abortSignal: new AbortController().signal,
      hasWorkspaceRoot: () => true,
      codingSession: {
        enableToolCategories: (categories: string[]) => {
          enabledCategoryRequests.push(categories)
          return categories
        },
      },
      workspace: {
        prepareWorkspaceSwitch: async () => ({
          approved: true,
          rootPath: '/repo',
          switched: true,
          alreadyAuthorized: true,
          rejectionMessage: null,
          message: 'ok',
        }),
      },
      system: {
        listWorkspaceRoots: () => [{ path: '/repo', active: true, source: 'user' }],
        removeWorkspaceRoot: () => [],
        getOverview: () => ({ activeWorkspaceRoot: '/repo' }),
      },
      execution: null,
    } as never
  )

  assert.deepEqual(enabledCategoryRequests, [
    ['workspace-inspect', 'workspace-edit', 'workspace-execute'],
  ])
  assert.deepEqual(
    (result as { autoEnabledWorkspaceCategories?: string[] }).autoEnabledWorkspaceCategories,
    ['workspace-inspect', 'workspace-edit', 'workspace-execute']
  )
})
