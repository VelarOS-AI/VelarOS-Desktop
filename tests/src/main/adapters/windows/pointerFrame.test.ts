// 多屏负坐标与高分屏缩放均按起点所在屏幕计算。
import { expect, test } from 'bun:test'

import { pointerFrame } from '@main/adapters/windows/pointerFrame'
import type { PointerFeedback } from '@main/domain/types/CuaTypes'

const panel = { x: -400, y: 0, width: 400, height: 300 }
const tip = { x: -100, y: 100 }
const feedback: PointerFeedback = {
  x: -200,
  y: 200,
  appName: 'Notes',
  processId: 18,
  clip: { x: -600, y: 100, width: 800, height: 300 },
  motion: { kind: 'drag', to: { x: -400, y: 300 }, duration: 360 },
}

test('drag displacement and clip share the display scale', () => {
  expect(pointerFrame(feedback, panel, tip, 2)).toMatchObject({
    left: 100,
    top: 50,
    width: 300,
    height: 150,
    x: 200,
    y: 50,
    dx: -100,
    dy: 50,
  })
})

test('drag never interpolates across a display or an occlusion boundary', () => {
  for (const to of [
    { x: 0, y: 300 },
    { x: -380, y: 400 },
  ]) {
    const motion = { kind: 'drag', to, duration: 360 } as const
    expect(pointerFrame({ ...feedback, motion }, panel, tip, 2)).toMatchObject({ dx: 0, dy: 0 })
  }
  expect(pointerFrame({ ...feedback, clip: null }, panel, tip, 2)).toBeNull()
  expect(pointerFrame(feedback, { ...panel, x: 0 }, tip, 2)).toBeNull()
})
