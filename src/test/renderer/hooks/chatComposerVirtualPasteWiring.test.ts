/**
 * @test-meta
 * title: 聊天组合器虚拟粘贴索引接线
 * summary: 渲染层 · 钩子源码约束：虚拟粘贴索引必须跟随草稿进入队列、直接提交和消息构造。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

test('composer draft interactions pass virtual paste references through queue and submit paths', () => {
  const source = readRendererFile(
    'features/chat/hooks/useChatPageComposerSurface/useChatPageComposerDraftInteractions.ts'
  )

  assert.match(source, /virtualPasteReferences: readonly ChatVirtualPasteReference\[\]/u)
  assert.match(
    source,
    /const virtualPasteReferences =\s*nextDraft\?\.virtualPasteReferences \?\? draft\.virtualPasteReferences/u
  )
  assert.match(source, /virtualPasteReferences: item\.virtualPasteReferences/u)
})

test('composer submission forwards virtual paste references into message construction', () => {
  const source = readRendererFile('hooks/chat/composer/useChatComposerSubmission.ts')

  assert.match(source, /virtualPasteReferences/u)
  assert.match(
    source,
    /buildComposerMessage\(\s*input,\s*\[\.\.\.files\],\s*locale,\s*virtualPasteReferences\s*\)/u
  )
})
