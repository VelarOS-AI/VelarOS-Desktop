import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import {
  isBlank,
  isFiniteNumber,
  isObject,
  type Log,
  optionalWhen,
  toNullable,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  type IpcMainInvokeEvent,
  Notification,
  shell,
  systemPreferences,
} from 'electron'

import type { MicrophonePermissionStatus } from '@velaros/ipc'
import {
  type DesktopBrowserScreenshotRequest,
  type ScreenRecordingPermissionStatus,
  type SystemNotificationPermissionStatus,
  type SystemRelaunchAppRequest,
  type SystemWindowScreenshotResult,
} from '@velaros/ipc'

import { env } from '../EnvSchema'
import { createStorageDirectory, ensureStorageDirectory } from '../storage/core/FileSystem'

type DesktopIpcSessionRequest = { sessionId?: string }
type ResolvedDesktopIpcRequest<TRequest extends DesktopIpcSessionRequest> = Omit<
  TRequest,
  'sessionId'
> & {
  sessionId: string
}
type DesktopIpcLog = Pick<ReturnType<typeof Log.tag>, 'info'>

const MicrophoneSettingsUrlByPlatform: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
}

const NotificationSettingsUrlByPlatform: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.notifications',
  win32: 'ms-settings:notifications',
}

// 屏幕录制是 macOS 独有的 TCC 权限；其他平台没有对应门（getScreenRecordingPermissionStatus 直接返回 granted）。
const ScreenRecordingSettingsUrlByPlatform: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
}

function getDesktopIpcSenderWindowId(event: IpcMainInvokeEvent): number | undefined {
  return BrowserWindow.fromWebContents(event.sender)?.id
}

function resolveDesktopIpcSessionId(event: IpcMainInvokeEvent, sessionId?: string): string {
  return readStringScalar(sessionId) ?? `window:${getDesktopIpcSenderWindowId(event) ?? 0}`
}

function withResolvedDesktopSession<TRequest extends DesktopIpcSessionRequest>(
  event: IpcMainInvokeEvent,
  request?: TRequest
): ResolvedDesktopIpcRequest<TRequest> {
  const requestFields = request ? { ...request } : {}
  return {
    ...requestFields,
    sessionId: resolveDesktopIpcSessionId(event, request?.sessionId),
  } as ResolvedDesktopIpcRequest<TRequest>
}

function normalizeDesktopBrowserScreenshotRequest(
  event: IpcMainInvokeEvent,
  request?: LooseOptional<DesktopBrowserScreenshotRequest>
): DesktopBrowserScreenshotRequest {
  const normalized = withResolvedDesktopSession<DesktopBrowserScreenshotRequest>(
    event,
    request || undefined
  )
  return {
    ...normalized,
    width: normalizeOptionalScreenshotDimension(request?.width),
    height: normalizeOptionalScreenshotDimension(request?.height),
  }
}

