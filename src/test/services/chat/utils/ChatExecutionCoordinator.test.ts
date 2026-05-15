import assert from 'node:assert/strict'

import { test } from 'bun:test'
import type { BrowserWindow } from 'electron'

import { ChatMessageHelper } from '@velaros/agent-runtime'

import { ChatExecutionCoordinator } from '../../../../main/chat/ExecutionCoordinator'
import type { SoloExecutionService } from '../../../../main/execution/Solo'
import type { TeamExecutionService } from '../../../../main/execution/team/Service'
import { IpcChannel } from '../../../../shared/constants/ipc'
import type { ChatSendRequest, SerializedMessage, ToolPermission } from '../../../../shared/types'

type SoloRunParams = Parameters<SoloExecutionService['run']>[0]
type TeamRunParams = Parameters<TeamExecutionService['run']>[0]

function setTestLogger(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })
}

function createWindow(
  id: number,
  sent: Array<{ channel: string; payload: unknown }> = []
): BrowserWindow {
  return {
    id,
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload })
      },
    },
  } as unknown as BrowserWindow
}

function createUserMessage(text: string): SerializedMessage {
  return {
    role: 'user',
    textBlocks: [text],
    toolCalls: [],
  }
}

function createSystemConfig(agentExperienceMode: 'solo' | 'team' = 'solo') {
  return {
    maxSteps: 8,
    agentExperienceMode,
    teamStrategy: 'balanced' as const,
  }
}

test('ChatExecutionCoordinator routes solo mode requests into SoloExecutionService', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async (params: SoloRunParams) => {
        captured.soloParams = params
        return {} as never
      },
    } as never,
    {
      run: async () => {
        throw new Error('team execution should not run')
      },
    } as never,
    new ChatMessageHelper(),
    {
      resolveGrantedPermissions: () => ['fs:read' as ToolPermission],
    } as never,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: 'chat-key',
          baseURL: 'https://example.test/v1',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig('solo')
      },
    } as never
  )

  await coordinator.run(createWindow(42), {
    sessionId: 'session-1',
    locale: 'en-US',
    model: 'override-model',
    orchestratorMode: 'off',
    developerContext: 'self-iteration-workbench',
    messages: [createUserMessage('hello')],
  } satisfies ChatSendRequest)

  const soloParams = captured.soloParams
  assert.ok(soloParams)
  assert.equal(soloParams.sourceSessionId, 'session-1')
  assert.equal(soloParams.messages[0]?.role, 'user')
  assert.equal(soloParams.messages[0]?.content, 'hello')
  assert.equal(soloParams.config.model, 'override-model')
  assert.equal(soloParams.config.sessionId, 'session-1')
  assert.equal(soloParams.config.windowId, 42)
  assert.equal(soloParams.config.locale, 'en-US')
  assert.equal(soloParams.config.orchestratorMode, 'off')
  assert.equal(soloParams.config.developerContext, 'self-iteration-workbench')
  assert.deepEqual(soloParams.config.grantedPermissions, ['fs:read'])
})

test('ChatExecutionCoordinator routes Solo orchestrator requests into TeamExecutionService', async () => {
  setTestLogger()
  let soloCalled = false
  const captured: { teamParams?: TeamRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => {
        soloCalled = true
        return {} as never
      },
    } as never,
    {
      run: async (params: TeamRunParams) => {
        captured.teamParams = params
        return {} as never
      },
    } as never,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as never,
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
        return createSystemConfig('solo')
      },
    } as never
  )

  await coordinator.run(createWindow(43), {
    sessionId: 'session-solo-coordinator',
    messages: [createUserMessage('touch two projects')],
    orchestratorMode: 'on',
    teamStrategy: 'fast',
  })

  assert.equal(soloCalled, false)
  assert.equal(captured.teamParams?.sourceSessionId, 'session-solo-coordinator')
  assert.equal(captured.teamParams?.teamStrategy, 'fast')
  assert.equal(captured.teamParams?.config.orchestratorMode, 'on')
})

test('ChatExecutionCoordinator routes team mode requests with validated team strategy', async () => {
  setTestLogger()
  let teamStrategy = ''
  let soloCalled = false
  const captured: { teamParams?: TeamRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => {
        soloCalled = true
        return {} as never
      },
    } as never,
    {
      run: async (params: TeamRunParams) => {
        captured.teamParams = params
        teamStrategy = params.teamStrategy ?? ''
        return {} as never
      },
    } as never,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as never,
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
          ...createSystemConfig('team'),
          teamStrategy: 'deep' as const,
        }
      },
    } as never
  )

  await coordinator.run(createWindow(7), {
    sessionId: 'session-team',
    messages: [createUserMessage('build a plan')],
    orchestratorMode: 'on',
    teamStrategy: 'not-a-strategy' as ChatSendRequest['teamStrategy'],
  })

  assert.equal(soloCalled, false)
  assert.equal(teamStrategy, 'deep')
  assert.equal(captured.teamParams?.config.orchestratorMode, 'off')
})

test('ChatExecutionCoordinator emits unknown execution errors into the stream', async () => {
  setTestLogger()
  const sent: Array<{ channel: string; payload: unknown }> = []
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => {
        throw new Error('unexpected model runtime failure')
      },
    } as never,
    {
      run: async () => {
        throw new Error('team execution should not run')
      },
    } as never,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as never,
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
        return createSystemConfig('solo')
      },
    } as never
  )

  await coordinator.run(createWindow(8, sent), {
    sessionId: 'session-error',
    messages: [createUserMessage('trigger an error')],
  })

  const streamEvents = sent
    .filter((entry) => entry.channel === IpcChannel.Chat_StreamEvent)
    .map(
      (entry) =>
        (
          entry.payload as {
            event: { type: string; payload?: { kind?: string; message?: string } }
          }
        ).event
    )

  assert.equal(
    streamEvents.some((event) => event.type === 'state' && event.payload?.kind === 'error'),
    false
  )
  assert.ok(
    streamEvents.some(
      (event) =>
        event.type === 'error' && event.payload?.message === 'unexpected model runtime failure'
    )
  )
  assert.ok(streamEvents.some((event) => event.type === 'end'))
})
