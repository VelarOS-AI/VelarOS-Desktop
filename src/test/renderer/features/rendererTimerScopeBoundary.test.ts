/**
 * @test-meta
 * title: renderer timer 生命周期边界
 * summary: 渲染层 · 长期组件和 hook 不直接调用原生 timer，统一通过 TimerScope / useTimerScope 绑定生命周期。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

const TimerBoundaryFiles = [
  'components/chat/conversation/layout/ChatConversationPane.tsx',
  'components/shell/sidebar/SidebarSessionRow.tsx',
  'features/chat/hooks/useChatConversationPaneLazyLoad.ts',
  'features/workbench/components/codeGraph/CodeGraphCanvas.tsx',
  'hooks/ui/useScrollToBottom.ts',
] as const

const RawTimerCallPattern =
  /\b(?:window\.)?(?:setTimeout|clearTimeout|requestAnimationFrame|cancelAnimationFrame)\s*\(/u
const RawTimerCapabilityGuardPattern = /typeof\s+globalThis\.requestAnimationFrame\s*===\s*['"]function['"]/u

test('selected renderer files route timers through TimerScope', () => {
  const violations = TimerBoundaryFiles.filter((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return RawTimerCallPattern.test(source)
  })

  assert.deepEqual(violations, [])
})

test('chat pane preload uses semantic timer capability guards', () => {
  const source = readFileSync(
    resolve(RendererDir, 'features/chat/hooks/useChatConversationPaneLazyLoad.ts'),
    'utf8',
  )

  assert.equal(RawTimerCapabilityGuardPattern.test(source), false)
})
