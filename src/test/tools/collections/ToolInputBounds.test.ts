import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'
import ts from 'typescript'
import { z } from 'zod'

import {
  refineContentSearchInput,
  requiredNonNegativeMaxDepth,
  requiredResultLimit,
  validateToolArgsWithNormalization,
} from '@velaros/agent-runtime'
import { browserTools } from '@velaros/browser-tools'
import { knowledgeTools, memoryRecallTools, memoryTools } from '@velaros/memory-knowledge'
import { officeTools } from '@velaros/office-tools'
import { systemTools } from '@velaros/system-tools'

import { builtinTools } from '../../../main/tools/collections/builtin/Collection'
import { richOutputTools } from '../../../main/tools/collections/richOutput/Collection'
import { widgetTools } from '../../../main/tools/collections/Widget.tool'
import {
  workspaceEditTools,
  workspaceExecuteTools,
  workspaceInspectTools,
} from '../../../main/tools/collections/workspace/Collection'
import {
  isStructuredParameterDescription,
  isStructuredToolDescription,
  renderParameterDescription,
  structureToolDescriptionForModel,
} from '../../../main/tools/ToolDescription'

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

const toolSourceRoots = [
  'packages/browser-tools/src',
  'packages/memory-knowledge/src',
  'packages/office-tools/src',
  'packages/system-tools/src',
  'src/main/tools/collections',
]

interface ToolSurfaceForTest {
  schema: z.ZodType
}

function getToolSurfaces(tool: unknown): Array<[string, ToolSurfaceForTest]> {
  return Object.entries((tool as { surfaces?: Record<string, ToolSurfaceForTest> }).surfaces ?? {})
}

function listTypeScriptFiles(directory: string, files: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    const entryPath = join(directory, entry)
    if (statSync(entryPath).isDirectory()) {
      listTypeScriptFiles(entryPath, files)
    } else if (entryPath.endsWith('.ts')) {
      files.push(entryPath)
    }
  }

  return files
}

function getObjectMemberName(member: ts.ObjectLiteralElementLike): string | null {
  if (
    (ts.isPropertyAssignment(member) ||
      ts.isMethodDeclaration(member) ||
      ts.isShorthandPropertyAssignment(member)) &&
    (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))
  ) {
    return member.name.text
  }

  return null
}

function isRawDescriptionInitializer(initializer: ts.Expression): boolean {
  return (
    ts.isStringLiteral(initializer) ||
    ts.isNoSubstitutionTemplateLiteral(initializer) ||
    ts.isTemplateExpression(initializer) ||
    ts.isBinaryExpression(initializer)
  )
}

function isToolDescriptionDefaultsCall(node: ts.Node): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'toolDescriptionDefaults'
  )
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

test('structured tool descriptions require fixed sections and optional protocol', () => {
  const fullDescription = [
    '描述：读取文件元信息。',
    '适合：\n- 判断读取策略。',
    '禁止：\n- 替代正文读取。',
    '强制流程：\n- 先定位再读取。',
    '用法：\n- 先传 path。',
    '示例：\n- file_stat({ path })。',
    '注意：\n- 保留 revision。',
  ].join('\n\n')
  const withoutProtocol = [
    '描述：读取文件元信息。',
    '适合：\n- 判断读取策略。',
    '禁止：\n- 替代正文读取。',
    '用法：\n- 先传 path。',
    '示例：\n- file_stat({ path })。',
    '注意：\n- 保留 revision。',
  ].join('\n\n')

  assert.equal(isStructuredToolDescription(fullDescription), true)
  assert.equal(isStructuredToolDescription(withoutProtocol), true)
  assert.equal(isStructuredToolDescription('描述：读取文件元信息。'), false)
  assert.equal(
    isStructuredToolDescription('描述：读取文件元信息。\n\n适合：\n- 判断读取策略'),
    false
  )
  assert.equal(
    isStructuredToolDescription(
      '描述：读取文件元信息。\n\n适合：\n- 判断读取策略\n\n禁止：\n- 替代正文读取\n\n用法：\n- 先传 path\n\n示例：\n- file_stat({ path })'
    ),
    false
  )
  assert.equal(isStructuredToolDescription('用途：读取文件元信息。'), false)
  assert.equal(isStructuredToolDescription('描述：'), false)
  assert.equal(isStructuredToolDescription('描述：读取文件元信息。\n\n随便：\n- 非法字段'), false)
})

