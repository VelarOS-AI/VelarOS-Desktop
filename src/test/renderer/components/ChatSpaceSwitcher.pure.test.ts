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

const WorkspaceSpaceIconSourcePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../renderer/src/components/business/workspace/WorkspaceSpaceIcon.tsx'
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
      // 段标题固定为分类名（不再随活跃项目/浏览器变成 repo/url）。
      [WorkspaceSpaceKind.Project, false, false, 'Project'],
      [WorkspaceSpaceKind.Browser, false, false, 'Browser'],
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
      [WorkspaceSpaceKind.Project, false, false, 'Project'],
      [WorkspaceSpaceKind.Browser, true, true, 'Browser'],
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
  const iconSource = readFileSync(WorkspaceSpaceIconSourcePath, 'utf8')

  // 图标收敛到 WorkspaceSpaceIcon 单一来源；切换器不再自带 per-kind switch。
  assert.doesNotMatch(source, /ChromeBrowserIcon/u)
  assert.match(source, /<WorkspaceSpaceIcon space=\{item\.space\} size=\{13\} weight="bold" \/>/u)
  assert.doesNotMatch(iconSource, /ChromeBrowserIcon/u)
  assert.match(iconSource, /\[WorkspaceSpaceKind\.Browser\]: GlobeIcon/u)
})

test('space switcher selects the system chat context before activating system workspace', () => {
  const source = readFileSync(ChatSpaceSwitcherSourcePath, 'utf8')

  assert.match(source, /onSelectSystemWorkspaceContext\?: \(\) => boolean/u)
  assert.match(
    source,
    /case WorkspaceSpaceKind\.System:[\s\S]*onSelectSystemWorkspaceContext\?\.\(\)[\s\S]*void setSystemWorkspaceActive\(\)/u
  )
  assert.match(
    source,
    /case 'system':[\s\S]*onSelectSystemWorkspaceContext\?\.\(\)[\s\S]*void setSystemWorkspaceActive\(\)/u
  )
})

test('space switcher selects the browser chat context before opening browser workspace', () => {
  const source = readFileSync(ChatSpaceSwitcherSourcePath, 'utf8')

  assert.match(
    source,
    /onSelectBrowserWorkspaceContext\?: \(\s*url\?: LooseOptional<string>,\s*contextId\?: LooseOptional<string>\s*\) => boolean/u
  )
  assert.match(
    source,
    /case WorkspaceSpaceKind\.Browser:[\s\S]*selectBrowserChatContext\(item\.targetUrl, item\.targetContextId\)[\s\S]*enterBrowserSite\(item\.targetUrl\)/u
  )
  assert.match(
    source,
    /case 'browser-site':[\s\S]*selectBrowserChatContext\(action\.targetUrl, action\.targetContextId\)[\s\S]*enterBrowserSite\(action\.targetUrl\)/u
  )
  assert.match(
    source,
    /case 'browser-start':[\s\S]*selectBrowserChatContext\(\)[\s\S]*onOpenBrowserStartPage\?\.\(\)/u
  )
})

test('space switcher add-project adds the workspace via onAddWorkspace (mounts root on new member)', () => {
  const source = readFileSync(ChatSpaceSwitcherSourcePath, 'utf8')

  // add-project 与 add-system/add-browser 一致，走 addWorkspaceToFolder：在新建的项目成员上挂载根并切换右侧页面。
  assert.match(source, /case 'add-project':[\s\S]*onAddWorkspace\?\.\(WorkspaceSpaceKind\.Project\)/u)
  // 旧的把根挂在「切换前活跃成员」上的流程已移除（那会导致右侧页面不切换）。
  assert.doesNotMatch(source, /pickAndOpenProjectTarget/u)
  assert.doesNotMatch(source, /pickAndAddRoot/u)
})

test('space switcher does not bind the current projection before switching project context', () => {
  const source = readFileSync(ChatSpaceSwitcherSourcePath, 'utf8')

  assert.doesNotMatch(source, /onBindActiveSessionProject/u)
  assert.doesNotMatch(source, /bindActiveSessionProject/u)
  assert.match(
    source,
    /const selectProjectChatContext = \(targetPath: string\): boolean =>\s*onSelectProjectWorkspaceContext\?\.\(targetPath\) \?\? true/u
  )
})

