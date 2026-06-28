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

// Folder+Session 模型：项目/浏览器工作区 = folder 的成员会话，投影进 workspaceContexts。
const projectMemberContexts = [
  {
    id: 'session-a',
    space: WorkspaceSpaceKind.Project,
    title: 'repo-a',
    rootPath: '/repo-a',
    browserSiteUrl: null,
  },
  {
    id: 'session-b',
    space: WorkspaceSpaceKind.Project,
    title: 'repo-b',
    rootPath: '/repo-b',
    browserSiteUrl: null,
  },
  {
    id: 'session-browser',
    space: WorkspaceSpaceKind.Browser,
    title: 'example',
    rootPath: null,
    browserSiteUrl: 'https://example.com',
  },
]

const projectMemberSession = {
  id: 'session-a',
  kind: 'chat' as const,
  space: WorkspaceSpaceKind.Project,
  projectRef: '/repo-a',
  activeWorkspaceContextId: 'session-a',
  workspaceContexts: projectMemberContexts,
}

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
    currentSession: projectMemberSession,
    workspace,
    t,
  })

  assert.equal(items.find((item) => item.space === WorkspaceSpaceKind.System)?.disabled, false)
  assert.equal(items.find((item) => item.space === WorkspaceSpaceKind.Project)?.disabled, true)
  assert.equal(items.find((item) => item.space === WorkspaceSpaceKind.Browser)?.disabled, false)
})

test('space switcher menu only disables the active workspace and add-project during mutation', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    currentSession: projectMemberSession,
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


