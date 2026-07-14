import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  CdpBrowserPageDriver,
  type CdpBrowserPageDriverTransport,
} from './CdpBrowserPageDriver'
import type { BrowserPageDriverPointerEvent } from './BrowserPageDriver'

void describe('CdpBrowserPageDriver pointer events', () => {
  void test('forwards move, click, and every drag step in dispatch order', async () => {
    const methods: string[] = []
    const pointerEvents: BrowserPageDriverPointerEvent[] = []
    const transport: CdpBrowserPageDriverTransport = {
      send: async <T>(method: string): Promise<T> => {
        methods.push(method)
        return undefined as T
      },
    }
    const driver = new CdpBrowserPageDriver({ transport })
    const onPointerEvent = (event: BrowserPageDriverPointerEvent): void => {
      pointerEvents.push(event)
    }

    await driver.moveMouse({ x: 10, y: 20, onPointerEvent })
    await driver.clickCoordinates({ x: 30, y: 40, onPointerEvent })
    await driver.dragCoordinates({
      startX: 0,
      startY: 0,
      endX: 20,
      endY: 10,
      steps: 2,
      onPointerEvent,
    })

    assert.deepEqual(pointerEvents, [
      { x: 10, y: 20, phase: 'move' },
      { x: 30, y: 40, phase: 'down', button: 'left' },
      { x: 30, y: 40, phase: 'up', button: 'left' },
      { x: 0, y: 0, phase: 'move' },
      { x: 0, y: 0, phase: 'down', button: 'left' },
      { x: 10, y: 5, phase: 'move', button: 'left' },
      { x: 20, y: 10, phase: 'move', button: 'left' },
      { x: 20, y: 10, phase: 'up', button: 'left' },
    ])
    assert.equal(methods.filter((method) => method === 'Input.dispatchMouseEvent').length, 8)
  })
})
