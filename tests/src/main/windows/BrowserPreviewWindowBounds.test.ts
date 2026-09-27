import assert from 'node:assert/strict'
import { test } from 'node:test'

import { computeBrowserPreviewWindowBounds } from '@main/domain/rules/WindowPolicy'

const workArea = { x: 0, y: 0, width: 1440, height: 900 }

void test('the first picture-in-picture sits in the bottom-right corner', () => {
  assert.deepEqual(computeBrowserPreviewWindowBounds(workArea, []), {
    x: 1440 - 24 - 320,
    y: 900 - 24 - 180,
    width: 320,
    height: 180,
  })
})

void test('more pictures-in-picture stack up the right edge, then start a new column, never overlapping', () => {
  const placed: Array<{ x: number; y: number; width: number; height: number }> = []
  for (let index = 0; index < 6; index += 1)
    placed.push(computeBrowserPreviewWindowBounds(workArea, placed))
  // 右边一列放得下 4 个（900 高），第 5 个开新列
  assert.deepEqual(
    placed.map((bounds) => [bounds.x, bounds.y]),
    [
      [1096, 696],
      [1096, 496],
      [1096, 296],
      [1096, 96],
      [756, 696],
      [756, 496],
    ]
  )
  for (const [index, a] of placed.entries())
    for (const b of placed.slice(index + 1))
      assert.ok(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y,
        `${JSON.stringify(a)} overlaps ${JSON.stringify(b)}`
      )
})

void test('a window the user dragged elsewhere frees its slot; one dragged onto a slot takes it', () => {
  const draggedAway = { x: 100, y: 100, width: 320, height: 180 }
  assert.deepEqual(computeBrowserPreviewWindowBounds(workArea, [draggedAway]), {
    x: 1096,
    y: 696,
    width: 320,
    height: 180,
  })
  const draggedOntoCorner = { x: 1150, y: 650, width: 320, height: 200 }
  // 它压着右下角往上的两格（650–850），新的排到第三格
  assert.deepEqual(computeBrowserPreviewWindowBounds(workArea, [draggedOntoCorner]).y, 296)
})

void test('a full screen falls back to a small cascade from the corner', () => {
  const tiny = { x: 0, y: 0, width: 400, height: 260 }
  const first = computeBrowserPreviewWindowBounds(tiny, [])
  const second = computeBrowserPreviewWindowBounds(tiny, [first])
  assert.notDeepEqual([second.x, second.y], [first.x, first.y])
})
