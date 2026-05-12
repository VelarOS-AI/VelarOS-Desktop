import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MutableRefObject,
} from 'react'

/** Space for settings chrome, tabs, section header, batch dock margin, etc. */
const RESERVED_VIEWPORT_PX = 212
/** Matches the previous static `min(58vh, 100dvh - 272px)` feel — used once as a floor. */
const BASELINE_FRAC = 0.58
const BASELINE_SUBTRACT = 272
/** Lets the table grow when the window is enlarged. */
const DYNAMIC_FRAC = 0.74
/** Never let the computed block exceed the visible viewport minus a small margin. */
const VIEWPORT_MARGIN = 88
/** Pagination bar + borders inside `DataTable` (approximate). */
const TABLE_CHROME_BELOW_BODY_PX = 58

export interface SettingsTabTableViewportLayout {
  /** Applied to the table outer region (`minHeight` + `maxHeight`). */
  tableRegionStyle: CSSProperties
  /** Passed to `DataTable` `bodyMaxHeight` so the tbody area scrolls inside the cap. */
  bodyScrollMaxHeightPx: number
}

function computeLayout(
  baselineFloorRef: MutableRefObject<number | null>,
): SettingsTabTableViewportLayout {
  const vh = window.innerHeight
  const dynamicCap = Math.round(Math.min(vh * DYNAMIC_FRAC, vh - RESERVED_VIEWPORT_PX))
  const baselineCandidate = Math.round(Math.min(vh * BASELINE_FRAC, vh - BASELINE_SUBTRACT))

  if (baselineFloorRef.current === null) {
    baselineFloorRef.current = Math.min(baselineCandidate, dynamicCap)
  }

  const floor = baselineFloorRef.current
  const regionMax = Math.min(vh - VIEWPORT_MARGIN, Math.max(floor, dynamicCap))
  const bodyScrollMaxHeightPx = Math.max(220, regionMax - TABLE_CHROME_BELOW_BODY_PX)

  return {
    tableRegionStyle: {
      minHeight: floor,
      maxHeight: regionMax,
    },
    bodyScrollMaxHeightPx,
  }
}

export function useSettingsTabTableViewportLayout(): SettingsTabTableViewportLayout {
  const baselineFloorRef = useRef<number | null>(null)
  const [layout, setLayout] = useState<SettingsTabTableViewportLayout>(() =>
    computeLayout(baselineFloorRef),
  )

  useEffect(() => {
    const onResize = (): void => {
      setLayout(computeLayout(baselineFloorRef))
    }

    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  return layout
}
