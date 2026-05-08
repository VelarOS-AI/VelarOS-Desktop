export type WorkbenchResizablePane = 'command' | 'file' | 'right'

export interface WorkbenchLayoutSizes {
  commandPanelHeight: number
  filePaneWidth: number
  rightPaneWidth: number
}

export const DEFAULT_WORKBENCH_LAYOUT_SIZES: WorkbenchLayoutSizes = {
  commandPanelHeight: 210,
  filePaneWidth: 260,
  rightPaneWidth: 308,
}

const STORAGE_KEY = 'velaros.workbench.layout.v1'

const PANE_SIZE_LIMITS: Record<WorkbenchResizablePane, { max: number; min: number }> = {
  command: { min: 132, max: 380 },
  file: { min: 200, max: 380 },
  right: { min: 260, max: 460 },
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function clampWorkbenchPaneSize(pane: WorkbenchResizablePane, size: number): number {
  const limits = PANE_SIZE_LIMITS[pane]
  return Math.min(limits.max, Math.max(limits.min, Math.round(size)))
}

export function normalizeWorkbenchLayoutSizes(
  sizes: Partial<WorkbenchLayoutSizes> | null | undefined
): WorkbenchLayoutSizes {
  return {
    commandPanelHeight: clampWorkbenchPaneSize(
      'command',
      readNumber(sizes?.commandPanelHeight) ?? DEFAULT_WORKBENCH_LAYOUT_SIZES.commandPanelHeight
    ),
    filePaneWidth: clampWorkbenchPaneSize(
      'file',
      readNumber(sizes?.filePaneWidth) ?? DEFAULT_WORKBENCH_LAYOUT_SIZES.filePaneWidth
    ),
    rightPaneWidth: clampWorkbenchPaneSize(
      'right',
      readNumber(sizes?.rightPaneWidth) ?? DEFAULT_WORKBENCH_LAYOUT_SIZES.rightPaneWidth
    ),
  }
}

export function readWorkbenchLayoutSizes(storage = window.localStorage): WorkbenchLayoutSizes {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) {
      return DEFAULT_WORKBENCH_LAYOUT_SIZES
    }

    const parsed = JSON.parse(raw) as Partial<WorkbenchLayoutSizes>
    return normalizeWorkbenchLayoutSizes(parsed)
  } catch {
    return DEFAULT_WORKBENCH_LAYOUT_SIZES
  }
}

export function saveWorkbenchLayoutSizes(
  sizes: WorkbenchLayoutSizes,
  storage = window.localStorage
): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(normalizeWorkbenchLayoutSizes(sizes)))
}
