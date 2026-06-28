/**
 * @test-meta
 * title: 侧边栏会话列表按 workspace context 隔离
 * summary: 渲染层 · 纯函数：同一会话内的不同 workspace context 必须在侧边栏形成独立条目。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  toChatSessionListItems,
} from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import type { ChatSession } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFreshSession,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

test('chat session list exposes one sidebar item per workspace context', () => {
  const base = createFreshSession({
    id: 'session-sidebar-contexts',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const template = base.workspaceContexts[0]!
  const alphaContext = {
    ...template,
    id: 'ctx-alpha',
    title: 'repo-alpha',
    rootPath: '/repo-alpha',
    createdAt: 110,
    updatedAt: 130,
    messages: [
      {
        id: 'alpha-message',
        role: 'user',
        blocks: [makeTextBlock('alpha')],
        timestamp: 120,
      },
    ],
  } satisfies ChatSession['workspaceContexts'][number]
  const betaContext = {
    ...template,
    id: 'ctx-beta',
    title: 'repo-beta',
    rootPath: '/repo-beta',
    createdAt: 210,
    updatedAt: 230,
    messages: [],
  } satisfies ChatSession['workspaceContexts'][number]

  const items = toChatSessionListItems({
    ...base,
    title: 'Build task',
    activeWorkspaceContextId: 'ctx-beta',
    workspaceContexts: [alphaContext, betaContext],
  })

  assert.deepEqual(
    items.map((item) => ({
      id: item.id,
      itemId: item.itemId,
      workspaceContextId: item.workspaceContextId,
      workspaceTitle: item.workspaceTitle,
      workspaceRoot: item.workspaceRoot,
      isEmpty: item.isEmpty,
      updatedAt: item.updatedAt,
    })),
    [
      {
        id: 'session-sidebar-contexts',
        itemId: 'session-sidebar-contexts:workspace:ctx-alpha',
        workspaceContextId: 'ctx-alpha',
        workspaceTitle: 'repo-alpha',
        workspaceRoot: '/repo-alpha',
        isEmpty: false,
        updatedAt: 130,
      },
      {
        id: 'session-sidebar-contexts',
        itemId: 'session-sidebar-contexts:workspace:ctx-beta',
        workspaceContextId: 'ctx-beta',
        workspaceTitle: 'repo-beta',
        workspaceRoot: '/repo-beta',
        isEmpty: true,
        updatedAt: 230,
      },
    ]
  )
})

test('chat session list does not synthesize sidebar items without workspace contexts', () => {
  const session = {
    ...createFreshSession({
      id: 'session-without-contexts',
      createdAt: 100,
      projectRef: '/repo-alpha',
    }),
    workspaceContexts: [],
    activeWorkspaceContextId: 'ctx-missing',
  }

  assert.deepEqual(toChatSessionListItems(session), [])
})

test('browser workspace contexts keep their own sidebar identity', () => {
  const base = createFreshSession({
    id: 'session-browser-context',
    createdAt: 100,
  })
  const template = base.workspaceContexts[0]!
  const browserContext = {
    ...template,
    id: 'ctx-browser-docs',
    title: 'Docs',
    space: WorkspaceSpaceKind.Browser,
    rootPath: null,
    browserSiteUrl: 'https://example.test/docs',
    updatedAt: 180,
  } satisfies ChatSession['workspaceContexts'][number]

  const [item] = toChatSessionListItems({
    ...base,
    workspaceContexts: [browserContext],
    activeWorkspaceContextId: browserContext.id,
  })

  assert.equal(item?.itemId, 'session-browser-context:workspace:ctx-browser-docs')
  assert.equal(item?.workspaceSpace, WorkspaceSpaceKind.Browser)
  assert.equal(item?.browserSiteUrl, 'https://example.test/docs')
})
