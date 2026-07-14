import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { CdpTraceTransport } from './BrowserPerformanceTracing'
import { CdpScreencastRecorder } from './BrowserScreencastRecorder'

interface TestScreencastFrameEvent {
  data: string
  sessionId: number
  metadata: {
    timestamp: number
    deviceWidth: number
    deviceHeight: number
  }
}

void describe('CdpScreencastRecorder', () => {
  void test('forwards the first CDP frame without retaining UI preview bytes', async () => {
    let frameListener: Nullable<(event: TestScreencastFrameEvent) => void> = null
    const sentMethods: string[] = []
    const received: Array<{ width: number; height: number; text: string }> = []
    const transport: CdpTraceTransport = {
      send: async <T>(method: string): Promise<T> => {
        sentMethods.push(method)
        if (method === 'Page.startScreencast') {
          frameListener?.({
            data: Buffer.from('first-frame').toString('base64'),
            sessionId: 7,
            metadata: { timestamp: 12.5, deviceWidth: 1280, deviceHeight: 720 },
          })
        }
        return undefined as T
      },
      onEvent: <T>(_method: string, listener: (params: T) => void) => {
        frameListener = listener as (event: TestScreencastFrameEvent) => void
        return () => {
          frameListener = null
        }
      },
    }
    const recorder = new CdpScreencastRecorder(transport, {
      retainFrames: false,
      onFrame: (frame) => {
        received.push({
          width: frame.width,
          height: frame.height,
          text: frame.bytes.toString(),
        })
      },
    })

    await recorder.start({ maxWidth: 960, maxHeight: 1_600, everyNthFrame: 1, maxFrames: 20 })
    await new Promise<void>((resolve) => setImmediate(resolve))
    const stopped = await recorder.stop()

    assert.deepEqual(received, [{ width: 1280, height: 720, text: 'first-frame' }])
    assert.equal(stopped.frames.length, 0)
    assert.ok(sentMethods.includes('Page.screencastFrameAck'))
    assert.ok(sentMethods.includes('Page.stopScreencast'))
  })
})
