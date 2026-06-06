/**
 * @test-meta
 * title: renderer prototype extension 样式边界
 * summary: 渲染层 · 空字符串/空数组判断使用项目原型扩展，不回退到 length/trim().length。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

const PrototypeExtensionBoundaryFiles = [
  'components/chat/ChatBranchControl.tsx',
  'components/chat/composer/chatInputInteractionState.pure.ts',
  'components/shell/sidebar/sidebarSessionTitleAnimation.pure.ts',
  'hooks/chat/composer/useComposerPromptFeatures.pure.ts',
  'hooks/chat/state/session/chatSessionMessageState.ts',
  'hooks/chat/state/session/chatSessionPersistencePolicy.pure.ts',
  'utils/chat/thinkingTranslation.utils.ts',
] as const

const LengthEmptinessPatterns = [
  /\.trim\(\)\.length\s*(?:[>=]=?|===)\s*0/u,
  /\.length\s*(?:>|>=|<=|===)\s*0/u,
  /\.length\s*>=\s*1/u,
  /(?:featureIds|validRanks)\.length\s*\?/u,
] as const

test('renderer emptiness checks use prototype extensions', () => {
  const violations = PrototypeExtensionBoundaryFiles.filter((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return LengthEmptinessPatterns.some((pattern) => pattern.test(source))
  })

  assert.deepEqual(violations, [])
})