test('space switcher menu exposes all roots, browser sites, and add project action', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    t,
    currentSession: {
      id: 'session-a',
      kind: 'chat',
      space: WorkspaceSpaceKind.Project,
      projectRef: '/repo-a',
      activeMemberSessionId: 'session-a',
      workspaceContexts: [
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
        // 一个会话一个浏览器工作区：下拉的浏览器项来自该浏览器成员（URL=当前页），不再按历史网址展开。
        {
          id: 'session-browser',
          space: WorkspaceSpaceKind.Browser,
          title: 'Browser',
          rootPath: null,
          browserSiteUrl: 'https://docs.example.com/path',
        },
      ],
    },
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
    ]),
    [
      ['system', WorkspaceSpaceKind.System, 'System', false, false, null],
      ['add-system', WorkspaceSpaceKind.System, 'Add', false, false, null],
      ['project-root', WorkspaceSpaceKind.Project, 'repo-a', false, false, '/repo-a'],
      ['project-root', WorkspaceSpaceKind.Project, 'repo-b', false, false, '/repo-b'],
      // 仅一个浏览器项（来自浏览器成员），不再因历史 browserSiteUrls 出现重复。
      ['browser-site', WorkspaceSpaceKind.Browser, 'docs.example.com', false, false, 'https://docs.example.com/path'],
      ['add-browser', WorkspaceSpaceKind.Browser, 'Add', false, false, null],
      ['add-project', WorkspaceSpaceKind.Project, 'Add', false, false, null],
    ]
  )
})

test('space switcher menu exposes the empty browser workspace action without saved sites', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    t,
    currentSession: {
      id: 'session-new',
      kind: 'chat',
      space: WorkspaceSpaceKind.System,
      projectRef: null,
    },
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

test('project-root action targets the root for in-session switching', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    t,
    currentSession: {
      id: 'session-new',
      kind: 'chat',
      space: WorkspaceSpaceKind.System,
      projectRef: null,
      activeMemberSessionId: 'session-new',
      workspaceContexts: [
        {
          id: 'session-new',
          space: WorkspaceSpaceKind.System,
          title: 'System',
          rootPath: null,
          browserSiteUrl: null,
        },
        {
          id: 'session-proj',
          space: WorkspaceSpaceKind.Project,
          title: 'repo-a',
          rootPath: '/repo-a',
          browserSiteUrl: null,
        },
      ],
    },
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

  // Folder+Session 模型：project-root = 项目成员会话，targetPath 供选中切到该成员；
  // active 由活跃成员决定（此处活跃成员是 system，故项目成员非 active）。
  assert.equal(projectAction?.targetPath, '/repo-a')
  assert.equal(projectAction?.active, false)
})

test('project-root action remains selectable from the empty browser workspace', () => {
  const actions = resolveChatSpaceSwitcherMenuActions({
    t,
    currentSession: {
      id: 'session-browser-start',
      kind: 'chat',
      space: WorkspaceSpaceKind.Project,
      projectRef: '/repo-a',
      activeMemberSessionId: 'session-browser-start',
      workspaceContexts: [
        {
          id: 'session-browser-start',
          space: WorkspaceSpaceKind.Project,
          title: 'repo-a',
          rootPath: '/repo-a',
          browserSiteUrl: null,
        },
      ],
    },
    workspace: {
      activeBrowserSiteContext: null,
      activeRootEntry: projectRoot('/repo-a', true),
      browserSiteUrls: [],
      isBrowserStartPageActive: true,
      isMutating: false,
      isSystemWorkspaceActive: false,
      workspaceRoots: [projectRoot('/repo-a', true)],
    },
  })

  const projectAction = actions.find((action) => action.kind === 'project-root')

  assert.equal(projectAction?.targetPath, '/repo-a')
  assert.equal(projectAction?.active, false)
  assert.equal(projectAction?.disabled, false)
})

test('space switcher owns its contextual root and site menu', () => {
  const source = readFileSync(ChatSpaceSwitcherSourcePath, 'utf8')

  assert.match(source, /BusinessCascadingMenu/u)
  assert.match(source, /resolveChatSpaceSwitcherMenuActions/u)
  assert.match(source, /executeMenuAction/u)
  // 模型 A（§12.6 修正）：project 切换走会话内 activeRoot 切换。
  assert.match(source, /selectWorkspaceRootAndLeaveBrowserSite/u)
  assert.doesNotMatch(
    source,
    /import\s+\{[^}]*WorkspaceSessionControl[^}]*\}\s+from ['"]@components\/business\/workspace/u
  )
})

test('space switcher menu items show only the workspace name (no left icon / right detail)', () => {
  const source = readFileSync(ChatSpaceSwitcherSourcePath, 'utf8')

  // 工作区条目仅显示名称（+ 勾选）：去掉了左侧图标与右侧分类标志。
  assert.doesNotMatch(source, /styles\.menuDetail/u)
  assert.match(source, /<span className=\{menu\.classes\.itemLabel\}>\{presentation\.label\}<\/span>/u)
  // 仅「添加工作区 / 起始页」动作保留 + 图标。
  assert.match(source, /isAddAction/u)
  assert.match(source, /isAddAction \? \(\s*<span className=\{styles\.menuGlyph\}/u)
})

test('space switcher can run inside the persistent top-center dock', () => {
  const source = readFileSync(ChatSpaceSwitcherSourcePath, 'utf8')

  assert.match(source, /variant\?:\s*'topbar'\s*\|\s*'dock'/u)
  assert.match(source, /variant = 'topbar'/u)
  assert.match(source, /data-variant=\{variant\}/u)
})
