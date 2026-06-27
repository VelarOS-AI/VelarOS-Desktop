/**
 * @test-meta
 * title: Chat space switcher model
 * summary: 渲染层 · 多工作区：执行中仍允许切换到其它工作区，只禁用当前项和会产生新 mutation 的动作。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  resolveChatSpaceSwitcherItems,
  resolveChatSpaceSwitcherMenuActions,
} from '../../../renderer/src/features/chat/surfaces/chatSpaceSwitcherModel'

const t = (key: string): string => key

const workspace = {
  activeBrowserSiteContext: null,
  activeRootEntry: {
    path: '/repo-a',
    label: 'repo-a',
    source: 'project' as const,
    active: true,
    exists: true,
    removable: true,
  },
  browserSiteUrls: ['https://example.com'],
  isBrowserStartPageActive: false,
  isMutating: true,
  isSystemWorkspaceActive: false,
  workspaceRoots: [
    {
      path: '/repo-a',
      label: 'repo-a',
      source: 'project' as const,
      active: true,
      exists: true,
      removable: true,
    },
    {
      path: '/repo-b',
      label: 'repo-b',
      source: 'project' as const,
      active: false,
      exists: true,
      removable: true,
    },
  ],
}

test('space switcher keeps inactive workspace targets selectable while a run is active', () => {
  const items = resolveChatSpaceSwitcherItems({
    currentSession: {
      id: 'session-a',
      kind: 'chat',
      space: WorkspaceSpaceKind.Project,
      projectRef: '/repo-a',
    },
    workspace,
    t,
  })

  assert.equal(items.find((item) => item.space === WorkspaceSpaceKind.System)?.disabled, false)
  assert.equal(items.find((item) => item.space === WorkspaceSpaceKind.Project)?.disabled, true)
  assert.equal(items.find((item) => item.space === WorkspaceSpaceKind.Browser)?.disabled, false)
})

test('space switcher menu only disables the active workspace and add-project during mutation', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    currentSession: {
      id: 'session-a',
      kind: 'chat',
      space: WorkspaceSpaceKind.Project,
      projectRef: '/repo-a',
    },
    workspace,
    t,
  })

  assert.equal(actions.find((action) => action.kind === 'system')?.disabled, false)
  assert.equal(
    actions.find((action) => action.kind === 'project-root' && action.targetPath === '/repo-a')
      ?.disabled,
    true
  )
  assert.equal(
    actions.find((action) => action.kind === 'project-root' && action.targetPath === '/repo-b')
      ?.disabled,
    false
  )
  assert.equal(actions.find((action) => action.kind === 'browser-site')?.disabled, false)
  assert.equal(actions.find((action) => action.kind === 'add-project')?.disabled, true)
})

test('space switcher menu exposes browser workspace contexts as addressable targets', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    currentSession: {
      id: 'session-a',
      kind: 'chat',
      space: WorkspaceSpaceKind.Browser,
      projectRef: '/repo-a',
      activeWorkspaceContextId: 'ctx-browser-docs',
      workspaceContexts: [
        {
          id: 'ctx-system',
          space: WorkspaceSpaceKind.System,
          title: 'System',
          rootPath: null,
          browserSiteUrl: null,
        },
        {
          id: 'ctx-browser-docs',
          space: WorkspaceSpaceKind.Browser,
          title: 'docs.example.com',
          rootPath: null,
          browserSiteUrl: 'https://docs.example.com/guide',
        },
        {
          id: 'ctx-browser-app',
          space: WorkspaceSpaceKind.Browser,
          title: 'app.example.com',
          rootPath: null,
          browserSiteUrl: 'https://app.example.com/dashboard',
        },
      ],
    },
    workspace: {
      ...workspace,
      activeBrowserSiteContext: null,
      browserSiteUrls: [],
      isMutating: false,
      isSystemWorkspaceActive: false,
    },
    t,
  })

  assert.deepEqual(
    actions
      .filter((action) => action.kind === 'browser-site')
      .map((action) => [
        action.targetContextId,
        action.targetUrl,
        action.active,
        action.disabled,
      ]),
    [
      ['ctx-browser-docs', 'https://docs.example.com/guide', true, true],
      ['ctx-browser-app', 'https://app.example.com/dashboard', false, false],
    ]
  )
})

test('browser workspace context active state is keyed by context id instead of site host', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    currentSession: {
      id: 'session-a',
      kind: 'chat',
      space: WorkspaceSpaceKind.Browser,
      projectRef: '/repo-a',
      activeWorkspaceContextId: 'ctx-browser-guide',
      workspaceContexts: [
        {
          id: 'ctx-browser-guide',
          space: WorkspaceSpaceKind.Browser,
          title: 'guide',
          rootPath: null,
          browserSiteUrl: 'https://docs.example.com/guide',
        },
        {
          id: 'ctx-browser-api',
          space: WorkspaceSpaceKind.Browser,
          title: 'api',
          rootPath: null,
          browserSiteUrl: 'https://docs.example.com/api',
        },
      ],
    },
    workspace: {
      ...workspace,
      activeBrowserSiteContext: {
        url: 'https://docs.example.com/guide',
        workspaceRoot: '/browser-workspace',
      },
      browserSiteUrls: [],
      isMutating: false,
      isSystemWorkspaceActive: false,
    },
    t,
  })

  assert.deepEqual(
    actions
      .filter((action) => action.kind === 'browser-site')
      .map((action) => [action.targetContextId, action.active, action.disabled]),
    [
      ['ctx-browser-guide', true, true],
      ['ctx-browser-api', false, false],
    ]
  )
})
