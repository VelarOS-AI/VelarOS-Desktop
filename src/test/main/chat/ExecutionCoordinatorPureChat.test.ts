/**
 * @test-meta
 * title: ExecutionCoordinator system space branch
 * summary: system space 时走 PureChatExecutionService，默认仍走 Solo
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import type { BrowserWindow } from 'electron'

import { ChatMessageHelper } from '@velaros/agent-runtime'
import { DefaultSystemConfig } from '@velaros/core/constants/config'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { ChatSendRequest, SerializedMessage } from '@velaros/core/types'

import { ChatExecutionCoordinator } from '../../../main/chat/ExecutionCoordinator'
import type { PureChatExecutionService } from '../../../main/chat/PureChatExecutionService'
import type { SoloExecutionService } from '../../../main/execution/Solo'
import { embeddingChatProviderContext } from '../../../main/memory/EmbeddingChatProviderContext'

function createUserMessage(text: string): SerializedMessage {
  return {
    role: 'user',
    textBlocks: [text],
    toolCalls: [],
  }
}

function createCoordinator(input: {
  soloRun?: SoloExecutionService['run']
  pureChatRun?: PureChatExecutionService['run']
}): ChatExecutionCoordinator {
  return new ChatExecutionCoordinator(
    {
      run: input.soloRun ?? (async () => ({}) as any),
    } as any,
    {
      run: input.pureChatRun ?? (async () => ({}) as any),
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return {
          ...DefaultSystemConfig,
        }
      },
    } as any
  )
}

function createWindow(): BrowserWindow {
  return {
    id: 1,
    isDestroyed: () => false,
    webContents: {
      send: () => undefined,
    },
  } as unknown as BrowserWindow
}

function createSendRequest(overrides: Partial<ChatSendRequest> = {}): ChatSendRequest {
  return {
    sessionId: 'session-1',
    locale: 'en-US',
    messages: [createUserMessage('hello')],
    ...overrides,
  }
}

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

test('pureChatMode routes to PureChatExecutionService', async () => {
  let soloCalls = 0
  let pureCalls = 0
  let capturedWorkspaceContextId: unknown = undefined
  const coordinator = createCoordinator({
    soloRun: async () => {
      soloCalls += 1
      return {} as any
    },
    pureChatRun: async (params) => {
      pureCalls += 1
      capturedWorkspaceContextId = params.sourceWorkspaceContextId
      return {} as any
    },
  })

  await embeddingChatProviderContext.runWithAnswerProvider('openrouter', async () => {
    await coordinator.run(
      createWindow(),
      // 解耦：纯聊天由显式 pureChatMode 决定，与 space 无关。
      createSendRequest({
        space: WorkspaceSpaceKind.System,
        pureChatMode: true,
        agentSurfaceId: 'chat',
        workspaceContextId: 'ctx-system',
      })
    )
  })

  assert.equal(soloCalls, 0)
  assert.equal(pureCalls, 1)
  assert.equal(capturedWorkspaceContextId, 'ctx-system')
})

test('system space without pureChatMode stays on SoloExecutionService', async () => {
  let soloCalls = 0
  let pureCalls = 0
  const coordinator = createCoordinator({
    soloRun: async () => {
      soloCalls += 1
      return {} as any
    },
    pureChatRun: async () => {
      pureCalls += 1
      return {} as any
    },
  })

  await embeddingChatProviderContext.runWithAnswerProvider('openrouter', async () => {
    await coordinator.run(
      createWindow(),
      createSendRequest({
        space: WorkspaceSpaceKind.System,
        agentSurfaceId: 'chat',
        workspaceContextId: 'ctx-system',
      })
    )
  })

  assert.equal(soloCalls, 1)
  assert.equal(pureCalls, 0)
})

test('default send still routes to SoloExecutionService', async () => {
  let soloCalls = 0
  let pureCalls = 0
  const coordinator = createCoordinator({
    soloRun: async () => {
      soloCalls += 1
      return {} as any
    },
    pureChatRun: async () => {
      pureCalls += 1
      return {} as any
    },
  })

  await embeddingChatProviderContext.runWithAnswerProvider('openrouter', async () => {
    await coordinator.run(createWindow(), createSendRequest())
  })

  assert.equal(soloCalls, 1)
  assert.equal(pureCalls, 0)
})

test('system space on non-chat surface falls back to SoloExecutionService', async () => {
  let soloCalls = 0
  let pureCalls = 0
  const coordinator = createCoordinator({
    soloRun: async () => {
      soloCalls += 1
      return {} as any
    },
    pureChatRun: async () => {
      pureCalls += 1
      return {} as any
    },
  })

  await embeddingChatProviderContext.runWithAnswerProvider('openrouter', async () => {
    await coordinator.run(
      createWindow(),
      createSendRequest({
        space: WorkspaceSpaceKind.System,
        pureChatMode: true,
        agentSurfaceId: 'memory-manager',
      })
    )
  })

  assert.equal(soloCalls, 1)
  assert.equal(pureCalls, 0)
})
