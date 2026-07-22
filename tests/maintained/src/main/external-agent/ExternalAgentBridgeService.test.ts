import '../../../../../packages/core/src/extensions'

import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { describe, test } from 'node:test'
import WebSocket from 'ws'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import {
  WebConversationProtocolVersion,
  type ExternalAgentBridgeBinding,
  type VelarToolCatalogSnapshot,
} from '@velaros/core/types'

import { ExternalAgentBridgeService } from '../../../../../src/main/external-agent/ExternalAgentBridgeService'
import type {
  ExternalAgentBridgeCredential,
  ExternalAgentBridgeCredentialStoreLike,
} from '../../../../../src/main/storage/external-agent/ExternalAgentBridgeCredentialStore'

const ExtensionOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

class MemoryCredentialStore implements ExternalAgentBridgeCredentialStoreLike {
  credential: ExternalAgentBridgeCredential | null = null

  async load(): Promise<ExternalAgentBridgeCredential | null> {
    return this.credential
  }

  async save(credential: ExternalAgentBridgeCredential): Promise<void> {
    this.credential = structuredClone(credential)
  }

  async clear(): Promise<void> {
    this.credential = null
  }
}

async function openBridgeSocket(endpoint: string): Promise<WebSocket> {
  const socket = new WebSocket(endpoint, { headers: { Origin: ExtensionOrigin } })
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  return socket
}

function waitForSocketMessage<T extends Record<string, unknown>>(
  socket: WebSocket,
  expectedType: string,
  predicate: (message: T) => boolean = () => true
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onMessage = (data: WebSocket.RawData) => {
      try {
        const message = JSON.parse(data.toString()) as T & { type?: unknown }
        if (message.type !== expectedType || !predicate(message)) return
        cleanup()
        resolve(message)
      } catch (error) {
        cleanup()
        reject(error)
      }
    }
    const onClose = () => {
      cleanup()
      reject(new Error(`WebSocket closed before ${expectedType}`))
    }
    const cleanup = () => {
      socket.off('message', onMessage)
      socket.off('close', onClose)
    }
    socket.on('message', onMessage)
    socket.on('close', onClose)
  })
}

async function pairBridge(service: ExternalAgentBridgeService): Promise<{
  socket: WebSocket
  endpoint: string
  token: string
  device: ExternalAgentBridgeBinding
}> {
  const status = await service.startPairing({ scope: 'device' })
  const socket = await openBridgeSocket(status.endpoint!)
  const paired = waitForSocketMessage<{
    type: string
    token: string
    device: ExternalAgentBridgeBinding
  }>(socket, 'paired')
  socket.send(
    JSON.stringify({
      version: 2,
      type: 'pair',
      code: status.pairingCode,
      provider: 'chatgpt',
      tabUrl: 'https://chatgpt.com/',
      modelLabel: 'ChatGPT Web',
      providerSnapshot: {
        provider: 'chatgpt',
        revision: 'snapshot-initial',
        defaultModelId: 'gpt-dynamic',
        fetchedAt: Date.now(),
        models: [
          {
            id: 'gpt-dynamic',
            label: 'GPT Dynamic',
            contextWindow: 196_000,
            available: true,
            capabilities: [],
            reasoning: null,
          },
        ],
      },
    })
  )
  return { socket, endpoint: status.endpoint!, ...(await paired) }
}

type BridgeCommandMessage = {
  type: string
  command: {
    type: string
    payload: Record<string, any>
  }
}

function waitForBridgeCommand(
  socket: WebSocket,
  type: string,
  predicate: (payload: Record<string, any>) => boolean = () => true
): Promise<BridgeCommandMessage> {
  return waitForSocketMessage<BridgeCommandMessage>(
    socket,
    'command',
    (message) => message.command.type === type && predicate(message.command.payload)
  )
}

async function sendSocketEvent(
  socket: WebSocket,
  eventId: string,
  event: Record<string, unknown>
): Promise<void> {
  const acknowledged = waitForSocketMessage<{ type: string; eventId: string }>(
    socket,
    'event_ack',
    (message) => message.eventId === eventId
  )
  socket.send(JSON.stringify({ version: 2, type: 'event', eventId, event }))
  await acknowledged
}

