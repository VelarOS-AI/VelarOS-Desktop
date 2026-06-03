import { readNumberScalar as readNumber } from '@utils'

import { createLocalStorageJsonStore, type StorageLike } from '@utils/storage'

export type WorkbenchResizablePane = 'command' | 'file' | 'right'

export interface WorkbenchLayoutSizes {
  commandPanelHeight: number
  filePaneWidth: number
  rightPaneWidth: number
}

export const DEFAULT_WORKBENCH_LAYOUT_SIZES: WorkbenchLayoutSizes = {
  commandPanelHeight: 210,
  filePaneWidth: 260,
  rightPaneWidth: 420,
}

const STORAGE_KEY = 'velaros.workbench.layout.v1'
const LEGACY_DEFAULT_RIGHT_PANE_WIDTH = 308
const log = Log.tag('workbench-layout-model')

const PANE_SIZE_LIMITS: Record<WorkbenchResizablePane, { max: number; min: number }> = {
  command: { min: 132, max: 380 },
  file: { min: 200, max: 380 },
  right: { min: 360, max: 720 },
}

export function clampWorkbenchPaneSize(pane: WorkbenchResizablePane, size: number): number {
  const limits = PANE_SIZE_LIMITS[pane]
  return Math.min(limits.max, Math.max(limits.min, Math.round(size)))
}

export function normalizeWorkbenchLayoutSizes(
  sizes: Partial<WorkbenchLayoutSizes> | undefined
): WorkbenchLayoutSizes {
  const savedRightPaneWidth = readNumber(sizes?.rightPaneWidth)
  const rightPaneWidth =
    savedRightPaneWidth === LEGACY_DEFAULT_RIGHT_PANE_WIDTH
      ? DEFAULT_WORKBENCH_LAYOUT_SIZES.rightPaneWidth
      : (savedRightPaneWidth ?? DEFAULT_WORKBENCH_LAYOUT_SIZES.rightPaneWidth)

  return {
    commandPanelHeight: clampWorkbenchPaneSize(
      'command',
      readNumber(sizes?.commandPanelHeight) ?? DEFAULT_WORKBENCH_LAYOUT_SIZES.commandPanelHeight
    ),
    filePaneWidth: clampWorkbenchPaneSize(
      'file',
      readNumber(sizes?.filePaneWidth) ?? DEFAULT_WORKBENCH_LAYOUT_SIZES.filePaneWidth
    ),
    rightPaneWidth: clampWorkbenchPaneSize('right', rightPaneWidth),
  }
}

const workbenchLayoutSizesStore = createLocalStorageJsonStore<WorkbenchLayoutSizes>({
  key: STORAGE_KEY,
  fallback: DEFAULT_WORKBENCH_LAYOUT_SIZES,
  normalize: (value) => normalizeWorkbenchLayoutSizes(value as Partial<WorkbenchLayoutSizes>),
  log,
  readErrorMessage: '读取 workbench 布局尺寸失败，使用默认尺寸',
  writeErrorMessage: '写入 workbench 布局尺寸失败',
})

export function readWorkbenchLayoutSizes(storage?: StorageLike): WorkbenchLayoutSizes {
  return workbenchLayoutSizesStore.read(storage)
}

export function saveWorkbenchLayoutSizes(sizes: WorkbenchLayoutSizes, storage?: StorageLike): void {
  workbenchLayoutSizesStore.write(normalizeWorkbenchLayoutSizes(sizes), storage)
}
