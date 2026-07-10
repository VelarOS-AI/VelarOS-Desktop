import { describe, expect, test } from 'bun:test'

import { BrowserScreenshotEngine } from '../../../packages/browser-runtime/src/BrowserScreenshotEngine'

describe('browser preview capture', () => {
  test('does not wait for a foreground session before the background driver exists', async () => {
    let liveSessionLookupCount = 0
    const engine = new BrowserScreenshotEngine(
      {
        getExternalPageSession: () => null,
        getLivePageDriverSession: async () => {
          liveSessionLookupCount += 1
          throw new Error('preview must not reach the waiting session lookup')
        },
      } as never,
      {} as never,
      {} as never
    )

    await expect(
      engine.capturePreviewFrame('chat-1:workspace-lane:browser-1', {
        url: 'https://example.com/',
        workspaceRoot: '/tmp/browser-workspace',
      })
    ).rejects.toThrow('后台浏览器页面尚未就绪')
    expect(liveSessionLookupCount).toBe(0)
  })
})
