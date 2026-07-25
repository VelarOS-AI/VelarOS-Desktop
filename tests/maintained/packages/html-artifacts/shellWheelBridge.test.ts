import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import vm from 'node:vm'

import {
  buildHtmlArtifactShellDocument,
  HTML_ARTIFACT_WHEEL_MESSAGE_TYPE,
} from '@velaros-ai/html-artifacts/sandbox'

interface FakeWheelEvent {
  cancelable: boolean
  deltaX: number
  deltaY: number
  preventDefault: () => void
}

interface WheelListenerRegistration {
  listener: (event: FakeWheelEvent) => void
  options?: Record<string, unknown>
}

function readBridgeHeadScript(): string {
  const html = buildHtmlArtifactShellDocument()
  const match = html.match(/<script>([\s\S]*?)<\/script><\/head>/u)
  assert.ok(match?.[1], 'expected HTML artifact bridge script in the document head')
  return match[1]
}

function createWheelBridgeHarness({
  embedded,
  rootScrollable = false,
}: {
  embedded: boolean
  rootScrollable?: boolean
}): {
  messages: unknown[]
  registration: WheelListenerRegistration
} {
  const registrations = new Map<string, WheelListenerRegistration>()
  const messages: unknown[] = []
  const parentWindow = {
    postMessage(message: unknown): void {
      messages.push(message)
    },
  }
  const iframeWindow: Record<string, unknown> = {
    addEventListener(
      type: string,
      listener: (event: FakeWheelEvent) => void,
      options?: Record<string, unknown>
    ): void {
      registrations.set(type, { listener, options })
    },
  }
  iframeWindow.parent = embedded ? parentWindow : iframeWindow

  vm.runInNewContext(readBridgeHeadScript(), {
    document: {
      documentElement: {
        clientHeight: 240,
        clientWidth: 320,
        scrollHeight: rootScrollable ? 480 : 240,
        scrollWidth: 320,
      },
    },
    window: iframeWindow,
  })

  const registration = registrations.get('wheel')
  assert.ok(registration, 'expected wheel bridge listener to be installed')
  return { messages, registration }
}

void describe('HTML artifact wheel bridge', () => {
  void test('gives an embedded host exclusive ownership of a forwarded wheel gesture', () => {
    const { messages, registration } = createWheelBridgeHarness({ embedded: true })
    let prevented = false

    registration.listener({
      cancelable: true,
      deltaX: 4,
      deltaY: 36,
      preventDefault: () => {
        prevented = true
      },
    })

    assert.equal(prevented, true)
    assert.equal(registration.options?.capture, true)
    assert.equal(registration.options?.passive, false)
    assert.deepEqual(messages, [
      {
        type: HTML_ARTIFACT_WHEEL_MESSAGE_TYPE,
        deltaX: 4,
        deltaY: 36,
      },
    ])
  })

  void test('does not intercept wheel gestures in a standalone downloaded artifact', () => {
    const { messages, registration } = createWheelBridgeHarness({ embedded: false })
    let prevented = false

    registration.listener({
      cancelable: true,
      deltaX: 0,
      deltaY: 24,
      preventDefault: () => {
        prevented = true
      },
    })

    assert.equal(prevented, false)
    assert.deepEqual(messages, [])
  })

  void test('keeps the iframe in control while its root document is scrollable', () => {
    const { messages, registration } = createWheelBridgeHarness({
      embedded: true,
      rootScrollable: true,
    })
    let prevented = false

    registration.listener({
      cancelable: true,
      deltaX: 0,
      deltaY: 24,
      preventDefault: () => {
        prevented = true
      },
    })

    assert.equal(prevented, false)
    assert.deepEqual(messages, [])
  })
})
