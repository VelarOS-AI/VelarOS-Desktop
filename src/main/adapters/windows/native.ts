import { access, stat } from 'node:fs/promises'

import type {
  DesktopBrowserScreenshotRequest,
  SystemOpenPathResult,
  SystemRevealPathResult,
} from '@velaros/ipc'
import { BrowserWindow, dialog, type IpcMainInvokeEvent, shell } from 'electron'

import { isFiniteNumber, Log, optionalWhen, toNullable } from '@velaros-ai/velaros/core'
import { readStringScalar } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'

import { userFacingError } from '@shared/UserFacingError'

type SessionRequest = { sessionId?: string }
type ResolvedSessionRequest<T extends SessionRequest> = Omit<T, 'sessionId'> & { sessionId: string }

/** 以请求中的会话为准；未指定时使用发送窗口的产品会话身份。 */
export function withResolvedDesktopSession<T extends SessionRequest>(
  event: IpcMainInvokeEvent,
  request?: LooseOptional<T>
): ResolvedSessionRequest<T> {
  return {
    ...request,
    sessionId:
      readStringScalar(request?.sessionId) ??
      `window:${BrowserWindow.fromWebContents(event.sender)?.id ?? 0}`,
  } as ResolvedSessionRequest<T>
}

/** 浏览器截图借用发送窗口的会话，只交付有限的尺寸值。 */
export function normalizeDesktopBrowserScreenshotRequest(
  event: IpcMainInvokeEvent,
  request?: LooseOptional<DesktopBrowserScreenshotRequest>
): DesktopBrowserScreenshotRequest {
  return {
    ...withResolvedDesktopSession(event, request),
    width: optionalWhen(isFiniteNumber, request?.width),
    height: optionalWhen(isFiniteNumber, request?.height),
  }
}

/** 用户选择工作区目录，取消或空结果统一返回 null。 */
export async function pickDirectory(): Promise<Nullable<string>> {
  const result = await dialog.showOpenDialog({
    title: '选择工作区目录',
    properties: ['openDirectory', 'createDirectory'],
  })
  const selectedPath = result.canceled ? null : toNullable(result.filePaths[0])
  Log.tag('NativeWindow').info('system directory picker completed', {
    canceled: result.canceled,
    selectedPath,
  })
  return selectedPath
}

/** 交给系统默认应用打开；Electron 用非空文本报告打不开的原因。 */
export async function openPathWithSystemDefault(
  path: string,
  directoryOnly = false
): Promise<SystemOpenPathResult> {
  if (directoryOnly && !(await stat(path)).isDirectory()) return { path, opened: false }
  const failure = await shell.openPath(path)
  if (failure)
    throw userFacingError('PLATFORM', `打开路径失败：${failure}`, {
      key: 'errors.systemPaths.openFailed',
    })
  return { path, opened: true }
}

/** 在系统文件管理器里定位；先确认路径存在，免得文件管理器打开一个无关的目录。 */
export async function revealPathInFileManager(path: string): Promise<SystemRevealPathResult> {
  await access(path).catch((error: unknown) => {
    throw userFacingError(
      'NOT_FOUND',
      `找不到要定位的路径：${path}`,
      { key: 'errors.systemPaths.notFound' },
      { cause: error }
    )
  })
  shell.showItemInFolder(path)
  return { path, revealed: true }
}
