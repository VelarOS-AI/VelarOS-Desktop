import type { ToolComputerApi } from '@velaros-ai/computer/tools'

/**
 * 暴露给 Computer Use 工具的桌面控制 API。宿主把 `@velaros-ai/computer/runtime` 的
 * sidecar manager 适配成这个形状；规范定义住在 `@velaros-ai/computer/tools`，
 * 让包内工具与主进程 ToolContext 共用同一份契约。
 */
export type { ToolComputerApi }
