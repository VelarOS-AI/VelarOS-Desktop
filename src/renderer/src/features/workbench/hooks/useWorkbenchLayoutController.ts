import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  DEFAULT_WORKBENCH_LAYOUT_SIZES,
  clampWorkbenchPaneSize,
  readWorkbenchLayoutSizes,
  saveWorkbenchLayoutSizes,
  type WorkbenchResizablePane,
} from '@/features/workbench/models/layout/workbenchLayoutModel'

export interface WorkbenchLayoutController {
  style: CSSProperties
  beginResizePane: (pane: WorkbenchResizablePane, event: ReactPointerEvent) => void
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
    [layoutSizes],
  )

  useEffect(() => {
    saveWorkbenchLayoutSizes(layoutSizes)
  }, [layoutSizes])

  function beginResizePane(pane: WorkbenchResizablePane, event: ReactPointerEvent): void {
    event.preventDefault()

    const startX = event.clientX
    const startY = event.clientY
    const startSizes = layoutSizes
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect

    document.body.style.cursor = pane === 'command' ? 'row-resize' : 'col-resize'
    document.body.style.userSelect = 'none'

    const handlePointerMove = (pointerEvent: PointerEvent): void => {
      const deltaX = pointerEvent.clientX - startX
      const deltaY = pointerEvent.clientY - startY

      setLayoutSizes((currentSizes) => {
        if (pane === 'file') {
          return {
            ...currentSizes,
            filePaneWidth: clampWorkbenchPaneSize('file', startSizes.filePaneWidth + deltaX),
          }
        }

        if (pane === 'right') {
          return {
            ...currentSizes,
            rightPaneWidth: clampWorkbenchPaneSize('right', startSizes.rightPaneWidth - deltaX),
          }
        }

        return {
          ...currentSizes,
          commandPanelHeight: clampWorkbenchPaneSize(
            'command',
            startSizes.commandPanelHeight - deltaY,
          ),
        }
      })
    }

    const stopResize = (): void => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', stopResize)
      window.removeEventListener('pointercancel', stopResize)
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', stopResize)
    window.addEventListener('pointercancel', stopResize)
  }

  function resetPaneSize(pane: WorkbenchResizablePane): void {
    setLayoutSizes((currentSizes) => {
      if (pane === 'file') {
        return {
          ...currentSizes,
          filePaneWidth: DEFAULT_WORKBENCH_LAYOUT_SIZES.filePaneWidth,
        }
      }

      if (pane === 'right') {
        return {
          ...currentSizes,
          rightPaneWidth: DEFAULT_WORKBENCH_LAYOUT_SIZES.rightPaneWidth,
        }
      }

      return {
        ...currentSizes,
        commandPanelHeight: DEFAULT_WORKBENCH_LAYOUT_SIZES.commandPanelHeight,
      }
    })
  }

  return {
    style,
    beginResizePane,
    resetPaneSize,
  }
}
