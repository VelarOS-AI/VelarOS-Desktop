/**
 * @test-meta
 * title: 工具契约定义
 * summary: 共享 · 工具契约工具契约：工具契约定义的定义、导出与模式捆绑。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import {
  createToolConceptLookup,
  defineToolConcepts,
  defineToolContract,
  defineToolRuntimeSpec,
  isToolContractSpec,
  renderToolExampleInputs,
  ToolContractExampleRegistry,
} from '@velaros/core/tool-contract'
import { isStructuredToolDescription } from '@velaros/core/utils/ToolDescription'

test('defineToolContract renders structured descriptions and records typed examples', () => {
  const examples = new ToolContractExampleRegistry()
  const tool = defineToolContract(
    {
      name: 'sample_read',
      category: 'workspace-inspect',
      role: 'inspect',
      summary: '读取已定位文件内容。',
      suitable: ['需要读取有界正文窗口。'],
      forbidden: ['不要用于路径发现。'],
      protocol: ['先定位路径，再有界读取。'],
      usage: ['传 paths，并提供 range、maxBytes 或 maxChars。'],
      examples: [{ paths: ['src/app.ts'], maxChars: 1000 }],
      notes: ['读取必须有界。'],
      schema: z.strictObject({
        paths: z.array(z.string()).min(1),
        maxChars: z.number().int().positive(),
      }),
      permissions: ['fs:read'],
      execute: async (input) => input.paths,
    },
    examples
  )

  assert.equal(isToolContractSpec(tool), true)
  assert.equal(tool.name, 'sample_read')
  assert.equal(tool.category, 'workspace-inspect')
  assert.equal(tool.role, 'inspect')
  assert.equal(isStructuredToolDescription(tool.description), true)
  assert.match(tool.description, /^描述：读取已定位文件内容。/)
  assert.match(tool.description, /强制流程：\n- 先定位路径，再有界读取。/)
  assert.deepEqual(examples.get('sample_read'), [{ paths: ['src/app.ts'], maxChars: 1000 }])
  assert.deepEqual(renderToolExampleInputs([{ paths: ['src/app.ts'], maxChars: 1000 }]), [
    "调用参数示例：{ paths: ['src/app.ts'], maxChars: 1000 }。",
  ])
  assert.deepEqual(renderToolExampleInputs([{ content: 'first\nsecond' }]), [
    "调用参数示例：{ content: 'first\\nsecond' }。",
  ])
})

test('defineToolContract rejects examples outside the declared schema', () => {
  assert.throws(
    () =>
      defineToolContract({
        name: 'bad_example_tool',
        category: 'general',
        role: 'inspect',
        summary: '测试错误示例。',
        suitable: ['需要验证示例。'],
        forbidden: ['不要接受 schema 外字段。'],
        usage: ['传 query。'],
        examples: [{ q: 'missing field' }],
        notes: ['示例必须和 schema 同步。'],
        schema: z.strictObject({
          query: z.string(),
        }),
        execute: async (input) => input,
      }),
    /example.*schema/
  )
})

test('defineToolRuntimeSpec rejects surface examples outside the surface schema', () => {
  assert.throws(
    () =>
      defineToolRuntimeSpec({
        name: 'bad_surface_example_tool',
        category: 'general',
        role: 'inspect',
        summary: '测试错误 surface 示例。',
        suitable: ['需要验证 surface 示例。'],
        forbidden: ['不要接受 schema 外字段。'],
        usage: ['传 query。'],
        examples: [{ query: 'ok' }],
        notes: ['示例必须和 schema 同步。'],
        schema: z.strictObject({
          query: z.string(),
        }),
        surfaces: {
          guided: {
            role: 'inspect',
            summary: '测试 guided surface。',
            suitable: ['需要验证 guided 示例。'],
            forbidden: ['不要接受 schema 外字段。'],
            usage: ['传 query。'],
            examples: [{ q: 'missing field' }],
            notes: ['示例必须和 surface schema 同步。'],
            schema: z.strictObject({
              query: z.string(),
            }),
          },
        },
        permissions: [],
        execute: async (input) => input,
      }),
    /example.*schema/
  )
})

test('tool concept lookup composes package-specific concepts without hard-coding domains in core', () => {
  const WorkspaceConcepts = defineToolConcepts({
    revisionGuard: '编辑前应取得最新 revision。',
    targetId: '优先使用 targetId。',
  })
  const workspaceConcept = createToolConceptLookup(WorkspaceConcepts)

  assert.equal(workspaceConcept('revisionGuard'), '编辑前应取得最新 revision。')
  assert.equal(workspaceConcept('targetId'), '优先使用 targetId。')
})