test('structured tool description renderer emits every fixed section', () => {
  assert.equal(
    structureToolDescriptionForModel({
      categoryId: 'system-control',
      description: '读取系统概览。',
      suitable: ['了解当前执行环境。'],
      forbidden: ['替代专用文件读取工具。'],
      protocol: ['先读取概览，再选择后续工具。'],
      usage: ['不传参数。'],
      examples: ['检查当前 active workspace。'],
      notes: ['返回值只用于环境判断。'],
    }),
    [
      '描述：读取系统概览。',
      '适合：\n- 了解当前执行环境。',
      '禁止：\n- 替代专用文件读取工具。',
      '强制流程：\n- 先读取概览，再选择后续工具。',
      '用法：\n- 不传参数。',
      '示例：\n- 检查当前 active workspace。',
      '注意：\n- 返回值只用于环境判断。',
    ].join('\n\n')
  )
  assert.equal(
    structureToolDescriptionForModel({
      categoryId: 'workspace-inspect',
      description: '读取文件元信息。',
      suitable: ['判断是否需要读取正文。'],
      forbidden: ['替代正文读取。'],
      usage: ['先传 path。'],
      examples: ['查看 src/index.ts 的大小。'],
      notes: ['不会返回完整正文。'],
    }),
    [
      '描述：读取文件元信息。',
      '适合：\n- 判断是否需要读取正文。',
      '禁止：\n- 替代正文读取。',
      '用法：\n- 先传 path。',
      '示例：\n- 查看 src/index.ts 的大小。',
      '注意：\n- 不会返回完整正文。',
    ].join('\n\n')
  )
})

test('structured parameter descriptions support enum value explanations', () => {
  const description = renderParameterDescription({
    description: '要执行的工作区 root 管理动作。',
    values: [
      'list：列出当前会话的 session root 和用户项目 root；不需要 path。',
      'add：加入一个新的项目 root 并切换过去；必须提供 path。',
      'remove：移除一个已加入的用户项目 root；必须提供 path。',
      'switch：切换到已授权或已加入的 root；必须提供 path。',
    ],
    usage: ['根据动作选择是否提供 path。'],
    notes: ['list 不会修改 root 列表。'],
  })

  assert.equal(isStructuredParameterDescription(description), true)
  assert.match(description, /取值：/)
  assert.match(description, /list：列出/)
  assert.equal(isStructuredParameterDescription('要执行的动作：list、add、remove 或 switch'), false)
})

test('all bundled tool descriptions use the structured description contract', () => {
  const invalidDescriptions = Object.entries(allBuiltinToolDefinitions)
    .filter(([, tool]) => !isStructuredToolDescription(tool.description))
    .map(([name]) => name)

  assert.deepEqual(invalidDescriptions, [])
})

test('tool source descriptions are not raw strings', () => {
  const invalidDescriptions: string[] = []

  for (const filePath of toolSourceRoots.flatMap((root) => listTypeScriptFiles(root))) {
    const sourceText = readFileSync(filePath, 'utf8')
    const sourceFile = ts.createSourceFile(
      filePath,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    )

    const visit = (node: ts.Node): void => {
      if (ts.isObjectLiteralExpression(node)) {
        const memberNames = new Set(node.properties.map(getObjectMemberName).filter(Boolean))
        const descriptionProperty = node.properties.find(
          (property) => getObjectMemberName(property) === 'description'
        )

        if (
          descriptionProperty &&
          ts.isPropertyAssignment(descriptionProperty) &&
          isRawDescriptionInitializer(descriptionProperty.initializer) &&
          memberNames.has('schema')
        ) {
          const position = sourceFile.getLineAndCharacterOfPosition(descriptionProperty.getStart())
          invalidDescriptions.push(`${filePath}:${position.line + 1}`)
        }
      }

      ts.forEachChild(node, visit)
    }

    visit(sourceFile)
  }

  assert.deepEqual(invalidDescriptions, [])
})

