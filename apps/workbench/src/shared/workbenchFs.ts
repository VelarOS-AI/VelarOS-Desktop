/**
 * 独立 Workbench 应用「项目文件系统」的 main ↔ renderer IPC 契约（应用私有）。
 *
 * 这是 `WorkbenchHost.kernel.project` 端口在独立应用侧的第一段实装传输面：请求/结果形状
 * 直接复用 `@velaros/core/types` 的 Workbench Kernel contracts（单源，不另造镜像），本文件
 * 只补通道名与跨进程错误信封。镜像 projectHub 契约的模式：main 侧服务是唯一权威，
 * renderer 经 preload 桥调用；kernel-protocol 客户端接入后本传输面整体替换，端口面不动。
 */
import type {
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
} from '@velaros/core/types'

export const WorkbenchFsChannels = {
  listDirectory: 'workbench-app:fs:list-directory',
  readFile: 'workbench-app:fs:read-file',
} as const

/** IPC 越进程错误信封：main 侧异常降为数据，renderer 侧再升回 Result。 */
export type WorkbenchFsCallResult<TValue> =
  | { ok: true; value: TValue }
  | { ok: false; message: string }

/** preload 通过 contextBridge 暴露给 renderer 的项目文件系统桥面。 */
export interface WorkbenchFsBridge {
  listDirectory: (
    request: WorkbenchListDirectoryRequest
  ) => Promise<WorkbenchFsCallResult<WorkbenchListDirectoryResult>>
  readFile: (
    request: WorkbenchReadFileRequest
  ) => Promise<WorkbenchFsCallResult<WorkbenchReadFileResult>>
}
