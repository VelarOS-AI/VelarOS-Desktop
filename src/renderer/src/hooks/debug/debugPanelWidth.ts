export const DEBUG_PANEL_MIN_WIDTH_PX = 280
export const DEBUG_PANEL_MAX_WIDTH_PX = 720
export const DEBUG_PANEL_DEFAULT_WIDTH_PX = 360
export const DEBUG_PANEL_EXPANDED_THRESHOLD_PX = 440

export function clampDebugPanelWidth(widthPx: number): number {
  return Math.round(Math.min(DEBUG_PANEL_MAX_WIDTH_PX, Math.max(DEBUG_PANEL_MIN_WIDTH_PX, widthPx)))
}

export function isDebugPanelExpandedWidth(widthPx: number): boolean {
  return widthPx >= DEBUG_PANEL_EXPANDED_THRESHOLD_PX
}
