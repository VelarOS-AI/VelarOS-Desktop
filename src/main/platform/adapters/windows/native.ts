import { isFiniteNumber, Log, optionalWhen, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'
import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'
import type { DesktopBrowserScreenshotRequest, SystemWindowScreenshotResult } from '@velaros/ipc'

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

/** 用户选择本机 Mod 归档，文件过滤属于桌面产品协议。 */
export async function pickVelarModArchive(): Promise<Nullable<string>> {
  const result = await dialog.showOpenDialog({
    title: '导入 VelarOS Mod',
    properties: ['openFile'],
    filters: [{ name: 'VelarOS Mod', extensions: ['velarmod'] }],
  })
  const selectedPath = result.canceled ? null : toNullable(result.filePaths[0])
  Log.tag('NativeWindow').info('mod archive picker completed', {
    canceled: result.canceled,
    selectedPath,
  })
  return selectedPath
}
