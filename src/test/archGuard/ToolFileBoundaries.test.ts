import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import type { Check } from '../../../packages/arch-guard/src/core/defineCheck'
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
        checks: [toolFileBoundaries as unknown as Check],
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
