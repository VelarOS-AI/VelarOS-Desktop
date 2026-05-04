import assert from 'node:assert/strict'
import test from 'node:test'
import type { BrowserWindow } from 'electron'
import { IpcChannel } from '../../../../shared/constants/ipc'
import type { ChatSendRequest, SerializedMessage, ToolPermission } from '../../../../shared/types'
import { ChatMessageHelper } from '../../../../main/services/chat/utils/ChatMessageHelper'
import { ChatExecutionCoordinator } from '../../../../main/services/chat/utils/ChatExecutionCoordinator'
import type { ExecutionService } from '../../../../main/domain/execution'
import type { TeamExecutionService } from '../../../../main/services/team/TeamExecutionService'

type DirectRunParams = Parameters<ExecutionService['runChatExecution']>[0]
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

function createSystemConfig(agentExperienceMode: 'direct-model' | 'team-agent' = 'direct-model') {
  return {
    maxSteps: 8,
    agentExperienceMode,
    teamStrategy: 'balanced' as const,
  }
}

test('ChatExecutionCoordinator routes direct model requests into ExecutionService', async () => {
  setTestLogger()
  const captured: { directParams?: DirectRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      runChatExecution: async (params: DirectRunParams) => {
        captured.directParams = params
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
      getChatConfig: () => ({
        provider: 'openrouter',
        model: 'deepseek/deepseek-v3.2',
        apiKey: 'chat-key',
        baseURL: 'https://example.test/v1',
        systemPromptAppend: '',
      }),
      getSystemConfig: () => createSystemConfig('direct-model'),
    } as never
  )

  await coordinator.run(createWindow(42), {
    sessionId: 'session-1',
    locale: 'en-US',
    model: 'override-model',
    messages: [createUserMessage('hello')],
  } satisfies ChatSendRequest)

  const directParams = captured.directParams
  assert.ok(directParams)
  assert.equal(directParams.sourceSessionId, 'session-1')
  assert.equal(directParams.messages[0]?.role, 'user')
  assert.equal(directParams.messages[0]?.content, 'hello')
  assert.equal(directParams.config.model, 'override-model')
  assert.equal(directParams.config.sessionId, 'session-1')
  assert.equal(directParams.config.windowId, 42)
  assert.equal(directParams.config.locale, 'en-US')
  assert.deepEqual(directParams.config.grantedPermissions, ['fs:read'])
})

test('ChatExecutionCoordinator routes team mode requests with validated team strategy', async () => {
  setTestLogger()
  let teamStrategy = ''
  let directCalled = false
  const coordinator = new ChatExecutionCoordinator(
    {
      runChatExecution: async () => {
        directCalled = true
        return {} as never
      },
    } as never,
    {
      run: async (params: TeamRunParams) => {
        teamStrategy = params.teamStrategy ?? ''
        return {} as never
      },
    } as never,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as never,
    {
      getChatConfig: () => ({
        provider: 'openrouter',
        model: 'deepseek/deepseek-v3.2',
        apiKey: '',
        baseURL: '',
        systemPromptAppend: '',
      }),
      getSystemConfig: () => ({
        ...createSystemConfig('team-agent'),
        teamStrategy: 'deep' as const,
      }),
    } as never
  )

  await coordinator.run(createWindow(7), {
    sessionId: 'session-team',
    messages: [createUserMessage('build a plan')],
    teamStrategy: 'not-a-strategy' as ChatSendRequest['teamStrategy'],
  })

  assert.equal(directCalled, false)
  assert.equal(teamStrategy, 'deep')
})

test('ChatExecutionCoordinator emits unknown execution errors into the stream', async () => {
  setTestLogger()
  const sent: Array<{ channel: string; payload: unknown }> = []
  const coordinator = new ChatExecutionCoordinator(
    {
      runChatExecution: async () => {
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
      getChatConfig: () => ({
        provider: 'openrouter',
        model: 'deepseek/deepseek-v3.2',
        apiKey: '',
        baseURL: '',
        systemPromptAppend: '',
      }),
      getSystemConfig: () => createSystemConfig('direct-model'),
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

  assert.ok(
    streamEvents.some(
      (event) =>
        event.type === 'state' &&
        event.payload?.kind === 'error' &&
        event.payload.message === 'unexpected model runtime failure'
    )
  )
  assert.ok(
    streamEvents.some(
      (event) =>
        event.type === 'error' && event.payload?.message === 'unexpected model runtime failure'
    )
  )
  assert.ok(streamEvents.some((event) => event.type === 'end'))
})
