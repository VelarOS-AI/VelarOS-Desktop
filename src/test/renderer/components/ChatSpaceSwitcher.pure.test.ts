/**
 * @test-meta
 * title: 聊天空间切换器模型
 * summary: 渲染层 · 聊天：验证 SpaceSwitcher 三段空间模型的 active/disabled/label 派生。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { WorkspaceRootEntry } from '@velaros/core/types'

import {
  resolveChatSpaceSwitcherItems,
  resolveChatSpaceSwitcherMenuActions,
} from '../../../renderer/src/features/chat/surfaces/chatSpaceSwitcherModel'

const ChatSpaceSwitcherSourcePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../renderer/src/features/chat/surfaces/ChatSpaceSwitcher.tsx'
)

const t = (key: string): string => {
  switch (key) {
    case 'workspace.systemRoot':
      return 'System'
    case 'workspace.projectRoot':
      return 'Project'
    case 'workspace.browserSite':
      return 'Browser'
    case 'workspace.add':
      return 'Add'
    default:
      return key
  }
}

function projectRoot(path: string, active: boolean): WorkspaceRootEntry {
  return {
    path,
    active,
    exists: true,
    removable: true,
    source: 'project',
  }
}

test('space switcher marks system active when no project or browser context is active', () => {
  const items = resolveChatSpaceSwitcherItems({
    t,
    workspace: {
      activeBrowserSiteContext: null,
      activeRootEntry: null,
      browserSiteUrls: ['https://example.com'],
      isMutating: false,
      isSystemWorkspaceActive: true,
      workspaceRoots: [projectRoot('/repo', false)],
    },
  })

  assert.deepEqual(
    items.map((item) => [item.space, item.active, item.disabled, item.label]),
    [
      [WorkspaceSpaceKind.System, true, true, 'System'],
      [WorkspaceSpaceKind.Project, false, false, 'repo'],
      [WorkspaceSpaceKind.Browser, false, false, 'example.com'],
    ]
  )
})

test('space switcher keeps browser active while project remains selectable', () => {
  const items = resolveChatSpaceSwitcherItems({
    t,
    workspace: {
      activeBrowserSiteContext: {
        url: 'https://docs.example.com/path',
        workspaceRoot: '/browser-workspace',
      },
      activeRootEntry: projectRoot('/repo', true),
      browserSiteUrls: ['https://docs.example.com/path'],
      isMutating: false,
      isSystemWorkspaceActive: false,
      workspaceRoots: [projectRoot('/repo', true)],
    },
  })

  assert.deepEqual(
    items.map((item) => [item.space, item.active, item.disabled, item.label]),
    [
      [WorkspaceSpaceKind.System, false, false, 'System'],
      [WorkspaceSpaceKind.Project, false, false, 'repo'],
      [WorkspaceSpaceKind.Browser, true, true, 'docs.example.com'],
    ]
  )
})

test('space switcher disables missing project and browser targets', () => {
  const items = resolveChatSpaceSwitcherItems({
    t,
    workspace: {
      activeBrowserSiteContext: null,
      activeRootEntry: null,
      browserSiteUrls: [],
      isMutating: false,
      isSystemWorkspaceActive: true,
      workspaceRoots: [],
    },
  })

  assert.deepEqual(
    items.map((item) => [item.space, item.active, item.disabled, item.label]),
    [
      [WorkspaceSpaceKind.System, true, true, 'System'],
      [WorkspaceSpaceKind.Project, false, true, 'Project'],
      [WorkspaceSpaceKind.Browser, false, false, 'Browser'],
    ]
  )
})

test('space switcher can activate an empty browser workspace before a site exists', () => {
  const items = resolveChatSpaceSwitcherItems({
    t,
    workspace: {
      activeBrowserSiteContext: null,
      activeRootEntry: null,
      browserSiteUrls: [],
      isBrowserStartPageActive: true,
      isMutating: false,
      isSystemWorkspaceActive: false,
      workspaceRoots: [],
    },
  })

  assert.deepEqual(
    items.map((item) => [item.space, item.active, item.disabled, item.label, item.targetUrl ?? null]),
    [
      [WorkspaceSpaceKind.System, false, false, 'System', null],
      [WorkspaceSpaceKind.Project, false, true, 'Project', null],
      [WorkspaceSpaceKind.Browser, true, true, 'Browser', null],
    ]
  )
})

test('space switcher uses a monochrome browser workspace glyph', () => {
  const source = readFileSync(ChatSpaceSwitcherSourcePath, 'utf8')

  assert.doesNotMatch(source, /ChromeBrowserIcon/u)
  assert.match(source, /GlobeIcon/u)
  assert.match(source, /case WorkspaceSpaceKind\.Browser:[\s\S]*<GlobeIcon size=\{13\} weight="bold" \/>/u)
})

test('space switcher menu exposes all roots, browser sites, and add project action', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    t,
    currentSession: {
      id: 'session-a',
      kind: 'chat',
      projectRef: '/repo-a',
    },
    sessions: [
      {
        id: 'session-a',
        kind: 'chat',
        projectRef: '/repo-a',
        updatedAt: 100,
      },
      {
        id: 'session-b',
        kind: 'chat',
        projectRef: '/repo-b',
        updatedAt: 200,
      },
    ],
    workspace: {
      activeBrowserSiteContext: {
        url: 'https://docs.example.com/path',
        workspaceRoot: '/browser-workspace',
      },
      activeRootEntry: projectRoot('/repo-a', true),
      browserSiteUrls: ['https://docs.example.com/path', 'https://app.other.com'],
      isMutating: false,
      isSystemWorkspaceActive: false,
      workspaceRoots: [projectRoot('/repo-a', true), projectRoot('/repo-b', false)],
    },
  })

  assert.deepEqual(
    actions.map((action) => [
      action.kind,
      action.space,
      action.label,
      action.active,
      action.disabled,
      action.targetPath ?? action.targetUrl ?? null,
      action.targetSessionId ?? null,
      action.navigationKind ?? null,
    ]),
    [
      ['system', WorkspaceSpaceKind.System, 'System', false, false, null, null, null],
      ['project-root', WorkspaceSpaceKind.Project, 'repo-a', false, false, '/repo-a', 'session-a', 'select-session'],
      ['project-root', WorkspaceSpaceKind.Project, 'repo-b', false, false, '/repo-b', 'session-b', 'select-session'],
      ['browser-site', WorkspaceSpaceKind.Browser, 'docs.example.com', true, true, 'https://docs.example.com/path', null, null],
      ['browser-site', WorkspaceSpaceKind.Browser, 'app.other.com', false, false, 'https://app.other.com', null, null],
      ['add-project', WorkspaceSpaceKind.Project, 'Add', false, false, null, null, 'create-session'],
    ]
  )
})

test('space switcher menu exposes the empty browser workspace action without saved sites', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    t,
    currentSession: {
      id: 'session-new',
      kind: 'chat',
      projectRef: null,
    },
    sessions: [],
    workspace: {
      activeBrowserSiteContext: null,
      activeRootEntry: null,
      browserSiteUrls: [],
      isBrowserStartPageActive: false,
      isMutating: false,
      isSystemWorkspaceActive: true,
      workspaceRoots: [],
    },
  })

  const browserAction = actions.find((action) => action.kind === 'browser-start')

  assert.equal(browserAction?.space, WorkspaceSpaceKind.Browser)
  assert.equal(browserAction?.label, 'Browser')
  assert.equal(browserAction?.active, false)
  assert.equal(browserAction?.disabled, false)
  assert.equal(browserAction?.targetUrl, undefined)
})

test('unbound sessions bind the selected project instead of navigating away', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    t,
    currentSession: {
      id: 'session-new',
      kind: 'chat',
      projectRef: null,
    },
    sessions: [],
    workspace: {
      activeBrowserSiteContext: null,
      activeRootEntry: null,
      browserSiteUrls: [],
      isMutating: false,
      isSystemWorkspaceActive: true,
      workspaceRoots: [projectRoot('/repo-a', false)],
    },
  })

  const projectAction = actions.find((action) => action.kind === 'project-root')

  assert.equal(projectAction?.targetPath, '/repo-a')
  assert.equal(projectAction?.navigationKind, 'bind-current')
  assert.equal(projectAction?.targetSessionId, 'session-new')
})

test('space switcher owns its contextual root and site menu', () => {
  const source = readFileSync(ChatSpaceSwitcherSourcePath, 'utf8')

  assert.match(source, /BusinessCascadingMenu/u)
  assert.match(source, /resolveChatSpaceSwitcherMenuActions/u)
  assert.match(source, /pickProjectDirectory/u)
  assert.match(source, /onOpenProjectSession/u)
  assert.match(source, /executeMenuAction/u)
  assert.doesNotMatch(source, /case 'project-root':[\s\S]{0,240}selectWorkspaceRootAndLeaveBrowserSite/u)
  assert.doesNotMatch(
    source,
    /import\s+\{[^}]*WorkspaceSessionControl[^}]*\}\s+from ['"]@components\/business\/workspace/u
  )
})

test('space switcher can run inside the persistent top-center dock', () => {
  const source = readFileSync(ChatSpaceSwitcherSourcePath, 'utf8')

  assert.match(source, /variant\?:\s*'topbar'\s*\|\s*'dock'/u)
  assert.match(source, /variant = 'topbar'/u)
  assert.match(source, /data-variant=\{variant\}/u)
})