function normalizeOptionalScreenshotDimension(value: any) {
  return optionalWhen(isFiniteNumber, value)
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
  log: DesktopIpcLog,
  request?: SystemRelaunchAppRequest
): Promise<void> {
  if (env.NODE_ENV !== 'development') {
    throw new AppError('VALIDATION', '应用自身重启只允许在开发模式使用。')
  }

  log.info('development app relaunch requested', {
    reason: toNullable(request?.reason),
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

/** 读取语音输入所需的系统麦克风权限；Linux 没有 Electron 对应的系统权限门。 */
function getMicrophonePermissionStatus(): MicrophonePermissionStatus {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return 'granted'
  return systemPreferences.getMediaAccessStatus('microphone') as MicrophonePermissionStatus
}

/**
 * 发起麦克风授权。macOS 首次请求使用系统原生弹窗；已经拒绝或受限时，直接打开系统设置。
 * Windows 的授权由系统隐私设置控制，因此统一打开对应设置页并回读当前状态。
 */
async function requestMicrophonePermission(): Promise<MicrophonePermissionStatus> {
  const initial = getMicrophonePermissionStatus()
  if (initial === 'granted') return 'granted'

  if (process.platform === 'darwin' && initial === 'not-determined') {
    const granted = await systemPreferences.askForMediaAccess('microphone')
    if (granted) return 'granted'
  }

  const settingsUrl = MicrophoneSettingsUrlByPlatform[process.platform]
  if (settingsUrl)
    await shell
      .openExternal(settingsUrl)
      .catch(
        () => undefined /* arch-guard:silent-catch-ok 打开系统设置是尽力而为，失败不阻塞权限流程 */
      )
  return getMicrophonePermissionStatus()
}

async function requestSystemNotificationPermission(
  currentStatus: SystemNotificationPermissionStatus
): Promise<SystemNotificationPermissionStatus> {
  if (currentStatus === 'granted') return 'granted'
  if (!Notification.isSupported()) return 'denied'

  const settingsUrl = NotificationSettingsUrlByPlatform[process.platform]
  if (!settingsUrl) {
    throw new AppError('PLATFORM', '当前系统不支持直接打开系统通知权限设置')
  }

  await shell.openExternal(settingsUrl)
  return currentStatus
}

/** 读取屏幕录制权限状态（Computer Use 截屏所需）。非 macOS 无此 TCC 门，视为已授权。 */
function getScreenRecordingPermissionStatus(): ScreenRecordingPermissionStatus {
  if (process.platform !== 'darwin') return 'granted'
  return systemPreferences.getMediaAccessStatus('screen') as ScreenRecordingPermissionStatus
}

/**
 * 发起屏幕录制授权。
 *
 * macOS 不提供内联授权弹窗：首次真正尝试截屏时系统才弹一次「是否允许录制屏幕」，
 * 之后只能去系统设置里手动勾选。这里先用一次极小的 desktopCapturer 采集尝试触发该系统弹窗
 * 并把本应用登记进列表，再打开「屏幕录制」设置面板供用户勾选，最后回读最新状态。
 */
async function requestScreenRecordingPermission(): Promise<ScreenRecordingPermissionStatus> {
  const initial = getScreenRecordingPermissionStatus()
  if (initial === 'granted') return 'granted'

  if (process.platform === 'darwin') {
    // 触发系统一次性授权弹窗 / 登记应用；失败不阻塞后续打开设置面板。
    await desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
      .catch(
        () =>
          undefined /* arch-guard:silent-catch-ok 触发一次性授权弹窗是尽力而为，失败不阻塞后续设置面板 */
      )
  }

  const settingsUrl = ScreenRecordingSettingsUrlByPlatform[process.platform]
  if (settingsUrl)
    await shell
      .openExternal(settingsUrl)
      .catch(
        () => undefined /* arch-guard:silent-catch-ok 打开系统设置是尽力而为，失败不阻塞权限流程 */
      )

  return getScreenRecordingPermissionStatus()
}

/** 读取辅助功能权限状态（Computer Use 合成鼠标/键盘所需）。非 macOS 无此门，视为已授权。 */
function getAccessibilityPermissionStatus(): boolean {
  if (process.platform !== 'darwin') return true
  try {
    return systemPreferences.isTrustedAccessibilityClient(false)
  } catch {
    // arch-guard:silent-catch-ok 辅助功能探测异常按已授权放行，避免误锁功能
    return true
  }
}

/**
 * 发起辅助功能授权。macOS 下 `isTrustedAccessibilityClient(true)` 会在未授权时弹出系统提示，
 * 引导用户去「辅助功能」设置勾选（该提示每个会话只弹一次）；再打开设置面板兜底，保证重复点击也有去处。
 * 返回当前是否已受信任。
 */
async function requestAccessibilityPermission(): Promise<boolean> {
  if (process.platform !== 'darwin') return true
  try {
    const trusted = systemPreferences.isTrustedAccessibilityClient(true)
    if (!trusted) {
      await shell
        .openExternal(
          'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
        )
        .catch(
          () =>
            undefined /* arch-guard:silent-catch-ok 打开辅助功能设置是尽力而为，失败不阻塞权限流程 */
        )
    }
    return trusted
  } catch {
    return getAccessibilityPermissionStatus()
  }
}

async function pickDirectory(log: DesktopIpcLog): Promise<Nullable<string>> {
  const result = await dialog.showOpenDialog({
    title: '选择工作区目录',
    properties: ['openDirectory', 'createDirectory'],
  })

  const selectedPath = result.canceled ? null : toNullable(result.filePaths[0])
  log.info('system directory picker completed', {
    canceled: result.canceled,
    selectedPath,
  })
  return selectedPath
}

async function pickVelarModArchive(log: DesktopIpcLog): Promise<Nullable<string>> {
  const result = await dialog.showOpenDialog({
    title: '导入 VelarOS Mod',
    properties: ['openFile'],
    filters: [{ name: 'VelarOS Mod', extensions: ['velarmod'] }],
  })
  const selectedPath = result.canceled ? null : toNullable(result.filePaths[0])
  log.info('mod archive picker completed', {
    canceled: result.canceled,
    selectedPath,
  })
  return selectedPath
}

const DefaultProjectDirectoryName = 'VelarOSProjects'
const InvalidProjectNameCharacters = new Set('<>:"/\\|?*')

function hasInvalidProjectNameCharacter(name: string): boolean {
  return [...name].some(
    (character) =>
      (character.codePointAt(0) ?? 0) < 32 || InvalidProjectNameCharacters.has(character)
  )
}

async function createProjectDirectory(name: string): Promise<string> {
  const normalizedName = name.trim().normalize('NFC')
  if (
    isBlank(normalizedName) ||
    normalizedName === '.' ||
    normalizedName === '..' ||
    hasInvalidProjectNameCharacter(normalizedName)
  ) {
    throw new AppError('VALIDATION', '项目名称无效。')
  }

  const projectsRoot = resolve(homedir(), DefaultProjectDirectoryName)
  const projectPath = resolve(join(projectsRoot, normalizedName))
  if (dirname(projectPath) !== projectsRoot) {
    throw new AppError('SECURITY', '项目目录超出默认项目空间。')
  }

  await ensureStorageDirectory(projectsRoot)
  try {
    await createStorageDirectory(projectPath)
  } catch (error) {
    const code = isObject(error) ? readStringScalar((error as Record<string, unknown>).code) : null
    if (code === 'EEXIST') throw new AppError('CONFLICT', '同名项目文件夹已存在。')
    throw new AppError('PLATFORM', '创建项目文件夹失败。', error)
  }
  return projectPath
}

export {
  captureSenderWindow,
  createProjectDirectory,
  getAccessibilityPermissionStatus,
  getMicrophonePermissionStatus,
  getScreenRecordingPermissionStatus,
  normalizeDesktopBrowserScreenshotRequest,
  openMicrophoneSettings,
  pickDirectory,
  pickVelarModArchive,
  relaunchDevelopmentApp,
  requestAccessibilityPermission,
  requestMicrophonePermission,
  requestScreenRecordingPermission,
  requestSystemNotificationPermission,
  withResolvedDesktopSession,
}
