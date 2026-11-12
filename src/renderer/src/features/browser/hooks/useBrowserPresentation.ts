import { type CSSProperties, type RefObject, useLayoutEffect, useMemo, useState } from 'react'

import type { BrowserViewportOptions } from '@velaros-ai/capabilities/browser/contracts'

import type { BrowserViewMode } from '../chrome/browserViewportModes'
import { computeBrowserViewportPresentation } from '../workspace/browserViewportPresentation'

interface BrowserPresentationOptions {
  viewport: Nullable<BrowserViewportOptions>
  mode: Nullable<BrowserViewMode>
  viewportRef: RefObject<Nullable<HTMLDivElement>>
}

/** 只测量舞台并计算长期页面的居中缩放，不调用页面装配或展示接口。 */
export function useBrowserPresentation({
  viewport,
  mode,
  viewportRef,
}: BrowserPresentationOptions) {
  const [available, setAvailable] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = viewportRef.current!
    const measure = (): void => {
      const bounds = element.getBoundingClientRect()
      setAvailable((previous) =>
        previous.width === bounds.width && previous.height === bounds.height
          ? previous
          : { width: bounds.width, height: bounds.height }
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [viewportRef])

  const presentation = computeBrowserViewportPresentation(
    available,
    mode === 'fullscreen' ? null : viewport
  )
  const { displayScale, emulated, layoutWidth, layoutHeight } = presentation
  const style = useMemo(
    () =>
      ({
        '--browser-stage-display-scale': String(displayScale),
        '--browser-stage-layout-width': layoutWidth > 0 ? `${layoutWidth}px` : '100%',
        '--browser-stage-layout-height': layoutHeight > 0 ? `${layoutHeight}px` : '100%',
        '--browser-stage-display-width':
          layoutWidth > 0 ? `${layoutWidth * displayScale}px` : '100%',
        '--browser-stage-display-height':
          layoutHeight > 0 ? `${layoutHeight * displayScale}px` : '100%',
      }) as CSSProperties,
    [displayScale, layoutHeight, layoutWidth]
  )

  return { available, displayScale, emulated, style }
}
