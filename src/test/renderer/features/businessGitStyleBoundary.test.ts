/**
 * @test-meta
 * title: business git 样式域边界
 * summary: 渲染层 · business/git 组件使用业务域样式，不反向依赖 shell TopBar CSS module。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

const BusinessGitFiles = [
  'components/business/git/GitChangeStats.tsx',
  'components/business/git/WorkspaceGitBranchMenu.tsx',
  'components/business/git/WorkspaceGitCommitControl.tsx',
  'components/business/git/WorkspaceGitCreateBranchDialog.tsx',
] as const

test('business git components do not import shell TopBar styles', () => {
  const violations = BusinessGitFiles.filter((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return /styles\/components\/shell\/TopBar\.module\.css/u.test(source)
  })

  assert.deepEqual(violations, [])
})
