import type { ToolComputerApi } from '@velaros-ai/computer-tools'

/**
 * Desktop-control API exposed to Computer Use tools. The host adapts the
 * `@velaros-ai/computer-runtime` sidecar manager into this shape; the canonical
 * definition lives in `@velaros-ai/computer-tools` so the package tools and the
 * main ToolContext share one contract.
 */
export type { ToolComputerApi }
