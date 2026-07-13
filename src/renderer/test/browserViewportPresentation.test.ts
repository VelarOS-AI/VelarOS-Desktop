import { describe, expect, test } from 'bun:test'

import { computeBrowserViewportPresentation } from '../src/components/chat/browser/workspace/browserViewportPresentation'

describe('computeBrowserViewportPresentation', () => {
  test('keeps the requested mobile viewport and scales it inside the fixed stage', () => {
    const presentation = computeBrowserViewportPresentation(
      { width: 1000, height: 700 },
      { width: 390, height: 844 },
      false
    )

    expect(presentation.emulated).toBe(true)
    expect(presentation.layoutWidth).toBe(390)
    expect(presentation.layoutHeight).toBe(844)
    expect(presentation.displayScale).toBeCloseTo(668 / 844)
  })

  test('fits a large desktop viewport by both available width and height', () => {
    const presentation = computeBrowserViewportPresentation(
      { width: 900, height: 650 },
      { width: 1440, height: 900 },
      false
    )

    expect(presentation.layoutWidth).toBe(1440)
    expect(presentation.layoutHeight).toBe(900)
    expect(presentation.displayScale).toBeCloseTo(868 / 1440)
  })

  test('uses the full browser stage when no viewport was explicitly requested', () => {
    expect(
      computeBrowserViewportPresentation({ width: 900, height: 650 }, null, false)
    ).toEqual({
      displayScale: 1,
      emulated: false,
      layoutHeight: 650,
      layoutWidth: 900,
    })
  })
})