test('tool source descriptions do not spread category defaults', () => {
  const defaultSpreads: string[] = []

  for (const filePath of toolSourceRoots.flatMap((root) => listTypeScriptFiles(root))) {
    const sourceText = readFileSync(filePath, 'utf8')
    const sourceFile = ts.createSourceFile(
      filePath,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    )

    const visit = (node: ts.Node): void => {
      if (ts.isSpreadAssignment(node) && isToolDescriptionDefaultsCall(node.expression)) {
        const position = sourceFile.getLineAndCharacterOfPosition(node.getStart())
        defaultSpreads.push(`${filePath}:${position.line + 1}`)
      }

      ts.forEachChild(node, visit)
    }

    visit(sourceFile)
  }

  assert.deepEqual(defaultSpreads, [])
})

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
  assert.equal(
    workspaceInspectTools.velaros_workspace_file_stat.schema.safeParse({}).success,
    false
  )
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

test('manage_workspace_roots describes session workspace access without requiring a switch', () => {
  const description = systemTools.manage_workspace_roots.description

  assert.doesNotMatch(description, /切回 session 工区/)
  assert.match(description, /session 工区可直接/)
})

test('manage_workspace_roots documents every action enum value on the action parameter', () => {
  const actionDescription = (
    systemTools.manage_workspace_roots.schema as unknown as {
      shape: { action: { description?: string } }
    }
  ).shape.action.description

  assert.ok(actionDescription)
  assert.equal(isStructuredParameterDescription(actionDescription), true)
  assert.match(actionDescription, /list：列出/)
  assert.match(actionDescription, /add：/)
  assert.match(actionDescription, /remove：/)
  assert.match(actionDescription, /switch：/)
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

test('system overview tools include environment inspection and metrics delegates', async () => {
  assert.equal(systemTools.inspect_system_environment.schema.safeParse({}).success, true)
  assert.equal(
    systemTools.inspect_system_environment.schema.safeParse({
      commands: ['git', 'node'],
    }).success,
    true
  )
  assert.equal(systemTools.get_system_metrics.schema.safeParse({}).success, true)

  let inspectedCommands: string[] | undefined
  let metricsCalled = false
  const context = {
    system: {
      inspectEnvironment: async (commands?: string[]) => {
        inspectedCommands = commands
        return { ok: true }
      },
      getSystemMetrics: async () => {
        metricsCalled = true
        return { sampledAt: 123 }
      },
    },
  } as never

  assert.deepEqual(
    await systemTools.inspect_system_environment.execute({ commands: ['git', 'node'] }, context),
    { ok: true }
  )
  assert.deepEqual(inspectedCommands, ['git', 'node'])
  assert.deepEqual(await systemTools.get_system_metrics.execute({}, context), { sampledAt: 123 })
  assert.equal(metricsCalled, true)
})

test('edit_any_file performs lightweight exact replacement outside workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-system-edit-'))

  try {
    const targetPath = join(root, 'note.txt')
    await writeFile(targetPath, 'alpha\nbeta\nalpha\n', 'utf8')

    const parsed = systemTools.edit_any_file.schema.safeParse({
      path: targetPath,
      oldText: 'beta',
      newText: 'gamma',
    })

    assert.equal(parsed.success, true)
    assert.equal(
      systemTools.edit_any_file.schema.safeParse({
        path: targetPath,
        oldText: '',
        newText: 'gamma',
      }).success,
      false
    )
    assert.equal(
      systemTools.edit_any_file.isConcurrencySafe?.({
        path: targetPath,
        oldText: 'beta',
        newText: 'gamma',
      }),
      false
    )

    const result = (await systemTools.edit_any_file.execute(parsed.data, null as never)) as {
      path: string
      replacements: number
      beforeBytes: number
      afterBytes: number
    }

    assert.equal(result.path, targetPath)
    assert.equal(result.replacements, 1)
    assert.equal(result.beforeBytes, Buffer.byteLength('alpha\nbeta\nalpha\n'))
    assert.equal(result.afterBytes, Buffer.byteLength('alpha\ngamma\nalpha\n'))
    assert.equal(await readFile(targetPath, 'utf8'), 'alpha\ngamma\nalpha\n')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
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
