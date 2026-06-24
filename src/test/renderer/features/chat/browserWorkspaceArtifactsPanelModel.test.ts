/**
 * @test-meta
 * title: 浏览器网站产物面板模型
 * summary: 渲染层 · 浏览器工作区：确保面板展示底层支持的全部产物类型，并按类型稳定分组。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { BrowserWorkspaceArtifactListItem } from '@velaros/core/types'

import {
  BrowserWorkspaceArtifactPanelKinds,
  createEmptyBrowserWorkspaceArtifactGroups,
  groupBrowserWorkspaceArtifacts,
} from '../../../../renderer/src/hooks/chat/browser/browserWorkspaceArtifactsPanelModel'

test('browser artifacts panel exposes every supported artifact kind in user-facing order', () => {
  assert.deepEqual(BrowserWorkspaceArtifactPanelKinds, [
    'page',
    'recipe',
    'extract',
    'note',
    'run',
    'download',
  ])
})

test('browser artifacts panel groups every supported artifact kind even when empty', () => {
  const groups = createEmptyBrowserWorkspaceArtifactGroups()

  assert.deepEqual(Object.keys(groups), BrowserWorkspaceArtifactPanelKinds)
  assert.deepEqual(groups.note, [])
  assert.deepEqual(groups.download, [])
})

test('browser artifacts panel keeps unsupported or future entries out of visible groups', () => {
  const pageArtifact = createArtifact('page', 'pages/home.json')
  const downloadArtifact = createArtifact('download', 'downloads/report.pdf')
  const unsupportedArtifact = createArtifact('legacy' as never, 'legacy/raw.txt')

  const groups = groupBrowserWorkspaceArtifacts([
    pageArtifact,
    downloadArtifact,
    unsupportedArtifact,
  ])

  assert.deepEqual(groups.page, [pageArtifact])
  assert.deepEqual(groups.download, [downloadArtifact])
  assert.deepEqual(groups.recipe, [])
})

function createArtifact(
  kind: BrowserWorkspaceArtifactListItem['kind'],
  relativePath: string
): BrowserWorkspaceArtifactListItem {
  return {
    kind,
    type: 'file',
    path: `/workspace/${relativePath}`,
    relativePath,
    name: relativePath.split('/').at(-1) ?? relativePath,
  }
}