void describe('ExternalAgentBridgeService conversation transport', () => {
  void test('executes provider-owned tools in a headless System Kernel session', async () => {
    const catalog: VelarToolCatalogSnapshot = {
      protocolVersion: WebConversationProtocolVersion,
      revision: 'catalog-system-v1',
      tools: [
        {
          name: 'system_read_status',
          description: 'Read system status.',
          inputSchema: { type: 'object' },
          category: 'system-inspect',
          readOnly: true,
        },
      ],
    }
    const executions: Array<{
      sessionId: string
      workspaceSpace: string
    }> = []
    const boundWorkspaces: Array<{ sessionId: string; key: string }> = []
    const disposed: string[] = []
    const service = new ExternalAgentBridgeService({
      resolveWebConversationToolCatalog: async () => catalog,
      executeWebConversationTool: async ({ sessionId, workspaceSpace, call }) => {
        executions.push({ sessionId, workspaceSpace })
        return {
          protocolVersion: WebConversationProtocolVersion,
          contractId: call.contractId,
          catalogRevision: call.catalogRevision,
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          status: 'success',
          output: { healthy: true },
        }
      },
      disposeWebConversationToolSession: (sessionId) => disposed.push(sessionId),
      resolveProviderWorkspaceTargets: () => [
        {
          key: 'system',
          space: WorkspaceSpaceKind.System,
          label: 'System',
          description: null,
          rootPath: null,
          browserSiteUrl: null,
        },
      ],
      bindProviderWorkspaceTarget: ({ sessionId, target }) => {
        boundWorkspaces.push({ sessionId, key: target.key })
      },
    })
    let socket: WebSocket | null = null
    try {
      socket = (await pairBridge(service)).socket
      const unboundCommand = waitForBridgeCommand(
        socket,
        'provider_surface_contract',
        (payload) => payload.correlationId === 'prepare-unbound'
      )
      await sendSocketEvent(socket, 'provider-prepare-unbound', {
        type: 'provider_surface_prepare',
        correlationId: 'prepare-unbound',
        surfaceId: 'chatgpt:conversation-unbound',
      })
      const unboundPayload = (await unboundCommand).command.payload
      assert.equal(unboundPayload.workspaceRequired, true)
      assert.equal(unboundPayload.binding, null)
      assert.equal(unboundPayload.toolCatalog, null)

      const catalogCommand = waitForBridgeCommand(
        socket,
        'provider_workspace_catalog',
        (payload) => payload.correlationId === 'workspace-catalog-1'
      )
      await sendSocketEvent(socket, 'provider-workspace-catalog-1', {
        type: 'provider_workspace_catalog',
        correlationId: 'workspace-catalog-1',
      })
      const workspaceBindingId = String(
        (await catalogCommand).command.payload.catalog.workspaces[0].id
      )
      assert.equal(workspaceBindingId.length, 32)

      const contractCommand = waitForBridgeCommand(
        socket,
        'provider_surface_contract',
        (payload) => payload.correlationId === 'prepare-1'
      )
      await sendSocketEvent(socket, 'provider-prepare-1', {
        type: 'provider_surface_prepare',
        correlationId: 'prepare-1',
        surfaceId: 'chatgpt:conversation-1',
        workspaceBindingId,
        providerConversationId: 'conversation-1',
        message: {
          id: 'user-1',
          role: 'user',
          text: '请读取系统状态',
          timestamp: 100,
        },
      })
      const contractPayload = (await contractCommand).command.payload
      assert.equal(contractPayload.binding.surfaceOwner, 'provider')
      assert.equal(contractPayload.binding.workspaceSpace, WorkspaceSpaceKind.System)
      assert.equal(contractPayload.workspaceBindingId, workspaceBindingId)
      assert.equal(contractPayload.toolCatalog.revision, catalog.revision)
      assert.equal(boundWorkspaces.length, 1)
      assert.equal(boundWorkspaces[0].key, 'system')
      const contract = contractPayload.binding.toolContract
      assert.ok(contract)
      const runningRemoteSession = (await service.getStatus('remote-observer')).remoteSessions[0]
      assert.equal(runningRemoteSession.phase, 'running')
      assert.equal(runningRemoteSession.title, '请读取系统状态')
      assert.equal(runningRemoteSession.messages[0]?.text, '请读取系统状态')

      await sendSocketEvent(socket, 'provider-state-1', {
        type: 'provider_surface_state',
        correlationId: 'state-1',
        surfaceId: 'chatgpt:conversation-1',
        providerConversationId: 'conversation-1',
        providerParentMessageId: 'assistant-1',
        contractAcknowledged: true,
      })

      const resultCommand = waitForBridgeCommand(
        socket,
        'provider_surface_tool_result',
        (payload) => payload.correlationId === 'tool-request-1'
      )
      await sendSocketEvent(socket, 'provider-tool-call-1', {
        type: 'provider_surface_tool_call',
        correlationId: 'tool-request-1',
        surfaceId: 'chatgpt:conversation-1',
        call: {
          protocolVersion: WebConversationProtocolVersion,
          contractId: contract.id,
          catalogRevision: catalog.revision,
          toolCallId: 'tool-call-1',
          toolName: 'system_read_status',
          input: {},
        },
      })
      const resultPayload = (await resultCommand).command.payload
      assert.equal(resultPayload.result.status, 'success')
      assert.equal(executions.length, 1)
      assert.match(executions[0].sessionId, /^web-kernel:/u)
      assert.equal(executions[0].workspaceSpace, WorkspaceSpaceKind.System)
      assert.equal(
        (await service.getStatus('remote-observer')).remoteSessions[0]?.tools[0]?.status,
        'success'
      )

      await sendSocketEvent(socket, 'provider-transcript-1', {
        type: 'provider_surface_transcript',
        correlationId: 'transcript-1',
        surfaceId: 'chatgpt:conversation-1',
        phase: 'completed',
        message: {
          id: 'assistant-final',
          role: 'assistant',
          text: '系统状态正常。',
          timestamp: 200,
        },
      })
      const completedRemoteSession = (await service.getStatus('remote-observer')).remoteSessions[0]
      assert.equal(completedRemoteSession.phase, 'completed')
      assert.equal(completedRemoteSession.messages[1]?.text, '系统状态正常。')

      await sendSocketEvent(socket, 'provider-release-1', {
        type: 'provider_surface_release',
        correlationId: 'release-1',
        surfaceId: 'chatgpt:conversation-1',
      })
      assert.deepEqual(disposed, [executions[0].sessionId])
      assert.deepEqual((await service.getStatus('remote-observer')).remoteSessions, [])
    } finally {
      socket?.close()
      service.dispose()
    }
  })

  void test('adds a picked project folder to the provider workspace catalog and binds it', async () => {
    const pickedTarget = {
      key: 'project:picked-fixture',
      space: WorkspaceSpaceKind.Project,
      label: 'picked-project',
      description: null,
      rootPath: '/tmp/picked-project',
      browserSiteUrl: null,
    } as const
    const boundWorkspaces: Array<{ sessionId: string; key: string }> = []
    const service = new ExternalAgentBridgeService({
      resolveWebConversationToolCatalog: async () => ({
        protocolVersion: WebConversationProtocolVersion,
        revision: 'catalog-project-v1',
        tools: [],
      }),
      resolveProviderWorkspaceTargets: () => [
        {
          key: 'system',
          space: WorkspaceSpaceKind.System,
          label: 'System',
          description: null,
          rootPath: null,
          browserSiteUrl: null,
        },
      ],
      pickProviderProjectWorkspace: async () => pickedTarget,
      bindProviderWorkspaceTarget: ({ sessionId, target }) => {
        boundWorkspaces.push({ sessionId, key: target.key })
      },
    })
    let socket: WebSocket | null = null
    try {
      socket = (await pairBridge(service)).socket
      const pickedCommand = waitForBridgeCommand(
        socket,
        'provider_workspace_catalog',
        (payload) => payload.correlationId === 'workspace-pick-1'
      )
      await sendSocketEvent(socket, 'provider-workspace-pick-1', {
        type: 'provider_project_workspace_pick',
        correlationId: 'workspace-pick-1',
      })
      const pickedPayload = (await pickedCommand).command.payload
      const selectedWorkspaceBindingId = String(pickedPayload.selectedWorkspaceBindingId)
      assert.equal(selectedWorkspaceBindingId.length, 32)
      assert.deepEqual(
        pickedPayload.catalog.workspaces.map((workspace: { label: string }) => workspace.label),
        ['System', 'picked-project']
      )

      const contractCommand = waitForBridgeCommand(
        socket,
        'provider_surface_contract',
        (payload) => payload.correlationId === 'prepare-project-1'
      )
      await sendSocketEvent(socket, 'provider-prepare-project-1', {
        type: 'provider_surface_prepare',
        correlationId: 'prepare-project-1',
        surfaceId: 'chatgpt:project-conversation-1',
        workspaceBindingId: selectedWorkspaceBindingId,
      })
      const contractPayload = (await contractCommand).command.payload
      assert.equal(contractPayload.binding.workspaceSpace, WorkspaceSpaceKind.Project)
      assert.deepEqual(
        boundWorkspaces.map(({ key }) => key),
        [pickedTarget.key]
      )
    } finally {
      socket?.close()
      service.dispose()
    }
  })

  void test('persists the account-specific provider model snapshot', async () => {
    const credentialStore = new MemoryCredentialStore()
    const service = new ExternalAgentBridgeService({ credentialStore })
    let socket: WebSocket | null = null
    try {
      const paired = await pairBridge(service)
      socket = paired.socket
      assert.equal((await service.getProviderSnapshot())?.models[0]?.contextWindow, 196_000)
      await sendSocketEvent(socket, 'snapshot-update', {
        type: 'provider_snapshot',
        snapshot: {
          provider: 'chatgpt',
          revision: 'snapshot-next',
          defaultModelId: 'gpt-next',
          fetchedAt: Date.now(),
          models: [
            {
              id: 'gpt-next',
              label: 'GPT Next',
              contextWindow: 400_000,
              available: true,
              capabilities: [],
              reasoning: null,
            },
          ],
        },
      })
      assert.equal(credentialStore.credential?.binding.providerSnapshot?.models[0]?.id, 'gpt-next')
    } finally {
      socket?.close()
      service.dispose()
    }
  })

  void test('restores the device token after a Desktop restart without a new pairing code', async () => {
    const credentialStore = new MemoryCredentialStore()
    const firstService = new ExternalAgentBridgeService({
      credentialStore,
      appVersion: '0.1.22',
      appEdition: 'preview',
    })
    const paired = await pairBridge(firstService)
    paired.socket.close()
    firstService.dispose()

    const secondService = new ExternalAgentBridgeService({
      credentialStore,
      appVersion: '0.1.23',
      appEdition: 'development',
    })
    let socket: WebSocket | null = null
    try {
      const status = await secondService.getStatus('new-session')
      assert.equal(status.binding?.id, paired.device.id)
      assert.equal(status.binding?.appVersion, '0.1.23')
      assert.equal(status.binding?.appEdition, 'development')
      socket = await openBridgeSocket(status.endpoint!)
      const resumed = waitForSocketMessage<{
        type: string
        device: ExternalAgentBridgeBinding
        after: number
      }>(socket, 'resumed')
      socket.send(
        JSON.stringify({
          version: 2,
          type: 'resume',
          token: paired.token,
          deviceId: paired.device.id,
          after: 7,
        })
      )
      const resumedMessage = await resumed
      assert.equal(resumedMessage.device.appEdition, 'development')
      assert.equal(resumedMessage.after, 0)
    } finally {
      socket?.close()
      secondService.dispose()
    }
  })

  void test('rejects non-extension WebSocket origins', async () => {
    const service = new ExternalAgentBridgeService()
    try {
      const status = await service.startPairing({ scope: 'device' })
      const rejected = new WebSocket(status.endpoint!, {
        headers: { Origin: 'https://example.com' },
      })
      rejected.on('error', () => undefined)
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('origin rejection timed out')), 1_000)
        rejected.once('error', () => {
          clearTimeout(timeout)
          resolve()
        })
        rejected.once('open', () => {
          clearTimeout(timeout)
          reject(new Error('cross-site WebSocket unexpectedly opened'))
        })
      })
    } finally {
      service.dispose()
    }
  })

  void test('contains TCP resets during the WebSocket upgrade handshake', async () => {
    const service = new ExternalAgentBridgeService()
    try {
      const status = await service.startPairing({ scope: 'device' })
      const endpoint = new URL(status.endpoint!)
      const socket = connect(Number(endpoint.port), endpoint.hostname)
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve)
        socket.once('error', reject)
      })
      socket.write(
        [
          `GET ${endpoint.pathname} HTTP/1.1`,
          `Host: ${endpoint.host}`,
          `Origin: ${ExtensionOrigin}`,
          'Connection: Upgrade',
          'Upgrade: websocket',
          'Sec-WebSocket-Version: 13',
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
          '',
          '',
        ].join('\r\n')
      )
      socket.destroy()
      await new Promise((resolve) => setTimeout(resolve, 50))

      assert.equal((await service.getStatus('after-reset')).endpoint, status.endpoint)
    } finally {
      service.dispose()
    }
  })
})
