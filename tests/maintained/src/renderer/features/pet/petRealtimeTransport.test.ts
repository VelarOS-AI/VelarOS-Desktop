import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'

import type { RealtimeAudioClientSecret } from '@velaros-ai/core/types'

import {
  connectOpenAIRealtime,
  type PetRealtimeTransportCallbacks,
} from '../../../../../../apps/desktop/src/renderer/src/features/pet/petRealtimeTransport'

class FakeMediaStreamTrack {
  public stopped = false

  public stop(): void {
    this.stopped = true
  }
}

class FakeDataChannel extends EventTarget {
  public readyState: RTCDataChannelState = 'connecting'
  public readonly sent: string[] = []

  public close(): void {
    if (this.readyState === 'closed') return
    this.readyState = 'closed'
    this.dispatchEvent(new Event('close'))
  }

  public open(): void {
    this.readyState = 'open'
    this.dispatchEvent(new Event('open'))
  }

  public receive(value: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) }))
  }

  public send(value: string): void {
    if (this.readyState !== 'open') throw new Error('channel is not open')
    this.sent.push(value)
  }
}

class FakePeerConnection extends EventTarget {
  public static latest: FakePeerConnection | undefined

  public readonly channel = new FakeDataChannel()
  public connectionState: RTCPeerConnectionState = 'new'
  public closed = false
  public remoteSdp = ''

  constructor() {
    super()
    FakePeerConnection.latest = this
  }

  public addTrack(): void {}

  public close(): void {
    this.closed = true
    this.connectionState = 'closed'
  }

  public createDataChannel(): RTCDataChannel {
    return this.channel as unknown as RTCDataChannel
  }

  public async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: 'v=0\r\no=test-offer\r\n' }
  }

  public async setLocalDescription(): Promise<void> {}

  public async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.remoteSdp = description.sdp ?? ''
  }
}

class FakeAudio {
  public autoplay = false
  public srcObject: MediaProvider | null = null

  public pause(): void {}

  public play(): Promise<void> {
    return Promise.resolve()
  }
}

const secret: RealtimeAudioClientSecret = {
  provider: 'openai',
  transport: 'openai-webrtc',
  value: 'ek_test',
  expiresAt: 123,
  realtimeEndpoint: 'https://api.openai.com/v1/realtime/calls',
  model: 'gpt-realtime-2.1',
  voice: 'marin',
  reasoningEffort: 'low',
}

const callbacks: PetRealtimeTransportCallbacks = {
  onListening: () => undefined,
  onSpeechStarted: () => undefined,
  onSpeaking: () => undefined,
  onTranscriptDelta: () => undefined,
  onTranscriptDone: () => undefined,
  onFunctionCalls: () => undefined,
  onUsage: () => undefined,
  onError: () => undefined,
}

const originalPeerConnection = globalThis.RTCPeerConnection
const originalAudio = globalThis.Audio
const originalFetch = globalThis.fetch

function createMicrophone(): {
  readonly stream: MediaStream
  readonly track: FakeMediaStreamTrack
} {
  const track = new FakeMediaStreamTrack()
  return {
    stream: {
      getAudioTracks: () => [track],
      getTracks: () => [track],
    } as unknown as MediaStream,
    track,
  }
}

function installBrowserFakes(): void {
  Object.defineProperty(globalThis, 'RTCPeerConnection', {
    configurable: true,
    value: FakePeerConnection,
  })
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio })
  globalThis.fetch = (async () => new Response('v=0\r\no=test-answer\r\n')) as typeof fetch
}

afterEach(() => {
  Object.defineProperty(globalThis, 'RTCPeerConnection', {
    configurable: true,
    value: originalPeerConnection,
  })
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: originalAudio })
  globalThis.fetch = originalFetch
  FakePeerConnection.latest = undefined
})

