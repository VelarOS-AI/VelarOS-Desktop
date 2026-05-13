import { app, BrowserWindow, dialog, shell, type IpcMainInvokeEvent } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { AppError } from '@shared/error'
import type {
  SystemRelaunchAppRequest,
  SystemWindowScreenshotResult,
} from '@shared/types'
import type { SystemService } from '../service/SystemService'
import type { RegisterIpcResult } from '../../ipc/Registrar'

const MicrophoneSettingsUrlByPlatform: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
}

function registerAppIpc(register: RegisterIpcResult, systemService: SystemService): void {
  const log = Log.tag('SystemAppIpc')

  register(IpcChannel.System_GetDevelopmentWorkspaceRoot, (): string | null =>
    systemService.getDevelopmentWorkspaceRoot(),
  )

  register(
    IpcChannel.System_CaptureWindow,
    (event): Promise<SystemWindowScreenshotResult> => captureSenderWindow(event),
  )

  register(
    IpcChannel.System_RelaunchApp,
    (_event, request?: SystemRelaunchAppRequest): Promise<void> =>
      relaunchDevelopmentApp(log, request),
  )

  register(IpcChannel.System_OpenMicrophoneSettings, (): Promise<void> => openMicrophoneSettings())

  register(IpcChannel.System_PickDirectory, (): Promise<string | null> => pickDirectory(log))
}

async function captureSenderWindow(event: IpcMainInvokeEvent): Promise<SystemWindowScreenshotResult> {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) {
    throw new Error('当前窗口不可用，无法截图。')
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
  log: ReturnType<typeof Log.tag>,
  request?: SystemRelaunchAppRequest,
): Promise<void> {
  if (process.env.NODE_ENV !== 'development') {
    throw new Error('应用自身重启只允许在开发模式使用。')
  }

  log.info('development app relaunch requested', {
    reason: request?.reason ?? null,
  })

  setTimeout(() => {
    app.relaunch()
    app.quit()
  }, 120)
}

async function openMicrophoneSettings(): Promise<void> {
  const settingsUrl = MicrophoneSettingsUrlByPlatform[process.platform]

  if (!settingsUrl) {
    throw new AppError('PLATFORM', '当前系统不支持直接打开麦克风权限设置')
  }

  await shell.openExternal(settingsUrl)
}

async function pickDirectory(log: ReturnType<typeof Log.tag>): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: '选择工作区目录',
    properties: ['openDirectory', 'createDirectory'],
  })

  const selectedPath = result.canceled ? null : (result.filePaths[0] ?? null)
  log.info('system directory picker completed', {
    canceled: result.canceled,
    selectedPath,
  })
  return selectedPath
}

export { registerAppIpc }
