/**
 * 默认窗口尺寸（主窗 / Workbench / Light 等共用这一套比例）。
 *
 * 调整「首启 / 新开」窗口大小时改此文件即可；{@link import('./Bootstrap.ts').Bootstrap} 从此处引用。
 */
export const DEFAULT_VELAROS_WINDOW_SIZE = { width: 1280, height: 820 } as const
export const DEFAULT_MAIN_WINDOW_MIN_SIZE = { minWidth: 288 } as const

export const DEFAULT_EMPTY_WINDOW_SIZE = DEFAULT_VELAROS_WINDOW_SIZE
export const DEFAULT_AUX_WINDOW_SIZE = { width: 1040, height: 720 } as const
export const DEFAULT_WORKSPACE_WINDOW_SIZE = DEFAULT_AUX_WINDOW_SIZE
