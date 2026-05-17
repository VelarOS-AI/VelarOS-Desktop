import { app, BrowserWindow, dialog, type IpcMainInvokeEvent,shell } from 'electron'

import { TimerScope } from '@velaros/core/utils/TimerScope'

import { AppError } from '@shared/error'
import type {
  SystemBrowserScreenshotRequest,
  SystemRelaunchAppRequest,
  SystemWindowScreenshotResult,
} from '@shared/types'

import { env } from '../env/schema'

type SystemIpcSessionRequest = { sessionId?: string }
type ResolvedSystemIpcRequest<TRequest extends SystemIpcSessionRequest> = Omit<
  TRequest,
  'sessionId'
> & {
  sessionId: string
}
type SystemIpcLog = Pick<ReturnType<typeof Log.tag>, 'info'>

const MicrophoneSettingsUrlByPlatform: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
}

function getSystemIpcSenderWindowId(event: IpcMainInvokeEvent): number | undefined {
  return BrowserWindow.fromWebContents(event.sender)?.id
}

function resolveSystemIpcSessionId(event: IpcMainInvokeEvent, sessionId?: string): string {
  if (typeof sessionId === 'string' && sessionId.trim().length > 0) {
    return sessionId
  }

  return `window:${getSystemIpcSenderWindowId(event) ?? 0}`
}

function withResolvedSystemSession<TRequest extends SystemIpcSessionRequest>(
  event: IpcMainInvokeEvent,
  request?: TRequest
): ResolvedSystemIpcRequest<TRequest> {
  const requestFields = request ? { ...request } : {}
  return {
    ...requestFields,
    sessionId: resolveSystemIpcSessionId(event, request?.sessionId),
  } as ResolvedSystemIpcRequest<TRequest>
}

function normalizeSystemBrowserScreenshotRequest(
  event: IpcMainInvokeEvent,
  request?: LooseOptional<SystemBrowserScreenshotRequest>
): SystemBrowserScreenshotRequest {
  const normalized = withResolvedSystemSession<SystemBrowserScreenshotRequest>(
    event,
    request || undefined
  )
  return {
    ...normalized,
    width: normalizeOptionalScreenshotDimension(request?.width),
    height: normalizeOptionalScreenshotDimension(request?.height),
  }
}

function normalizeOptionalScreenshotDimension(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

async function captureSenderWindow(
  event: IpcMainInvokeEvent
): Promise<SystemWindowScreenshotResult> {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) {
    throw new AppError('NOT_FOUND', '当前窗口不可用，无法截图。')
  }

  const image = await win.capturePage()
  const size = image.getSize()

  return {
    dataUrl: image.toDataURL(),
    width: size.width,
    height: size.height,
    capturedAt: Date.now(),
  }
}

async function relaunchDevelopmentApp(
  log: SystemIpcLog,
  request?: SystemRelaunchAppRequest
): Promise<void> {
  if (env.NODE_ENV !== 'development') {
    throw new AppError('VALIDATION', '应用自身重启只允许在开发模式使用。')
  }

  log.info('development app relaunch requested', {
    reason: (isPresent(request?.reason) ? request?.reason : null),
  })

  void TimerScope.sleep(120, { label: 'relaunchDevelopmentApp' }).then(() => {
    app.relaunch()
    app.quit()
  })
}

async function openMicrophoneSettings(): Promise<void> {
  const settingsUrl = MicrophoneSettingsUrlByPlatform[process.platform]

  if (!settingsUrl) {
    throw new AppError('PLATFORM', '当前系统不支持直接打开麦克风权限设置')
  }

  await shell.openExternal(settingsUrl)
}

async function pickDirectory(log: SystemIpcLog): Promise<Nullable<string>> {
  const result = await dialog.showOpenDialog({
    title: '选择工作区目录',
    properties: ['openDirectory', 'createDirectory'],
  })

  const selectedPath = result.canceled ? null : ((isPresent(result.filePaths[0]) ? result.filePaths[0] : null))
  log.info('system directory picker completed', {
    canceled: result.canceled,
    selectedPath,
  })
  return selectedPath
}

export {
  captureSenderWindow,
  normalizeSystemBrowserScreenshotRequest,
  openMicrophoneSettings,
  pickDirectory,
  relaunchDevelopmentApp,
  withResolvedSystemSession,
}
