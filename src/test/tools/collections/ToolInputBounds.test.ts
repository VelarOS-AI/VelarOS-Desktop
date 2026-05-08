import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  refineContentSearchInput,
  refineRecursiveTraversalInput,
  requiredNonNegativeMaxDepth,
  requiredResultLimit,
} from '../../../main/tools/utils/ToolInputBoundHelper'
import { workspaceExecuteTools } from '../../../main/tools/collections/CodingTools'
import { systemTools } from '../../../main/tools/collections/SystemTools'
import { builtinTools } from '../../../main/tools/collections/BuiltinTools'
import {
  workspaceEditTools,
  workspaceInspectTools,
} from '../../../main/tools/collections/CodingTools'
import { browserTools } from '../../../main/tools/collections/BrowserTools'
import { knowledgeTools } from '../../../main/tools/collections/KnowledgeTools'
import { memoryTools } from '../../../main/tools/collections/MemoryTools'
import { officeTools } from '../../../main/tools/collections/office'
import { widgetTools } from '../../../main/tools/collections/WidgetTools'
import { memoryRecallTools, richOutputTools } from '../../../main/tools/collections/RichOutputTools'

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

const readSchema = z
  .object({
    path: z.string().min(1),
    startLine: optionalReadStartLine('start'),
    endLine: optionalReadEndLine('end'),
    maxChars: optionalReadMaxChars(200000, 'chars'),
  })
  .superRefine(refineBoundedReadInput)

const recursiveListSchema = z
  .object({
    recursive: z.boolean().optional(),
    maxDepth: z.number().int().positive().max(10).optional(),
    limit: requiredResultLimit(500, 'limit'),
  })
  .superRefine(refineRecursiveTraversalInput)

const searchSchema = z.object({
  query: z.string().min(1),
  limit: requiredResultLimit(100, 'limit'),
  maxResultsPerFile: requiredResultLimit(20, 'per-file'),
})

const globalSearchSchema = z
  .object({
    query: z.string().min(1),
    mode: z.enum(['paths', 'content']).optional(),
    limit: requiredResultLimit(200, 'limit'),
    maxDepth: requiredNonNegativeMaxDepth(16, 'maxDepth'),
    maxResultsPerFile: z.number().int().positive().max(20).optional(),
  })
  .superRefine(refineContentSearchInput)

const findFilesSchema = z.object({
  query: z.string().optional(),
  glob: z.string().optional(),
  limit: requiredResultLimit(500, 'limit'),
  maxDepth: requiredResultLimit(12, 'maxDepth'),
})

test('read_file requires an explicit upper bound', () => {
  const result = readSchema.safeParse({
    path: 'src/index.ts',
    startLine: 10,
  })

  assert.equal(result.success, false)
  assert.match(result.error.issues[0]?.message ?? '', /endLine 或 maxChars/)
})

test('read_file accepts endLine or maxChars as a bound', () => {
  const byLine = readSchema.safeParse({
    path: 'src/index.ts',
    endLine: 120,
  })
  const byChars = readSchema.safeParse({
    path: 'src/index.ts',
    startLine: 40,
    maxChars: 4000,
  })

  assert.equal(byLine.success, true)
  assert.equal(byChars.success, true)
})

test('list_files requires maxDepth when recursive traversal is requested', () => {
  const result = recursiveListSchema.safeParse({
    recursive: true,
    limit: 50,
  })

  assert.equal(result.success, false)
  assert.match(result.error.issues[0]?.message ?? '', /maxDepth/)
})

test('search_in_files requires explicit result limits', () => {
  const result = searchSchema.safeParse({
    query: 'serializeToolResultForModel',
  })

  assert.equal(result.success, false)
  assert.equal(
    result.error.issues.some((issue) => issue.path.join('.') === 'maxResultsPerFile'),
    true
  )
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

test('process and port list tools require explicit limits', () => {
  assert.equal(systemTools.list_processes.schema.safeParse({}).success, false)
  assert.equal(systemTools.list_open_ports.schema.safeParse({}).success, false)
  assert.equal(systemTools.list_processes.schema.safeParse({ limit: 20 }).success, true)
  assert.equal(systemTools.list_open_ports.schema.safeParse({ limit: 20 }).success, true)
})

test('command tools accept explicit output budgets', () => {
  assert.equal(
    workspaceExecuteTools.run_command.schema.safeParse({
      command: 'echo ok',
      maxOutputChars: 4000,
    }).success,
    true
  )
  assert.equal(
    systemTools.run_system_command.schema.safeParse({
      command: 'echo ok',
      maxOutputChars: 4000,
    }).success,
    true
  )
})

test('command tools only become concurrency-safe with explicit safe parallel commands', () => {
  assert.equal(
    workspaceExecuteTools.run_command.schema.safeParse({
      command: 'echo ok',
      parallel: true,
    }).success,
    true
  )
  assert.equal(
    systemTools.run_system_command.schema.safeParse({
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
  assert.equal(
    systemTools.run_system_command.isConcurrencySafe?.({
      command: 'sudo echo ok',
      parallel: true,
    }),
    false
  )
})

test('find_files requires both limit and maxDepth', () => {
  const result = findFilesSchema.safeParse({
    query: 'ChatMessageHelper',
    limit: 20,
  })

  assert.equal(result.success, false)
  assert.equal(
    result.error.issues.some((issue) => issue.path.join('.') === 'maxDepth'),
    true
  )
})

test('registered find_files accepts glob path searches', () => {
  assert.equal(
    workspaceInspectTools.find_files.schema.safeParse({
      glob: '**/*.spec.ts',
      limit: 20,
      maxDepth: 6,
    }).success,
    true
  )
  assert.equal(
    workspaceInspectTools.find_files.schema.safeParse({
      limit: 20,
      maxDepth: 6,
    }).success,
    false
  )
})
