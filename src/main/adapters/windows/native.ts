import { access } from 'node:fs/promises'

import type {
  DesktopBrowserScreenshotRequest,
  SystemOpenPathResult,
  SystemRevealPathResult,
  SystemWindowScreenshotResult,
} from '@velaros/ipc'
import { BrowserWindow, dialog, type IpcMainInvokeEvent, shell } from 'electron'

import { isFiniteNumber, Log, optionalWhen, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'

import { userFacingError } from '@shared/errors/UserFacingError'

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

/** 捕获发起请求的应用窗口，截图归属不会随前台焦点改变。 */
export async function captureSenderWindow(
  event: IpcMainInvokeEvent
): Promise<SystemWindowScreenshotResult> {
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window || window.isDestroyed()) throw new AppError('NOT_FOUND', '当前窗口不可用，无法截图。')
  const image = await window.capturePage()
  const size = image.getSize()
  return {
    dataUrl: image.toDataURL(),
    width: size.width,
    height: size.height,
    capturedAt: Date.now(),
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
export async function openPathWithSystemDefault(path: string): Promise<SystemOpenPathResult> {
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
