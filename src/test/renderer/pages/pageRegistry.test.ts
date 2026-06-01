/**
 * @test-meta
 * title: 注册表
 * summary: 渲染层 · 页面：验证注册表的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import {
  DefaultPagePath,
  getPageDefinition,
  getPageDefinitionForSessionKind,
  getVisibleNavigationPageDefinitions,
  PageDefinitions,
  PageIds,
  PagePathById,
} from '../../../renderer/src/config/pages.config'

const TestDir = dirname(fileURLToPath(import.meta.url))

test('page registry binds ids, paths, and session kind rules', () => {
  assert.deepEqual(
    PageDefinitions.map((definition) => definition.id),
    [...PageIds]
  )
  assert.equal(DefaultPagePath, '/chat')
  assert.equal(PagePathById.workbench, '/workbench')
  assert.equal(getPageDefinition('settings').labelKey, 'common.settings')
  assert.equal(getPageDefinitionForSessionKind('chat')?.id, 'chat')
  assert.equal(getPageDefinitionForSessionKind('dev')?.id, 'devWorkbench')
})

test('page registry filters dev-gated navigation outside Vite dev runtime', () => {
  const visiblePageIds = getVisibleNavigationPageDefinitions({ debugFeaturesEnabled: true }).map(
    (definition) => definition.id
  )

  assert.deepEqual(visiblePageIds, ['chat', 'workbench', 'memory', 'settings'])
})

test('page registry fallback components avoid the renderer utility barrel', () => {
  const skeletonSource = readFileSync(
    resolve(
      TestDir,
      '../../../renderer/src/components/chat/conversation/cards/ChatConversationSkeleton.tsx'
    ),
    'utf8'
  )

  assert.equal(
    skeletonSource.includes("from '@utils'"),
    false,
    'page registry fallbacks must not import @utils because that barrel imports page config'
  )
})
