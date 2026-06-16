import type { ToolComputerApi } from '@velaros/computer-tools'

/**
 * Desktop-control API exposed to Computer Use tools. The host adapts the
 * `@velaros/computer-runtime` sidecar manager into this shape; the canonical
 * definition lives in `@velaros/computer-tools` so the package tools and the
 * main ToolContext share one contract.
 */
export type { ToolComputerApi }
