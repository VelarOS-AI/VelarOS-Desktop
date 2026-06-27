/**
 * @test-meta
 * title: 工作区 context 视图投影
 * summary: 渲染层 · 状态：active context 与顶层视图的单向派生、切换 round-trip 不丢内容。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  createFreshSession,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  createSession,
  restoreSessionFromDisk,
  selectOrCreateSessionProjectWorkspaceContext,
  selectOrCreateSessionSystemWorkspaceContext,
  selectSessionWorkspaceContext,
  serializeSessionForDisk,
  updateSessionWorkspaceContext,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'
import type {
  ChatSession,
  StoredChatSession,
} from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'

function createMessage(id: string, role: ChatMessage['role'], timestamp: number): ChatMessage {
  return { id, role, blocks: [makeTextBlock(`${role}:${id}`)], timestamp }
}

/** active=ctx-beta 的双 context 会话，顶层视图镜像 beta。 */
function buildTwoContextSession(): ChatSession {
  const base = createSession('session-1', 100)
  const template = base.workspaceContexts[0]!
  const alphaMessages = [createMessage('alpha-1', 'user', 1_000)]
  const betaMessages = [createMessage('beta-1', 'user', 1_200)]
  return {
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    messages: betaMessages,
    workspaceContexts: [
      { ...template, id: 'ctx-alpha', title: 'Alpha', rootPath: '/repo/alpha', messages: alphaMessages },
      { ...template, id: 'ctx-beta', title: 'Beta', rootPath: '/repo/beta', messages: betaMessages },
    ],
  }
}

test('已提交的顶层视图改动在切走再切回后保留（committed edit round-trip）', () => {
  const session = buildTwoContextSession()
  const activeContext = session.workspaceContexts.find((context) => context.id === 'ctx-beta')!

  // 真实写入会推进 updatedAt（updateSessionWorkspaceContext 的语义）；
  // 切走再切回，beta 的改动必须完整保留，且不得污染 alpha。
  const mutated: ChatSession = {
    ...session,
    updatedAt: activeContext.updatedAt + 1,
    messages: [...session.messages, createMessage('beta-2', 'assistant', 1_300)],
  }

  const afterSwitchAway = selectSessionWorkspaceContext(mutated, 'ctx-alpha')
  const afterSwitchBack = selectSessionWorkspaceContext(afterSwitchAway, 'ctx-beta')

  assert.deepEqual(
    afterSwitchBack.messages.map((message) => message.id),
    ['beta-1', 'beta-2']
  )
  assert.deepEqual(
    afterSwitchBack.workspaceContexts
      .find((context) => context.id === 'ctx-beta')
      ?.messages.map((message) => message.id),
    ['beta-1', 'beta-2']
  )
  // 切走的 alpha 不应被 beta 的改动污染（无串台/篡位）。
  assert.deepEqual(
    afterSwitchAway.messages.map((message) => message.id),
    ['alpha-1']
  )
})

test('系统 → 项目 → 切回系统，系统工作区内容仍在（repro: 系统工作区空了）', () => {
  // 会话起于 System 空间并已有内容。
  const base = createSession('session-sys', 100, undefined, '', 'chat', null, undefined, undefined, false, undefined, true)
  const systemCtxId = base.activeWorkspaceContextId
  const systemMessage = createMessage('sys-1', 'user', 1_000)
  const sessionInSystem: ChatSession = {
    ...base,
    updatedAt: 1_000,
    messages: [systemMessage],
    workspaceContexts: base.workspaceContexts.map((context) =>
      context.id === systemCtxId
        ? { ...context, space: WorkspaceSpaceKind.System, messages: [systemMessage], updatedAt: 1_000 }
        : context
    ),
  }
  assert.equal(
    sessionInSystem.workspaceContexts.find((context) => context.id === systemCtxId)?.space,
    WorkspaceSpaceKind.System
  )

  // 打开项目并在项目里发消息。
  const inProject = selectOrCreateSessionProjectWorkspaceContext(sessionInSystem, '/repo')
  const projectCtxId = inProject.activeWorkspaceContextId
  const inProjectWithMsg: ChatSession = {
    ...inProject,
    updatedAt: 2_000,
    messages: [createMessage('proj-1', 'user', 2_000)],
    workspaceContexts: inProject.workspaceContexts.map((context) =>
      context.id === projectCtxId
        ? { ...context, messages: [createMessage('proj-1', 'user', 2_000)], updatedAt: 2_000 }
        : context
    ),
  }

  // 切回系统。
  const backInSystem = selectOrCreateSessionSystemWorkspaceContext(inProjectWithMsg)

  assert.equal(
    backInSystem.workspaceContexts.find((context) => context.id === systemCtxId)?.id,
    systemCtxId,
    '不应新建系统 context'
  )
  assert.deepEqual(
    backInSystem.messages.map((message) => message.id),
    ['sys-1'],
    '切回系统应恢复系统工作区内容'
  )
})

