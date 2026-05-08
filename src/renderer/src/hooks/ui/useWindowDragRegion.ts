import { useMemo, type CSSProperties, type HTMLAttributes } from 'react'

type AppRegion = 'drag' | 'no-drag'

type AppRegionStyle = CSSProperties & {
  WebkitAppRegion?: AppRegion
}

type WindowDragRegionProps<TElement extends HTMLElement> = HTMLAttributes<TElement> & {
  style: AppRegionStyle
}

export interface WindowDragRegionHook {
  dragProps: WindowDragRegionProps<HTMLElement>
  noDragProps: WindowDragRegionProps<HTMLElement>
}

function createAppRegionProps<TElement extends HTMLElement>(
  region: AppRegion
): WindowDragRegionProps<TElement> {
  return {
    style: {
      WebkitAppRegion: region,
    },
  }
}

export function useWindowDragRegion(): WindowDragRegionHook {
  return useMemo(
    () => ({
      dragProps: createAppRegionProps('drag'),
      noDragProps: createAppRegionProps('no-drag'),
    }),
    []
  )
}
