import { type CSSProperties,useCallback, useEffect, useMemo, useState } from 'react'

import { type PointerResizeStarter,usePointerResize } from '@hooks/ui/usePointerResize'
import {
  clampWorkbenchPaneSize,
  DEFAULT_WORKBENCH_LAYOUT_SIZES,
  readWorkbenchLayoutSizes,
  saveWorkbenchLayoutSizes,
  type WorkbenchLayoutSizes,
  type WorkbenchResizablePane,
} from '@/features/workbench/models/layout/workbenchLayoutModel'

export interface WorkbenchLayoutController {
  style: CSSProperties
  beginResizePane: PointerResizeStarter<WorkbenchResizablePane>
  resetPaneSize: (pane: WorkbenchResizablePane) => void
}

export function useWorkbenchLayoutController(): WorkbenchLayoutController {
  const [layoutSizes, setLayoutSizes] = useState(() => readWorkbenchLayoutSizes())

  const style = useMemo(
    () =>
      ({
        '--workbench-command-panel-height': `${layoutSizes.commandPanelHeight}px`,
        '--workbench-file-pane-width': `${layoutSizes.filePaneWidth}px`,
        '--workbench-right-pane-width': `${layoutSizes.rightPaneWidth}px`,
      }) as CSSProperties,
    [layoutSizes]
  )

  useEffect(() => {
    saveWorkbenchLayoutSizes(layoutSizes)
  }, [layoutSizes])

  const beginResizePane = usePointerResize<WorkbenchResizablePane, WorkbenchLayoutSizes>({
    cursor: (pane) => (pane === 'command' ? 'row-resize' : 'col-resize'),
    onResizeStart: () => layoutSizes,
    onResize: useCallback((pane, move, startSizes) => {
      setLayoutSizes((currentSizes) => {
        switch (pane) {
          case 'file': {
            return {
            ...currentSizes,
            filePaneWidth: clampWorkbenchPaneSize('file', startSizes.filePaneWidth + move.deltaX),
          }
          }
          case 'right': {
            return {
            ...currentSizes,
            rightPaneWidth: clampWorkbenchPaneSize(
              'right',
              startSizes.rightPaneWidth - move.deltaX
            ),
          }
          }
          default: {
            return {
          ...currentSizes,
          commandPanelHeight: clampWorkbenchPaneSize(
            'command',
            startSizes.commandPanelHeight - move.deltaY
          ),
        }
          }
        }
      })
    }, []),
  })

  function resetPaneSize(pane: WorkbenchResizablePane): void {
    setLayoutSizes((currentSizes) => {
      switch (pane) {
        case 'file': {
          return {
          ...currentSizes,
          filePaneWidth: DEFAULT_WORKBENCH_LAYOUT_SIZES.filePaneWidth,
        }
        }
        case 'right': {
          return {
          ...currentSizes,
          rightPaneWidth: DEFAULT_WORKBENCH_LAYOUT_SIZES.rightPaneWidth,
        }
        }
        default: {
          return {
        ...currentSizes,
        commandPanelHeight: DEFAULT_WORKBENCH_LAYOUT_SIZES.commandPanelHeight,
      }
        }
      }
    })
  }

  return {
    style,
    beginResizePane,
    resetPaneSize,
  }
}
