/**
 * @test-meta
 * title: 工具参数捆绑
 * summary: 共享 · 工具契约工具契约：工具参数捆绑的定义、导出与参数捆绑。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import {
  canonicalizeProviderInputSchema,
  createToolSchemaBundle,
  schemaToInputSchema,
} from '@velaros/core/tool-contract'

function collectRefs(value: unknown, refs: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((item) => collectRefs(item, refs))
    return refs
  }
  if (!value || typeof value !== 'object') return refs
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (key === '$ref' && typeof nested === 'string') refs.push(nested)
    else collectRefs(nested, refs)
  }
  return refs
}

test('createToolSchemaBundle extracts shared definitions and keeps refs resolvable', () => {
  const sharedTargetSchema = z.strictObject({
    path: z.string().describe('工作区相对路径。'),
    revision: z.string().describe('文件 revision。'),
  }).describe('带 revision 的目标。')
  const tools = [
    {
      name: 'read_target',
      description: '描述：读取目标。\n\n适合：\n- 测试。\n\n禁止：\n- 测试。\n\n用法：\n- 测试。\n\n示例：\n- 测试。\n\n注意：\n- 测试。',
      schema: z.strictObject({
        target: sharedTargetSchema,
      }),
    },
    {
      name: 'validate_target',
      description: '描述：校验目标。\n\n适合：\n- 测试。\n\n禁止：\n- 测试。\n\n用法：\n- 测试。\n\n示例：\n- 测试。\n\n注意：\n- 测试。',
      schema: z.strictObject({
        target: sharedTargetSchema,
      }),
    },
  ]

  const bundle = createToolSchemaBundle(tools, { sharedSchemaExternalUri: 'test-shared' })

  assert.equal(bundle.schemaVersion, 1)
  assert.deepEqual(bundle.tools.map((tool) => tool.name), ['read_target', 'validate_target'])
  assert.ok(Object.keys(bundle.$defs).length > 0)
  assert.ok(JSON.stringify(bundle.tools).includes('#/$defs/'))
  for (const ref of collectRefs(bundle)) {
    assert.match(ref, /^#\/\$defs\//)
    assert.ok(bundle.$defs[ref.slice('#/$defs/'.length)], `missing shared def for ${ref}`)
  }
})

test('schemaToInputSchema adds model-visible read bounds for read-like schemas', () => {
  // 字段名与真实 read 工具 schema 对齐:path(值可为数组),而不是 paths。
  const readSchema = z.strictObject({
    path: z.array(z.string()).min(1),
    range: z.strictObject({
      startLine: z.number().optional(),
      endLine: z.number().optional(),
    }).optional(),
    maxBytes: z.number().optional(),
    maxChars: z.number().optional(),
    allowUnbounded: z.boolean().optional(),
  })

  const inputSchema = schemaToInputSchema(readSchema)
  const requiredFields = new Set(
    ((inputSchema.anyOf ?? []) as Array<{ required?: string[] }>).flatMap((branch) => branch.required ?? [])
  )

  assert.equal(requiredFields.has('range'), true)
  assert.equal(requiredFields.has('maxBytes'), true)
  assert.equal(requiredFields.has('maxChars'), true)
  assert.equal(requiredFields.has('allowUnbounded'), true)
})

test('canonicalizeProviderInputSchema stabilizes provider JSON schema payloads', () => {
  const schema = canonicalizeProviderInputSchema({
    required: ['zeta', 'alpha'],
    type: 'object',
    properties: {
      zeta: { type: 'string', required: true },
      alpha: { enum: ['b', 'a'] },
    },
    dependentRequired: {
      zeta: ['beta', 'alpha'],
      alpha: true,
    },
    $defs: {
      target: {
        required: ['path', 'revision'],
        type: 'object',
        properties: {
          revision: { type: 'string' },
          path: { type: 'string' },
        },
      },
    },
  })

  assert.deepEqual(Object.keys(schema), ['$defs', 'dependentRequired', 'properties', 'required', 'type'])
  assert.deepEqual(schema.required, ['alpha', 'zeta'])
  assert.deepEqual(schema.dependentRequired, { zeta: ['alpha', 'beta'] })
  assert.deepEqual(Object.keys(schema.properties as Record<string, unknown>), ['alpha', 'zeta'])
  assert.deepEqual(
    ((schema.properties as any).zeta),
    { type: 'string' }
  )
  assert.deepEqual(Object.keys((schema.$defs as any).target.properties), ['path', 'revision'])
})

test('canonicalizeProviderInputSchema returns a valid empty object schema for missing input', () => {
  assert.deepEqual(canonicalizeProviderInputSchema(undefined), { type: 'object' })
})
