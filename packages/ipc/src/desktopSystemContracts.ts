/** Desktop System IPC contracts. */

import type {
  ShellBackgroundTaskRecord,
  ShellConsoleOutputChunk,
  ShellDescriptor,
  ShellTaskTerminateReport,
} from '@velaros-ai/velaros/shell/contracts'

import type { DesktopSessionRequest } from './desktopSpaceContracts'

/**
 * 后台任务就是当前 Platform 本机宿主任务表里的记录（`@velaros-ai/velaros/shell/contracts`），
 * 列表里不带 `recentOutput`：那段输出最长五百万字，界面用不着，命令台看输出按游标读控制台。
 */
export type SystemBackgroundTaskRecord = Omit<ShellBackgroundTaskRecord, 'recentOutput'>

export interface SystemBackgroundTaskTerminateRequest {
  taskId: string
  sessionId?: string
  /** 直接强杀（SIGKILL），不先发普通的终止信号。 */
  force?: boolean
}

/** 在命令台跑一条命令；工作目录由主进程取会话的执行根（项目会话是活动项目根，系统会话是系统工作区）。 */
export interface SystemConsoleCommandRequest extends DesktopSessionRequest {
  command: string
}

/** 命令台起的命令：一条带控制台的后台任务，以及跑它的 shell。 */
export interface SystemConsoleCommandStart {
  task: SystemBackgroundTaskRecord
  shell?: ShellDescriptor
}

/** 带控制台的任务刚吐出的一段输出：主进程攒一小会儿推给命令台；`cursor` 是这段结束处的位置，与读增量输出同一把尺子。 */
export interface SystemConsoleOutputEvent {
  sessionId: Nullable<string>
  taskId: string
  text: string
  cursor: number
}

/** 控制台的一段增量输出；任务结束后带上退出码、信号与结束时间。 */
export interface SystemConsoleOutput extends ShellConsoleOutputChunk {
  exitCode?: LooseOptional<number>
  signal?: LooseOptional<string>
  finishedAt?: number
}

/** 系统默认应用打开路径的回执；`path` 是按会话解析后的绝对路径。 */
export interface SystemOpenPathResult {
  path: string
  opened: boolean
}

/** 在文件管理器中定位路径的回执；`path` 是按会话解析后的绝对路径。 */
export interface SystemRevealPathResult {
  path: string
  revealed: boolean
}

/** 任务起来了、被停下了、自己退出了。 */
export type SystemBackgroundTasksChangedKind = 'recorded' | 'terminated' | 'exited'

export interface SystemBackgroundTasksChangedEvent {
  kind: 'velaros.systemBackgroundTasksChanged'
  changeKind: SystemBackgroundTasksChangedKind
  sessionId: Nullable<string>
  taskIds: string[]
  changedAt: number
}

export interface SystemWindowScreenshotResult {
  dataUrl: string
  width: number
  height: number
  capturedAt: number
}

export interface SystemRelaunchAppRequest {
  reason?: LooseOptional<string>
}

export interface SystemPathActionRequest extends DesktopSessionRequest {
  path: string
}

export interface SystemLocalAttachmentFileRequest extends DesktopSessionRequest {
  path: string
  name?: string
  mediaType?: string
  expectedSize?: number
  expectedLastModified?: number
}

export interface SystemLocalAttachmentFileResult {
  path: string
  name: string
  mediaType: string
  size: number
  lastModified: number
  data: Uint8Array
}

export interface SystemLocalAttachmentFileWriteRequest extends DesktopSessionRequest {
  path: string
  content: string
  expectedSize?: number
  expectedLastModified?: number
}

export interface SystemLocalAttachmentFileWriteResult {
  path: string
  size: number
  lastModified: number
}

export interface SystemSessionBackgroundTasksTerminateRequest {
  sessionId: string
  force?: boolean
}

export interface SystemSessionBackgroundTasksTerminateResult {
  sessionId: string
  requestedCount: number
  terminatedCount: number
  results: ShellTaskTerminateReport[]
}