void describe('pet realtime WebRTC transport', () => {
  void test('does not report a connected session until the event data channel is open', async () => {
    installBrowserFakes()
    const { stream } = createMicrophone()
    let listeningCount = 0
    let settled = false

    const pending = connectOpenAIRealtime(secret, stream, 'hello', {
      ...callbacks,
      onListening: () => {
        listeningCount += 1
      },
    }).finally(() => {
      settled = true
    })

    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(settled, false)
    assert.equal(listeningCount, 0)

    const peer = FakePeerConnection.latest
    assert.ok(peer)
    peer.channel.open()
    const session = await pending

    assert.equal(listeningCount, 1)
    assert.equal(peer.channel.sent.length, 3)
    const sessionUpdate = JSON.parse(peer.channel.sent[0]!) as {
      session: { tools: Array<{ name: string }>; audio: { output: { voice: string } } }
    }
    assert.equal(sessionUpdate.session.audio.output.voice, 'marin')
    assert.deepEqual(
      sessionUpdate.session.tools.map(({ name }) => name),
      [
        'open_velaros_onboarding',
        'close_velaros_onboarding',
        'inspect_velaros_tour',
        'control_velaros_tour',
        'show_velaros_feature',
        'open_velaros_page',
        'start_velaros_task',
        'create_velaros_scheduled_task',
      ]
    )
    assert.equal(peer.remoteSdp, 'v=0\r\no=test-answer\r\n')
    session.dispose()
  })

  void test('connects without asking the model to generate an opening greeting', async () => {
    installBrowserFakes()
    const { stream } = createMicrophone()

    const pending = connectOpenAIRealtime(secret, stream, '   ', callbacks)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const peer = FakePeerConnection.latest
    assert.ok(peer)
    peer.channel.open()
    const session = await pending

    assert.equal(peer.channel.sent.length, 1)
    assert.equal(JSON.parse(peer.channel.sent[0]!).type, 'session.update')
    session.dispose()
  })

  void test('injects a hook-driven text turn only after the realtime channel is ready', async () => {
    installBrowserFakes()
    const { stream } = createMicrophone()

    const pending = connectOpenAIRealtime(secret, stream, '', callbacks)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const peer = FakePeerConnection.latest
    assert.ok(peer)
    peer.channel.open()
    const session = await pending

    assert.equal(session.sendUserText('  请打开新手引导  '), true)
    assert.deepEqual(JSON.parse(peer.channel.sent[1]!), {
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: '请打开新手引导' }],
      },
    })
    assert.deepEqual(JSON.parse(peer.channel.sent[2]!), { type: 'response.create' })

    session.dispose()
    assert.equal(session.sendUserText('已经关闭'), false)
  })

  void test('waits for the completed response to settle before continuing after a tool call', async () => {
    installBrowserFakes()
    const { stream } = createMicrophone()

    const pending = connectOpenAIRealtime(secret, stream, '', callbacks)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const peer = FakePeerConnection.latest
    assert.ok(peer)
    peer.channel.open()
    const session = await pending

    session.sendFunctionOutputs([
      {
        name: 'inspect_velaros_tour',
        callId: 'call-1',
        output: { ok: true, result: { tourVisible: true } },
      },
    ])
    assert.equal(JSON.parse(peer.channel.sent[1]!).type, 'conversation.item.create')
    assert.equal(peer.channel.sent.length, 2)

    await new Promise((resolve) => setTimeout(resolve, 350))
    assert.deepEqual(JSON.parse(peer.channel.sent[2]!), { type: 'response.create' })
    session.dispose()
  })

  void test('serializes a hook turn behind the active realtime response', async () => {
    installBrowserFakes()
    const { stream } = createMicrophone()

    const pending = connectOpenAIRealtime(secret, stream, '', callbacks)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const peer = FakePeerConnection.latest
    assert.ok(peer)
    peer.channel.open()
    const session = await pending

    assert.equal(session.sendUserText('第一句'), true)
    assert.equal(session.sendUserText('第二句'), true)
    assert.equal(
      peer.channel.sent.filter((event) => JSON.parse(event).type === 'response.create').length,
      1
    )

    peer.channel.receive({ type: 'response.done', response: { output: [] } })
    await new Promise((resolve) => setTimeout(resolve, 350))
    assert.equal(
      peer.channel.sent.filter((event) => JSON.parse(event).type === 'response.create').length,
      2
    )
    session.dispose()
  })

  void test('recovers from an upstream active-response race without closing the session', async () => {
    installBrowserFakes()
    const { stream } = createMicrophone()
    const errors: string[] = []

    const pending = connectOpenAIRealtime(secret, stream, '', {
      ...callbacks,
      onError: (message) => errors.push(message),
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const peer = FakePeerConnection.latest
    assert.ok(peer)
    peer.channel.open()
    const session = await pending

    assert.equal(session.sendUserText('继续'), true)
    peer.channel.receive({
      type: 'error',
      error: {
        code: 'conversation_already_has_active_response',
        message: 'Conversation already has an active response in progress',
      },
    })
    await new Promise((resolve) => setTimeout(resolve, 550))

    assert.deepEqual(errors, [])
    assert.equal(
      peer.channel.sent.filter((event) => JSON.parse(event).type === 'response.create').length,
      2
    )
    assert.equal(session.sendUserText('仍然可用'), true)
    session.dispose()
  })

  void test('reports response token usage for the local usage ledger', async () => {
    installBrowserFakes()
    const { stream } = createMicrophone()
    const usages: Array<{
      responseId?: string
      inputTokens: number
      outputTokens: number
      totalTokens: number
      cachedInputTokens: number
    }> = []

    const pending = connectOpenAIRealtime(secret, stream, '', {
      ...callbacks,
      onUsage: (usage) => usages.push(usage),
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const peer = FakePeerConnection.latest
    assert.ok(peer)
    peer.channel.open()
    const session = await pending
    peer.channel.receive({
      type: 'response.done',
      response: {
        id: 'resp_1',
        usage: {
          input_tokens: 120,
          output_tokens: 30,
          total_tokens: 150,
          input_token_details: { cached_tokens: 20 },
        },
      },
    })

    assert.deepEqual(usages, [
      {
        responseId: 'resp_1',
        inputTokens: 120,
        outputTokens: 30,
        totalTokens: 150,
        cachedInputTokens: 20,
      },
    ])
    session.dispose()
  })

  void test('aborts and cleans up a half-open WebRTC session', async () => {
    installBrowserFakes()
    const { stream, track } = createMicrophone()
    const controller = new AbortController()
    const pending = connectOpenAIRealtime(secret, stream, 'hello', callbacks, controller.signal)

    await new Promise((resolve) => setTimeout(resolve, 0))
    controller.abort(new DOMException('voice startup timed out', 'TimeoutError'))

    await assert.rejects(pending, /voice startup timed out/u)
    assert.equal(track.stopped, true)
    assert.equal(FakePeerConnection.latest?.closed, true)
  })

  void test('uses Velar-owned signaling without contacting the upstream from renderer', async () => {
    installBrowserFakes()
    const { stream } = createMicrophone()
    let upstreamFetchCount = 0
    let relayedOffer = ''
    globalThis.fetch = (async () => {
      upstreamFetchCount += 1
      return new Response('unexpected')
    }) as typeof fetch

    const pending = connectOpenAIRealtime(
      { ...secret, provider: 'velar', transport: 'velar-openai-webrtc' },
      stream,
      'hello',
      callbacks,
      undefined,
      async (offerSdp) => {
        relayedOffer = offerSdp
        return 'v=0\r\no=velar-answer\r\n'
      }
    )

    await new Promise((resolve) => setTimeout(resolve, 0))
    FakePeerConnection.latest?.channel.open()
    const session = await pending

    assert.equal(relayedOffer, 'v=0\r\no=test-offer\r\n')
    assert.equal(FakePeerConnection.latest?.remoteSdp, 'v=0\r\no=velar-answer\r\n')
    assert.equal(upstreamFetchCount, 0)
    session.dispose()
  })
})
