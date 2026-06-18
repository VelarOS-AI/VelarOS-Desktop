/**
 * @test-meta
 * title: 工具输入边界
 * summary: 工具 · 集合工具集合：工具输入边界的模式定义、执行与返回格式。
 * area: tools
 */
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
import { DefaultToolContractExampleRegistry } from '@velaros/core/tool-contract'
import { withReadBoundJsonSchemaConstraints } from '@velaros/core/utils/ToolInputBounds'
import { knowledgeTools, memoryTools } from '@velaros/memory'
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
import { desktopListFilesSchema } from '../../../main/tools/collections/workspace/workspaceDesktopExtensions'
import { validateDesktopWorkspaceToolExamples } from '../../../main/tools/collections/workspace/workspaceKernelToolAdapter'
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
  ...systemTools,
  ...widgetTools,
  ...richOutputTools,
}

const toolSourceRoots = [
  'packages/browser-tools/src',
  'packages/memory/src',
  'packages/office-tools/src',
  'packages/system-tools/src',
  'src/main/tools/collections',
]

function hasJsonReadBoundRequirement(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const schema = value as Record<string, unknown>
  if (Array.isArray(schema.anyOf)) {
    const requiredFields = new Set(
      schema.anyOf.flatMap((branch) => (
        branch && typeof branch === 'object' && Array.isArray((branch as Record<string, unknown>).required)
          ? (branch as Record<string, unknown>).required as string[]
          : []
      ))
    )
    if (
      requiredFields.has('range') &&
      requiredFields.has('maxBytes') &&
      requiredFields.has('maxChars') &&
      requiredFields.has('allowUnbounded')
    ) return true
  }
  for (const nested of Object.values(schema)) {
    if (Array.isArray(nested)) {
      if (nested.some((item) => hasJsonReadBoundRequirement(item))) return true
    } else if (hasJsonReadBoundRequirement(nested)) return true
  }
  return false
}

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
  ) return member.name.text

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
      'list：列出当前可见的项目 root；不需要 path。',
      'add：加入一个新的项目 root 并切换过去；必须提供 path。',
      'remove：移除一个已加入的项目工作区 root；必须提供 path。',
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