test('真实默认态：无项目新会话(System)→开项目→切回系统不丢内容', () => {
  // 新模型：无 projectRef 的新会话默认 context = space=System。
  const fresh = createSession('session-real', 100)
  const defaultCtxId = fresh.activeWorkspaceContextId
  const sysMessage = createMessage('sys-1', 'user', 1_000)
  const sessionInSystem: ChatSession = {
    ...fresh,
    updatedAt: 1_000,
    messages: [sysMessage],
    workspaceContexts: fresh.workspaceContexts.map((context) =>
      context.id === defaultCtxId
        ? { ...context, messages: [sysMessage], updatedAt: 1_000 }
        : context
    ),
  }

  const inProject = selectOrCreateSessionProjectWorkspaceContext(sessionInSystem, '/repo')
  const projectCtxId = inProject.activeWorkspaceContextId
  const inProjectWithMsg: ChatSession = {
    ...inProject,
    updatedAt: 2_000,
    messages: [createMessage('proj-1', 'user', 2_000)],
    workspaceContexts: inProject.workspaceContexts.map((context) =>
      context.id === projectCtxId
        ? { ...context, messages: [createMessage('proj-1', 'user', 2_000)], updatedAt: 2_000 }
        : context
    ),
  }

  const backInSystem = selectOrCreateSessionSystemWorkspaceContext(inProjectWithMsg)

  assert.deepEqual(
    backInSystem.messages.map((message) => message.id),
    ['sys-1'],
    '切回系统应回到原 rootless 会话内容，而非新建空 System context'
  )
})

test('新会话默认归为 System 工作区且不强制纯聊天', () => {
  const fresh = createFreshSession({ id: 'fresh-default', createdAt: 100 })
  assert.equal(fresh.space, WorkspaceSpaceKind.System)
  assert.equal(fresh.pureChatMode, false)
  assert.equal(fresh.workspaceContexts[0]?.space, WorkspaceSpaceKind.System)
})

test('有 projectRef 的新会话归为 Project 工作区', () => {
  const fresh = createFreshSession({ id: 'fresh-proj', createdAt: 100, projectRef: '/repo' })
  assert.equal(fresh.space, WorkspaceSpaceKind.Project)
  assert.equal(fresh.workspaceContexts[0]?.rootPath, '/repo')
})

test('pureChatMode 与 space 解耦：System 工作区可独立开/关纯聊天', () => {
  const base = createFreshSession({ id: 'decouple-1', createdAt: 100 })
  assert.equal(base.space, WorkspaceSpaceKind.System)
  assert.equal(base.pureChatMode, false)

  const pureOn = updateSessionWorkspaceContext(base, base.activeWorkspaceContextId, (s) => ({
    ...s,
    pureChatMode: true,
    updatedAt: 2_000,
  }))
  // space 不变，仅 pureChatMode 被打开。
  assert.equal(pureOn.space, WorkspaceSpaceKind.System)
  assert.equal(pureOn.pureChatMode, true)

  // 切到项目再切回系统，纯聊天开关随 context round-trip 保留。
  const inProject = selectOrCreateSessionProjectWorkspaceContext(pureOn, '/repo')
  const backInSystem = selectOrCreateSessionSystemWorkspaceContext(inProject)
  assert.equal(backInSystem.space, WorkspaceSpaceKind.System)
  assert.equal(backInSystem.pureChatMode, true)
})

test('迁移：旧的无根 Project context 持久化往返后规整为 System 且内容保留', () => {
  // 历史坏数据：space=Project + rootPath=null（被 UI 当系统、却按 Project 存）。
  const legacy = createFreshSession({
    id: 'mig-1',
    createdAt: 100,
    space: WorkspaceSpaceKind.Project,
    projectRef: null,
  })
  assert.equal(legacy.space, WorkspaceSpaceKind.Project)
  const withMsg = updateSessionWorkspaceContext(legacy, legacy.activeWorkspaceContextId, (s) => ({
    ...s,
    messages: [createMessage('legacy-1', 'user', 1_000)],
    updatedAt: 1_000,
  }))

  const restored = restoreSessionFromDisk(
    JSON.parse(serializeSessionForDisk(withMsg)) as StoredChatSession
  )

  assert.equal(restored.space, WorkspaceSpaceKind.System)
  assert.equal(restored.workspaceContexts[0]?.space, WorkspaceSpaceKind.System)
  assert.deepEqual(
    restored.messages.map((message) => message.id),
    ['legacy-1'],
    '迁移后无根 Project 的对话内容应原样保留在 System 工作区'
  )
})

test('多个视图字段切换 round-trip 全部保留（单字段清单对称性）', () => {
  const session = buildTwoContextSession()
  const activeContext = session.workspaceContexts.find((context) => context.id === 'ctx-beta')!

  const mutated: ChatSession = {
    ...session,
    updatedAt: activeContext.updatedAt + 1,
    selectedModel: 'custom-model-x',
    messageRunMarkers: [
      {
        messageId: 'beta-1',
        status: 'completed',
        detail: null,
        turnCount: 2,
        turnKind: 'turn',
        timestamp: 1_300,
      },
    ],
    messages: [...session.messages, createMessage('beta-2', 'assistant', 1_300)],
  }

  const roundTripped = selectSessionWorkspaceContext(
    selectSessionWorkspaceContext(mutated, 'ctx-alpha'),
    'ctx-beta'
  )

  assert.equal(roundTripped.selectedModel, 'custom-model-x')
  assert.deepEqual(
    roundTripped.messageRunMarkers.map((marker) => marker.messageId),
    ['beta-1']
  )
  assert.deepEqual(
    roundTripped.messages.map((message) => message.id),
    ['beta-1', 'beta-2']
  )
})
