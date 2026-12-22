// 从真实会话入口验证窗口观察到绘制的动作语义，驱动只记录投递。
import { expect, test } from 'bun:test'

import { CuaSession } from '@main/application/runtime/CuaSession'
import type { PointerFeedback } from '@main/domain/types/CuaTypes'

const target = { kind: 'window', pid: 18, window_id: 12 }
const bounds = { x: -400, y: 20, width: 400, height: 300 }
const window = { ...target, app_name: 'Notes', bounds, z_index: 1 }
const at = { target, x: 80, y: 120 }

function setup() {
  const frames: PointerFeedback[] = []
  const sent: Record<string, unknown>[] = []
  const windows = [window]
  const session = new CuaSession({
    async close() {},
    async call(name, input) {
      if (name === 'list_windows') return { data: { windows }, images: [] }
      if (name === 'get_window_state')
        return {
          data: {
            ...target,
            screenshot_width: 800,
            screenshot_height: 600,
            elements: [{ element_token: 'field', frame: { x: -370, y: 75, w: 20, h: 10 } }],
          },
          images: [{ mediaType: 'image/png', data: 'AA==' }],
        }
      sent.push(input)
      return { data: {}, images: [] }
    },
  })
  const signal = new AbortController().signal
  const act = async (
    name: string,
    input: Record<string, unknown>,
    cover = false
  ): Promise<void> => {
    await session.call('get_window_state', target, signal, async () => {})
    await session.call(name, input, signal, async (frame) => {
      if (frame) frames.push(frame)
      if (cover && frames.length === 1)
        windows.push({ ...window, pid: 19, window_id: 13, z_index: 2 })
    })
  }
  return { act, frames, sent }
}

test('window actions paint once after rechecking the target and keep token and pixel anchors aligned', async () => {
  const { act, frames } = setup()
  await act('move_cursor', at)
  await act('click', { ...at, count: 2 })
  await act('scroll', { ...at, direction: 'left' })
  await act('type_text', { element_token: 'field', text: 'a' })
  await act('press_key', { target, key: 'tab' })
  const shown = frames.filter((frame) => frame.clip)
  expect(shown.map((frame) => frame.motion)).toEqual([
    { kind: 'move' },
    { kind: 'click', count: 2 },
    { kind: 'scroll', direction: 'left' },
    { kind: 'text' },
  ])
  for (const frame of shown) expect(frame).toMatchObject({ x: -360, y: 80, clip: bounds })
})

test('drag preview uses screen coordinates and caps only the animation duration', async () => {
  const { act, frames, sent } = setup()
  const input = { target, from_x: 80, from_y: 120, to_x: 640, to_y: 480, duration_ms: 2500 }
  await act('drag', input)
  expect(frames.at(-1)).toMatchObject({
    x: -360,
    y: 80,
    clip: bounds,
    motion: { kind: 'drag', to: { x: -80, y: 260 }, duration: 600 },
  })
  expect(sent).toEqual([{ ...input, delivery_mode: 'background' }])
})

test('an occluder appearing during status bar setup suppresses the entire animation', async () => {
  const { act, frames } = setup()
  await act('click', at, true)
  expect(frames.map((frame) => frame.clip)).toEqual([null, null])
})
