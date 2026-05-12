import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  refineContentSearchInput,
  requiredNonNegativeMaxDepth,
  requiredResultLimit,
} from '../../../main/tools/utils/ToolInputBoundHelper'
import { workspaceExecuteTools, workspaceEditTools, workspaceInspectTools } from '../../../main/tools/collections/CodingTools'
import { builtinTools } from '../../../main/tools/collections/BuiltinTools'
import { systemTools } from '../../../main/tools/collections/SystemTools'
import { browserTools } from '../../../main/tools/collections/BrowserTools'
import { knowledgeTools } from '../../../main/tools/collections/KnowledgeTools'
import { memoryTools } from '../../../main/tools/collections/MemoryTools'
import { officeTools } from '../../../main/tools/collections/office'
import { widgetTools } from '../../../main/tools/collections/WidgetTools'
import { richOutputTools } from '../../../main/tools/collections/RichOutputTools'
import { memoryRecallTools } from '../../../main/tools/collections/rich-output/MemoryRecallTools'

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

test('all bundled tool schemas can be represented as JSON Schema', () => {
  for (const [name, tool] of Object.entries(allBuiltinToolDefinitions)) {
    assert.doesNotThrow(
      () => z.toJSONSchema(tool.schema),
      `${name} must expose a JSON Schema-compatible input schema`
    )
  }
})

test('port list tool requires explicit limit', () => {
  assert.equal(systemTools.list_open_ports.schema.safeParse({}).success, false)
  assert.equal(systemTools.list_open_ports.schema.safeParse({ limit: 20 }).success, true)
})

test('command tool accepts explicit output budgets', () => {
  assert.equal(
    workspaceExecuteTools.run_command.schema.safeParse({
      command: 'echo ok',
      maxOutputChars: 4000,
    }).success,
    true
  )
})

test('command tool only becomes concurrency-safe with explicit safe parallel commands', () => {
  assert.equal(
    workspaceExecuteTools.run_command.schema.safeParse({
      command: 'echo ok',
      parallel: true,
    }).success,
    true
  )

  assert.equal(workspaceExecuteTools.run_command.isConcurrencySafe?.({ command: 'echo ok' }), false)
  assert.equal(
    workspaceExecuteTools.run_command.isConcurrencySafe?.({
      command: 'echo ok',
      parallel: true,
    }),
    true
  )
  assert.equal(
    workspaceExecuteTools.run_command.isConcurrencySafe?.({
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
    }).success,
    true
  )
})