test('all bundled tool contract examples parse against final schemas', () => {
  const examplesByToolName = DefaultToolContractExampleRegistry.snapshot()

  for (const [name, tool] of Object.entries(allBuiltinToolDefinitions)) {
    const examples = examplesByToolName.get(name)
    if (examples?.length) {
      for (const example of examples) {
        const parsed = tool.schema.safeParse(example)
        assert.equal(
          parsed.success,
          true,
          `${name} example must satisfy final schema: ${JSON.stringify(example)}`
        )
      }
    }

    for (const [surfaceName, surface] of getToolSurfaces(tool)) {
      const surfaceExamples = examplesByToolName.get(`${name}.${surfaceName}`)
      if (!surfaceExamples?.length) continue

      for (const example of surfaceExamples) {
        const parsed = surface.schema.safeParse(example)
        assert.equal(
          parsed.success,
          true,
          `${name}.${surfaceName} example must satisfy final schema: ${JSON.stringify(example)}`
        )
      }
    }
  }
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

test('ws_read external schema advertises bounded reads while runtime tolerates missing bounds', () => {
  const readJsonSchema = withReadBoundJsonSchemaConstraints(z.toJSONSchema(
    workspaceInspectTools.ws_read.schema,
    { target: 'draft-7', io: 'input' }
  ))
  assert.equal(hasJsonReadBoundRequirement(readJsonSchema), true)

  assert.equal(
    workspaceInspectTools.ws_read.schema.safeParse({
      path: 'src/index.ts',
      range: { endLine: 120 },
    }).success,
    false
  )

  assert.equal(
    workspaceInspectTools.ws_read.schema.safeParse({
      path: 'src/index.ts',
      paths: ['a.ts'],
      maxChars: 100,
    }).success,
    false
  )

  assert.equal(
    workspaceInspectTools.ws_read.schema.safeParse({
      paths: ['src/index.ts'],
      range: { endLine: 120 },
    }).success,
    true
  )

  assert.equal(
    workspaceInspectTools.ws_read.schema.safeParse({
      paths: ['src/index.ts'],
    }).success,
    true
  )

  assert.equal(
    workspaceInspectTools.ws_read.schema.safeParse({
      paths: ['src/index.ts'],
      allowUnbounded: true,
    }).success,
    true
  )

  assert.equal(
    workspaceInspectTools.ws_read.schema.safeParse({
      paths: ['src/index.ts'],
      range: { startOffset: 1, endOffset: 20 },
      allowUnbounded: true,
    }).success,
    false
  )

  assert.equal(
    workspaceInspectTools.ws_read.schema.safeParse({
      paths: ['src/a.ts', 'src/b.ts'],
      baseRevision: 'rev-1',
      maxChars: 4000,
    }).success,
    false
  )

  assert.equal(
    workspaceInspectTools.ws_read.schema.safeParse({
      paths: ['src/a.ts', 'src/b.ts'],
      baseRevisions: {
        'src/a.ts': 'rev-a',
        'src/b.ts': 'rev-b',
      },
      maxChars: 4000,
    }).success,
    true
  )

  assert.equal(
    workspaceInspectTools.ws_read.schema.safeParse({
      paths: ['src/a.ts', 'src/b.ts'],
      maxChars: 4000,
    }).success,
    true
  )
})

test('read tools keep external bounded schema but tolerate missing runtime bounds', () => {
  const workspaceReadJsonSchema = withReadBoundJsonSchemaConstraints(z.toJSONSchema(
    workspaceInspectTools.ws_read.schema,
    { target: 'draft-7', io: 'input' }
  ))

  assert.equal(hasJsonReadBoundRequirement(workspaceReadJsonSchema), true)
  assert.equal(
    workspaceInspectTools.ws_read.schema.safeParse({
      paths: ['src/index.ts'],
    }).success,
    true
  )
  assert.equal(
    systemTools.read.schema.safeParse({
      path: '/tmp/build.log',
    }).success,
    true
  )
})

test('system read defaults missing runtime bounds to the internal max chars', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-system-read-'))

  try {
    const targetPath = join(root, 'large.log')
    await writeFile(targetPath, 'x'.repeat(200_100), 'utf8')

    const result = await systemTools.read.execute({ path: targetPath }, {} as any) as {
      returnedChars: number
      truncated: boolean
    }

    assert.equal(result.returnedChars, 200_000)
    assert.equal(result.truncated, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('ws_run_batch external schema has per-operation read structure', () => {
  const batchSchema = workspaceEditTools.ws_run_batch.schema
  const jsonSchema = withReadBoundJsonSchemaConstraints(z.toJSONSchema(batchSchema)) as any
  const task = jsonSchema.properties.tasks.items

  assert.equal(hasJsonReadBoundRequirement(jsonSchema), true)
  assert.equal(Boolean(task.properties.type), false)
  assert.equal(task.properties.op.oneOf.some((branch: any) => branch.properties.kind.const === 'read'), true)

  assert.equal(
    batchSchema.safeParse({
      tasks: [
        {
          id: 'read-old',
          type: 'read',
          input: { path: 'src/index.ts', maxChars: 100 },
        },
      ],
    }).success,
    false
  )
  assert.equal(
    batchSchema.safeParse({
      tasks: [
        {
          id: 'read-new',
          op: {
            kind: 'read',
            input: { paths: ['src/index.ts'], maxChars: 100 },
          },
        },
      ],
    }).success,
    true
  )
  assert.equal(
    batchSchema.safeParse({
      tasks: [
        {
          id: 'read-unbounded',
          op: {
            kind: 'read',
            input: { paths: ['src/index.ts'] },
          },
        },
      ],
    }).success,
    true
  )
  assert.equal(
    batchSchema.safeParse({
      tasks: [
        {
          id: 'read-unbounded',
          op: {
            kind: 'read',
            input: { paths: ['src/index.ts'], allowUnbounded: true },
          },
        },
      ],
    }).success,
    true
  )
  assert.equal(
    batchSchema.safeParse({
      tasks: [
        {
          id: 'read-offset',
          op: {
            kind: 'read',
            input: {
              paths: ['src/index.ts'],
              range: { startOffset: 1, endOffset: 20 },
              allowUnbounded: true,
            },
          },
        },
      ],
    }).success,
    false
  )
  assert.equal(
    batchSchema.safeParse({
      tasks: [
        {
          id: 'read-with-revisions',
          op: {
            kind: 'read',
            input: {
              paths: ['src/a.ts', 'src/b.ts'],
              baseRevisions: { 'src/a.ts': 'rev-a', 'src/b.ts': 'rev-b' },
              maxChars: 100,
            },
          },
        },
      ],
    }).success,
    true
  )
})

test('ws_file_stat has lightweight metadata schema', () => {
  assert.equal(
    workspaceInspectTools.ws_file_stat.schema.safeParse({
      path: 'src/index.ts',
    }).success,
    true
  )
  assert.equal(
    workspaceInspectTools.ws_file_stat.schema.safeParse({}).success,
    false
  )
})

test('ws_build_evidence schema matches current window evidence protocol', () => {
  const tool = workspaceInspectTools.ws_build_evidence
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

test('workspace build evidence description owns the forced progressive evidence protocol', () => {
  const inspectToolsWithoutProtocol = [
    'ws_list_files',
    'ws_search',
    'ws_file_stat',
    'ws_read',
    'ws_symbols',
    'ws_resolve_target',
  ] as const

  for (const toolName of inspectToolsWithoutProtocol) {
    const description = workspaceInspectTools[toolName].description
    assert.doesNotMatch(description, /强制流程/)
  }

  const description = workspaceInspectTools.ws_build_evidence.description
  assert.match(description, /强制流程/)
  assert.match(
    description,
    /路径发现或正文搜索 -> 轻量元数据或有界读取 -> 目标解析 -> evidence 构建/
  )
  assert.match(description, /EvidencePack/)
  assert.match(description, /citation/)
  assert.match(description, /revision/)
})

test('workspace_roots leaves cross-space boundary guidance out of the single tool description', () => {
  const description = systemTools.workspace_roots.description

  assert.doesNotMatch(description, /session 工区|会话工区|系统工作区/u)
  assert.doesNotMatch(description, /浏览器工作区/u)
  assert.doesNotMatch(description, /workspace 工具始终绑定/u)
  assert.doesNotMatch(description, /自动启用工作区工具/u)
})

test('workspace_roots is a read-only project root listing tool', () => {
  const actionDescription = (
    systemTools.workspace_roots.schema as any
  ).shape.action.description

  assert.ok(actionDescription)
  assert.equal(isStructuredParameterDescription(actionDescription), true)
  assert.match(actionDescription, /list：列出/)
  assert.doesNotMatch(actionDescription, /add：/)
  assert.doesNotMatch(actionDescription, /remove：/)
  assert.doesNotMatch(actionDescription, /switch：/)
  assert.deepEqual(
    Object.values((systemTools.workspace_roots.schema as any).shape.action._def.entries),
    ['list']
  )
  assert.equal(systemTools.workspace_roots.schema.safeParse({ action: 'list' }).success, true)
  assert.equal(systemTools.workspace_roots.schema.safeParse({ action: 'switch' }).success, false)
})

test('workspace root mutation tools expose explicit add and switch schemas', () => {
  assert.equal(
    systemTools.workspace_add_root.schema.safeParse({
      path: '/repo/app',
      reason: '进入用户指定项目',
    }).success,
    true
  )
  assert.equal(
    systemTools.workspace_switch_root.schema.safeParse({
      path: '/repo/api',
      reason: '切换到 API 项目',
    }).success,
    true
  )
  assert.equal(systemTools.workspace_add_root.schema.safeParse({ reason: 'missing path' }).success, false)
  assert.match(systemTools.workspace_add_root.description, /加入/)
  assert.match(systemTools.workspace_switch_root.description, /切换/)
  assert.match(systemTools.workspace_roots.description, /workspace_add_root/)
  assert.match(systemTools.workspace_roots.description, /workspace_switch_root/)
})

test('search_knowledge describes the no-active-root requirement', () => {
  const description = knowledgeTools.search_knowledge.description
  const workspaceRootDescription = (
    knowledgeTools.search_knowledge.schema as any
  ).shape.workspaceRoot.description

  assert.match(description, /active workspace root/)
  assert.match(description, /workspace_add_root/)
  assert.match(description, /workspace_switch_root/)
  assert.match(workspaceRootDescription, /active workspace root/)
})

test('ws_prepare_edit schema accepts wrapped operations only', () => {
  const wrapped = workspaceEditTools.ws_prepare_edit.schema.safeParse({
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

  const shorthand = workspaceEditTools.ws_prepare_edit.schema.safeParse({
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

  const jsonString = workspaceEditTools.ws_prepare_edit.schema.safeParse({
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

// 单一事实来源守卫：App 的编辑 schema 直接消费 @velaros/workspace 的共享联合，
// 因此必须接受只在包侧定义的 insert_around_symbol，并执行共享的 superRefine 守卫。
test('ws_prepare_edit consumes the shared package edit union', () => {
  const schema = workspaceEditTools.ws_prepare_edit.schema

  const aroundSymbol = schema.safeParse({
    operations: [
      {
        targetId: 'target_1',
        operation: { type: 'insert_around_symbol', position: 'after', text: '\n// note\n' },
      },
    ],
  })
  assert.equal(aroundSymbol.success, true)

  const missingTarget = schema.safeParse({
    operations: [{ operation: { type: 'replace_text', newText: 'x' } }],
  })
  assert.equal(missingTarget.success, false)
})

// 漂移挡板：App 的编辑 schema 必须与 @velaros/workspace 是同一对象引用（别名而非复制）。
// 一旦有人重新在 App 内联一份本地联合/intent schema，引用相等会被打破并在此失败，
// 从而强制把「双份来源」回归到包侧单一事实来源。
test('App edit schemas are identity-equal to the @velaros/workspace single source', async () => {
  const pkg = await import('@velaros/workspace')
  const app = await import('../../../main/tools/collections/workspace/KernelToolShared')
  assert.equal(app.WorkspaceEditOperationSchema, pkg.editOperationUnion)
  assert.equal(app.WorkspacePrepareEditOperationItemSchema, pkg.editIntentSchema)
})

test('ws_prepare_edit tool surfaces accept compact edit inputs', () => {
  const prepareEdit = workspaceEditTools.ws_prepare_edit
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
  assert.deepEqual(prepareEdit.surfaces?.preset?.normalize?.(preset.data, null as any), {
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
  const commit = workspaceEditTools.ws_commit_edit.schema.safeParse({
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

  const amend = workspaceEditTools.ws_amend_edit.schema.safeParse({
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

test('workspace edit aggregate tool exposes single-step commit input', () => {
  const edit = workspaceEditTools.ws_edit

  assert.ok(edit)
  assert.equal(
    edit.schema.safeParse({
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
      autoApply: true,
    }).success,
    true
  )
  assert.match(edit.description, /一步|单步|prepare/)
  assert.match(edit.description, /ws_prepare_edit/)
})

test('tool argument normalizer restores JSON-string arrays and numeric scalars before schema parse', () => {
  const normalized = validateToolArgsWithNormalization(
    workspaceEditTools.ws_prepare_edit.schema,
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
    workspaceEditTools.ws_prepare_edit.schema,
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
    workspaceInspectTools.ws_read.schema,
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

test('tool argument normalizer unwraps double-encoded scalar strings before schema parse', () => {
  const normalized = validateToolArgsWithNormalization(
    z.object({
      cursor: z.string().regex(/^\d+$/),
      limit: z.number().int().positive(),
      includeHidden: z.boolean(),
    }),
    {
      cursor: JSON.stringify('80'),
      limit: JSON.stringify('12'),
      includeHidden: JSON.stringify('false'),
    }
  )

  assert.equal(normalized.success, true)
  if (normalized.success) {
    assert.equal(normalized.args.cursor, '80')
    assert.equal(normalized.args.limit, 12)
    assert.equal(normalized.args.includeHidden, false)
  }
})

test('tool argument normalizer leaves JSON-looking strings alone when schema accepts them', () => {
  const normalized = validateToolArgsWithNormalization(
    workspaceEditTools.ws_prepare_edit.schema,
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
    workspaceEditTools.ws_prepare_edit.schema,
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
    workspaceInspectTools.ws_read.schema,
    {
      paths: ['src/app.ts'],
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
    workspaceEditTools.ws_prepare_edit.schema,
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

test('ws_list_files requires maxDepth when recursive traversal is requested', () => {
  const result = workspaceInspectTools.ws_list_files.schema.safeParse({
    recursive: true,
    limit: 50,
  })

  assert.equal(result.success, false)
  assert.match(result.error.issues[0]?.message ?? '', /maxDepth/)
})

test('ws_list_files requires maxDepth when filtering by query/glob/extensions', () => {
  const missingDepth = workspaceInspectTools.ws_list_files.schema.safeParse({
    limit: 20,
    query: 'ChatMessageHelper',
  })
  assert.equal(missingDepth.success, false)

  const ok = workspaceInspectTools.ws_list_files.schema.safeParse({
    limit: 20,
    query: 'ChatMessageHelper',
    maxDepth: 6,
  })
  assert.equal(ok.success, true)
})

test('desktop workspace tool definitions reject examples outside the final schema', () => {
  assert.throws(
    () =>
      validateDesktopWorkspaceToolExamples(
        'ws_list_files',
        desktopListFilesSchema,
        [{ path: 'src', recursive: true, maxDepth: 4, maxFiles: 50 }]
      ),
    /description example.*schema/
  )
})

test('desktop workspace contract examples parse against final schemas', () => {
  const workspaceTools = {
    ...workspaceInspectTools,
    ...workspaceEditTools,
    ...workspaceExecuteTools,
  }
  const examplesByToolName = DefaultToolContractExampleRegistry.snapshot()

  for (const [name, tool] of Object.entries(workspaceTools)) {
    const examples = examplesByToolName.get(name)
    if (!examples?.length) continue

    for (const example of examples) {
      const parsed = tool.schema.safeParse(example)
      assert.equal(
        parsed.success,
        true,
        `${name} desktop example must satisfy final schema: ${JSON.stringify(example)}`
      )
    }

    for (const [surfaceName, surface] of getToolSurfaces(tool)) {
      const surfaceExamples = examplesByToolName.get(`${name}.${surfaceName}`)
      if (!surfaceExamples?.length) continue

      for (const example of surfaceExamples) {
        const parsed = surface.schema.safeParse(example)
        assert.equal(
          parsed.success,
          true,
          `${name}.${surfaceName} desktop example must satisfy final schema: ${JSON.stringify(example)}`
        )
      }
    }
  }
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

test('default system tool surface does not register global_search', () => {
  assert.equal((systemTools as Record<string, unknown>).global_search, undefined)
  assert.equal(systemTools.grep.schema instanceof z.ZodObject, true)
})

test('default system tool surface exposes background task control', async () => {
  const tools = systemTools as Record<string, any>

  assert.equal(tools.list_background_tasks.schema.safeParse({ onlyRunning: true, limit: 20 }).success, true)
  assert.equal(tools.terminate_background_task.schema.safeParse({ taskId: 'task-1' }).success, true)

  const calls: unknown[] = []
  const context = {
    abortSignal: new AbortController().signal,
    system: {
      listBackgroundTasks: async (options: unknown) => {
        calls.push(['list', options])
        return [{ id: 'task-1', status: 'running' }]
      },
      terminateBackgroundTask: async (request: unknown) => {
        calls.push(['terminate', request])
        return {
          taskId: 'task-1',
          sessionId: 'session-a',
          pid: 123,
          signal: 'SIGTERM',
          statusBefore: 'running',
          statusAfter: 'exited',
          terminated: true,
          message: '后台进程已发送终止信号。',
        }
      },
    },
  } as any

  const listResult = await tools.list_background_tasks.execute(
    { onlyRunning: true, limit: 20 },
    context
  )
  const terminateResult = await tools.terminate_background_task.execute(
    { taskId: 'task-1' },
    context
  )

  assert.deepEqual(calls, [
    ['list', { limit: 20, onlyRunning: true }],
    ['terminate', { taskId: 'task-1', force: undefined }],
  ])
  assert.deepEqual(listResult, {
    count: 1,
    tasks: [{ id: 'task-1', status: 'running' }],
  })
  assert.deepEqual(terminateResult, {
    taskId: 'task-1',
    sessionId: 'session-a',
    pid: 123,
    signal: 'SIGTERM',
    statusBefore: 'running',
    statusAfter: 'exited',
    terminated: true,
    message: '后台进程已发送终止信号。',
  })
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

test('ps tool accepts bounded runtime queries', () => {
  assert.equal(systemTools.ps.schema.safeParse({}).success, true)
  assert.equal(
    systemTools.ps.schema.safeParse({ include: ['processes', 'ports'], limit: 20 }).success,
    true
  )
  assert.equal(systemTools.ps.schema.safeParse({ port: 70_000 }).success, false)
})

test('ps tool delegates process, port, and task sampling through the system kernel', async () => {
  const calls: string[] = []
  const context = {
    system: {
      listProcesses: async () => {
        calls.push('processes')
        return [{ pid: 1, name: 'node' }]
      },
      listOpenPorts: async () => {
        calls.push('ports')
        return [{ port: 5173, processName: 'node' }]
      },
      listBackgroundTasks: async () => {
        calls.push('tasks')
        return [{ id: 'task-1' }]
      },
    },
  } as any

  const result = await systemTools.ps.execute({ limit: 10 }, context)

  assert.deepEqual(calls, ['processes', 'ports', 'tasks'])
  assert.deepEqual(result, {
    processes: { count: 1, items: [{ pid: 1, name: 'node' }] },
    ports: { count: 1, items: [{ port: 5173, processName: 'node' }] },
    tasks: { count: 1, items: [{ id: 'task-1' }] },
  })
})

test('edit performs lightweight exact replacement outside workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-system-edit-'))

  try {
    const targetPath = join(root, 'note.txt')
    await writeFile(targetPath, 'alpha\nbeta\nalpha\n', 'utf8')

    const parsed = systemTools.edit.schema.safeParse({
      path: targetPath,
      oldText: 'beta',
      newText: 'gamma',
    })

    assert.equal(parsed.success, true)
    assert.equal(
      systemTools.edit.schema.safeParse({
        path: targetPath,
        oldText: '',
        newText: 'gamma',
      }).success,
      false
    )
    assert.equal(
      systemTools.edit.isConcurrencySafe?.({
        path: targetPath,
        oldText: 'beta',
        newText: 'gamma',
      }),
      false
    )

    const result = (await systemTools.edit.execute(parsed.data, {
      abortSignal: new AbortController().signal,
      system: {
        getOverview: () => ({
          activeWorkspaceRoot: null,
          workspaceRoots: [],
          providers: [],
          browserSiteContext: null,
        }),
        listWorkspaceRoots: () => [],
      },
      workspace: {},
      execution: null,
    } as any)) as {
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
    systemTools.bash.schema.safeParse({
      command: 'echo ok',
      maxOutputChars: 4000,
    }).success,
    true
  )

  assert.equal(
    workspaceExecuteTools.ws_run_command.schema.safeParse({
      command: 'echo ok',
      maxOutputChars: 4000,
    }).success,
    true
  )
})

test('command tool only becomes concurrency-safe with explicit safe parallel commands', () => {
  assert.equal(
    workspaceExecuteTools.ws_run_command.schema.safeParse({
      command: 'echo ok',
      parallel: true,
    }).success,
    true
  )

  assert.equal(
    workspaceExecuteTools.ws_run_command.isConcurrencySafe?.({
      command: 'echo ok',
    }),
    false
  )
  assert.equal(
    workspaceExecuteTools.ws_run_command.isConcurrencySafe?.({
      command: 'echo ok',
      parallel: true,
    }),
    true
  )
  assert.equal(
    workspaceExecuteTools.ws_run_command.isConcurrencySafe?.({
      command: 'npm run dev',
      parallel: true,
    }),
    false
  )
})

test('registered ws_list_files accepts glob path searches with maxDepth', () => {
  assert.equal(
    workspaceInspectTools.ws_list_files.schema.safeParse({
      glob: '**/*.spec.ts',
      limit: 20,
      maxDepth: 6,
    }).success,
    true
  )
  assert.equal(
    workspaceInspectTools.ws_list_files.schema.safeParse({
      limit: 20,
      maxDepth: 6,
      view: 'tree',
    }).success,
    true
  )
})

test('workspace_roots list does not switch roots or auto-enable workspace categories', async () => {
  const enabledCategoryRequests: string[][] = []
  const result = await systemTools.workspace_roots.execute(
    { action: 'list' },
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
        prepareWorkspaceSwitch: async () => {
          throw new Error('workspace_roots(list) must not switch roots')
        },
      },
      system: {
        listWorkspaceRoots: () => [{ path: '/repo', active: true, source: 'project' }],
        removeWorkspaceRoot: () => [],
        getOverview: () => ({ activeWorkspaceRoot: '/repo' }),
      },
      execution: null,
    } as any
  )

  assert.deepEqual(enabledCategoryRequests, [])
  assert.equal((result as { action?: string }).action, 'list')
  assert.equal((result as { activeRoot?: string }).activeRoot, '/repo')
})
