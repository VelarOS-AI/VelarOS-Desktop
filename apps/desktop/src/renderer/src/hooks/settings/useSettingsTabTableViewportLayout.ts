import { type CSSProperties, type MutableRefObject,useRef, useState } from 'react'
import { isPresent } from '@velaros-ai/core'

import { useEventListener, useMemoizedFn } from '@hooks/generic'

/** 设置外壳、标签、分区标题和批量停靠区等预留空间。 */
const RESERVED_VIEWPORT_PX = 212
/** 匹配旧静态高度手感，仅作为一次性下限。 */
const BASELINE_FRAC = 0.58
const BASELINE_SUBTRACT = 272
/** 窗口变大时允许表格随之增长。 */
const DYNAMIC_FRAC = 0.74
/** 计算块高度不能超过可见视口减去少量边距。 */
const VIEWPORT_MARGIN = 88
/** 表格内部分页条和边框的大致高度。 */
const TABLE_CHROME_BELOW_BODY_PX = 58

export interface SettingsTabTableViewportLayout {
  /** 应用于表格外层区域的最小和最大高度。 */
  tableRegionStyle: CSSProperties
  /** 传给表格主体最大高度，让主体区域在上限内滚动。 */
  bodyScrollMaxHeightPx: number
}

function computeLayout(
  baselineFloorRef: MutableRefObject<Nullable<number>>,
): SettingsTabTableViewportLayout {
  const vh = window.innerHeight
  const dynamicCap = Math.round(Math.min(vh * DYNAMIC_FRAC, vh - RESERVED_VIEWPORT_PX))
  const baselineCandidate = Math.round(Math.min(vh * BASELINE_FRAC, vh - BASELINE_SUBTRACT))

  if (!isPresent(baselineFloorRef.current)) {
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
  const baselineFloorRef = useRef<number>(null)
  const [layout, setLayout] = useState<SettingsTabTableViewportLayout>(() =>
    computeLayout(baselineFloorRef),
  )

  const handleResize = useMemoizedFn(() => {
    setLayout(computeLayout(baselineFloorRef))
  })

  useEventListener('resize', handleResize)

  return layout
}
