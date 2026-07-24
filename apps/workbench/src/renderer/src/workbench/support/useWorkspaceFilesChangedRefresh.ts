/**
 * 独立 Workbench 应用的文件变更订阅降级实现（对位 desktop `@hooks/workspace/useWorkspaceFilesChangedRefresh`）。
 *
 * Desktop 侧经 renderer IPC 订阅主进程 fs watcher；独立应用尚无 watch 通道（W-IDE 片6 补），
 * 本 hook 保持签名不变但从不触发 `onChanged`——目录刷新走显式动作（保存 / 树变更 / 手动刷新）。
 * 片6 接上独立 main 的 watch 通道后，仅需替换本文件实现，消费方零改动。
 */
import type { MutableRefObject } from 'react'

import type { SystemWorkspaceFilesChangedEvent } from '@velaros/core/types'

interface UseWorkspaceFilesChangedRefreshOptions {
  sessionId?: LooseOptional<string>
  rootPath?: LooseOptional<string>
  enabled?: boolean
  refreshInFlightRef?: MutableRefObject<boolean>
  onChanged: (event: SystemWorkspaceFilesChangedEvent) => void | Promise<void>
}

export function useWorkspaceFilesChangedRefresh(
  _options: UseWorkspaceFilesChangedRefreshOptions
): void {
  // 手动刷新降级：无 watch 源，订阅为 no-op。
}
