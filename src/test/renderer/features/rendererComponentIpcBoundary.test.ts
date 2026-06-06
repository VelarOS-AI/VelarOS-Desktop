/**
 * @test-meta
 * title: renderer 组件 IPC 边界
 * summary: 渲染层 · 展示组件和 feature surface 不直接依赖 rendererIpc，IPC 接线进入 hook/model adapter。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

const ComponentBoundaryFiles = [
  'features/chat/surfaces/ChatDebugPaneSurface.tsx',
  'features/workbench/components/editor/CodeMirrorEditor.tsx',
  'features/workbench/components/git/GitDiffEditorPanel.tsx',
] as const

function readRendererFile(relativePath: string): string {
  return readFileSync(resolve(RendererDir, relativePath), 'utf8')
}

test('selected renderer components do not import rendererIpc directly', () => {
  const violations = ComponentBoundaryFiles.filter((relativePath) => {
    const source = readRendererFile(relativePath)

    return /from ['"]@\/ipc['"]/u.test(source) || /\brendererIpc\./u.test(source)
  })

  assert.deepEqual(violations, [])
})
