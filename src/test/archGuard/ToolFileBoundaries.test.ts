/**
 * @test-meta
 * title: 工具文件边界
 * summary: 架构护栏：工具实现文件的层级与依赖边界。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { toolFileBoundaries } from '../../../packages/arch-guard-velaros/src/checks/architecture/toolFileBoundaries'

async function runToolFileBoundaryCheck(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'velaros-tool-file-boundaries-'))
  try {
    for (const [relativePath, source] of Object.entries(files)) {
      const absolutePath = join(root, relativePath)
      mkdirSync(absolutePath.split('/').slice(0, -1).join('/'), { recursive: true })
      writeFileSync(absolutePath, source)
    }

    return await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [toolFileBoundaries as any],
        files: {
          roots: ['src', 'packages'],
          extensions: ['.ts'],
        },
      },
      reporters: [],
      logLevel: 'silent',
      ignoreBaseline: true,
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('tool file boundary check reserves .tool.ts for tool definition files', async () => {
  const result = await runToolFileBoundaryCheck({
    'src/main/tools/collections/Foo.ts': `import type { VelaTool } from '../../ToolTypes'

const foo: VelaTool<{ id: string }> = {
  description: 'x',
  schema: z.object({}),
  execute: async () => ({}),
}
`,
    'src/main/tools/collections/notATool.tool.ts': `export const value = 1
`,
  })

  const messages = result.aggregate.allViolations.map((violation) => violation.message)

  assert.equal(result.exitCode, 1)
  assert.ok(messages.some((message) => message.includes('Foo.ts')))
  assert.ok(messages.some((message) => message.includes('必须以 .tool.ts 结尾')))
  assert.ok(messages.some((message) => message.includes('notATool.tool.ts')))
  assert.ok(messages.some((message) => message.includes('保留给工具定义文件')))
})

test('tool file boundary check rejects implementation clutter inside .tool.ts files', async () => {
  const result = await runToolFileBoundaryCheck({
    'src/main/tools/collections/Foo.tool.ts': `import type { VelaTool } from '../../ToolTypes'

function buildPayload() {
  return {}
}

const foo: VelaTool<{ id: string }> = {
  description: 'x',
  schema: z.object({}),
  execute: async () => buildPayload(),
}

export { foo }
`,
  })

  const messages = result.aggregate.allViolations.map((violation) => violation.message)

  assert.equal(result.exitCode, 1)
  assert.ok(messages.some((message) => message.includes('禁止声明 function')))
  assert.ok(messages.some((message) => message.includes('整体聚合导出')))
})

test('tool file boundary check rejects redundant Tool suffix in tool filenames', async () => {
  const result = await runToolFileBoundaryCheck({
    'src/main/tools/collections/FooTools.tool.ts': `import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'

const foo: VelaTool<{ id: string }> = {
  description: 'x',
  schema: z.object({ id: z.string() }),
  execute: async () => ({}),
}

const fooTools = {
  foo,
}

export { fooTools }
`,
    'src/main/tools/collections/BarTool.tool.ts': `import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'

const bar: VelaTool<{ id: string }> = {
  description: 'x',
  schema: z.object({ id: z.string() }),
  execute: async () => ({}),
}

const barTools = {
  bar,
}

export { barTools }
`,
  })

  const messages = result.aggregate.allViolations.map((violation) => violation.message)

  assert.equal(result.exitCode, 1)
  assert.ok(messages.some((message) => message.includes('FooTools.tool.ts')))
  assert.ok(messages.some((message) => message.includes('BarTool.tool.ts')))
  assert.ok(messages.some((message) => message.includes('不要使用 Tool 或 Tools 作为 .tool.ts 前的重复后缀')))
})

test('tool file boundary check accepts focused .tool.ts definition files', async () => {
  const result = await runToolFileBoundaryCheck({
    'src/main/tools/collections/Foo.tool.ts': `import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'

const foo: VelaTool<{ id: string }> = {
  description: 'x',
  schema: z.object({ id: z.string() }),
  execute: async () => ({}),
}

const bar: VelaTool<Record<string, never>> = {
  description: 'y',
  schema: z.object({}),
  execute: async () => ({}),
}

const baz = {
  description: 'z',
  schema: z.object({}),
  execute: async () => ({}),
} satisfies VelaTool<Record<string, never>>

const fooTools = {
  foo,
  bar,
  baz,
}

export { fooTools }
`,
  })

  assert.deepEqual(result.aggregate.allViolations, [])
})

test('tool file boundary check accepts package tool factory calls without flagging factories', async () => {
  const result = await runToolFileBoundaryCheck({
    'packages/browser-tools/src/Types.ts': `import type { VelaTool } from '@velaros/core/types'

export function defineBrowserTool<TInput>(tool: VelaTool<TInput>): VelaTool<TInput> {
  return tool
}
`,
    'packages/browser-tools/src/Artifacts.tool.ts': `import { z } from 'zod'

import { defineBrowserTool } from './Types'

const browserReadFile = defineBrowserTool({
  description: '读取文件。',
  schema: z.object({ path: z.string() }),
  execute: async () => ({}),
})

const browserArtifactTools = {
  browser_read_file: browserReadFile,
}

export { browserArtifactTools }
`,
  })

  assert.deepEqual(result.aggregate.allViolations, [])
})

test('tool file boundary check accepts strictObject discriminated union branches', async () => {
  const result = await runToolFileBoundaryCheck({
    'src/main/tools/collections/Foo.tool.ts': `import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'

const AInputSchema = z.strictObject({ path: z.string().describe('path') }).describe('input')
const BInputSchema = z.strictObject({ path: z.string().describe('path') }).describe('input')
const CInputSchema = z.strictObject({ path: z.string().describe('path') }).describe('input')
const DInputSchema = z.strictObject({ path: z.string().describe('path') }).describe('input')
const EInputSchema = z.strictObject({ path: z.string().describe('path') }).describe('input')

const AOperationSchema = z.strictObject({
  kind: z.literal('a').describe('kind'),
  input: AInputSchema.describe('input'),
}).describe('a branch')
const BOperationSchema = z.strictObject({
  kind: z.literal('b').describe('kind'),
  input: BInputSchema.describe('input'),
}).describe('b branch')
const COperationSchema = z.strictObject({
  kind: z.literal('c').describe('kind'),
  input: CInputSchema.describe('input'),
}).describe('c branch')
const DOperationSchema = z.strictObject({
  kind: z.literal('d').describe('kind'),
  input: DInputSchema.describe('input'),
}).describe('d branch')
const EOperationSchema = z.strictObject({
  kind: z.literal('e').describe('kind'),
  input: EInputSchema.describe('input'),
}).describe('e branch')

const OperationSchema = z.discriminatedUnion('kind', [
  AOperationSchema,
  BOperationSchema,
  COperationSchema,
  DOperationSchema,
  EOperationSchema,
])

const foo: VelaTool<{ operations: unknown[] }> = {
  description: 'x',
  schema: z.object({ operations: z.array(OperationSchema) }),
  execute: async () => ({}),
}

const fooTools = {
  foo,
}

export { fooTools }
`,
  })

  assert.deepEqual(result.aggregate.allViolations, [])
})

test('tool file boundary check accepts dynamic workspace tool names inside descriptions', async () => {
  const result = await runToolFileBoundaryCheck({
    'packages/workspace/src/Foo.tool.ts': `import { WorkspaceKernelToolNames as wsTool } from '@velaros/core/constants/workspaceToolNames'
import { structureToolDescriptionForModel as toolDescription } from '@velaros/core/utils/ToolDescription'
import { z } from 'zod'
import type { AgentToolSpec } from './agent-tools'

const idSchema = z.string().describe('id')

const fooToolSpecs: AgentToolSpec[] = [
  {
    name: wsTool.read,
    description: toolDescription({
      description: '读取文件。',
      examples: [\`错误示例：\${wsTool.read}({ path: "src/app.ts" })。\`],
    }),
    schema: z.object({ id: idSchema }),
    execute: async () => ({}),
  },
]

export { fooToolSpecs }
`,
  })

  assert.deepEqual(result.aggregate.allViolations, [])
})

test('tool file boundary check rejects static workspace tool names inside descriptions', async () => {
  const result = await runToolFileBoundaryCheck({
    'packages/workspace/src/Foo.tool.ts': `import { WorkspaceKernelToolNames as wsTool } from '@velaros/core/constants/workspaceToolNames'
import { structureToolDescriptionForModel as toolDescription } from '@velaros/core/utils/ToolDescription'
import { z } from 'zod'
import type { AgentToolSpec } from './agent-tools'

const idSchema = z.string().describe('id')

const fooToolSpecs: AgentToolSpec[] = [
  {
    name: wsTool.read,
    description: toolDescription({
      description: '读取文件。',
      examples: ['错误示例：velaros_workspace_read({ path: "src/app.ts" })。'],
    }),
    schema: z.object({ id: idSchema }),
    execute: async () => ({}),
  },
]

export { fooToolSpecs }
`,
  })

  const messages = result.aggregate.allViolations.map((violation) => violation.message)
  assert.equal(result.exitCode, 1)
  assert.ok(messages.some((message) => message.includes('不要写 workspace 工具名')))
})

test('tool file boundary check rejects opaque multi-operation schemas', async () => {
  const result = await runToolFileBoundaryCheck({
    'packages/workspace/src/Foo.tool.ts': `import { WorkspaceKernelToolNames as wsTool } from '@velaros/core/constants/workspaceToolNames'
import { z } from 'zod'
import type { AgentToolSpec } from './agent-tools'

const referencedEditOperationsSchema = z.array(z.record(z.string(), z.unknown())).describe('opaque')

const fooToolSpecs: AgentToolSpec[] = [
  {
    name: wsTool.prepareEdit,
    description: '准备编辑。',
    schema: z.object({ operations: referencedEditOperationsSchema }),
    execute: async () => ({}),
  },
]

export { fooToolSpecs }
`,
  })

  const messages = result.aggregate.allViolations.map((violation) => violation.message)

  assert.equal(result.exitCode, 1)
  assert.ok(messages.some((message) => message.includes('不能用 z.record/z.unknown 代替多操作入口结构')))
})
