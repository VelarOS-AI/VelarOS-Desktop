import type { AppLocale } from '@velaros/ipc/protocol'
import { BrowserWindow, type Display, globalShortcut, screen } from 'electron'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import type { PointerFeedback } from '../../application/runtime/BackgroundComputer'

import { computerOverlayPage, computerStatusPage, computerStatusText } from './computerOverlayPage'
import { tagVelarWindow } from './WindowIdentity'

const LoadTimeoutMs = 5000
const PaintTimeoutMs = 2200
const ExitDurationMs = 950
const Escape = 'Escape'
let dismissPrevious: (() => void) | undefined

/** 不激活窗口，不设置 cursor。仅在任务回执时绘制虚拟指针，不读取或装饰用户的光标。 */
export function showComputerOverlay(
  locale: AppLocale,
  stop: () => void,
  pause: (paused: boolean) => void
): {
  point(feedback: Nullable<PointerFeedback>, apps: readonly string[]): Promise<void>
  ready: Promise<void>
  close(): void
} {
  const platform = currentPlatform.getPlatform()
  if (
    platform === 'linux' &&
    (process.env.WAYLAND_DISPLAY ||
      process.env.XDG_SESSION_TYPE?.toLowerCase() === 'wayland' ||
      !process.env.DISPLAY)
  )
    throw new AppError(
      'UNAVAILABLE',
      'Desktop control requires an X11 session with a global Escape shortcut.'
    )
  dismissPrevious?.()
  if (!globalShortcut.register(Escape, stop))
    throw new AppError('UNAVAILABLE', 'Cannot reserve Escape for desktop control.')

  const panels: BrowserWindow[] = []
  const bars = new Map<number, BrowserWindow>()
  const windows = (): BrowserWindow[] => [...panels, ...bars.values()]
  const timers = new TimerScope({ name: 'ComputerOverlay' })
  let closed = false
  let visible = false
  let paused = false
  let statusText: string | undefined
  const destroy = (): void => {
    if (dismissPrevious === destroy) dismissPrevious = undefined
    timers.dispose()
    for (const panel of windows()) if (!panel.isDestroyed()) panel.destroy()
  }
  const interrupted = (): void => {
    if (!closed) stop()
  }
  const metrics = (_event: Electron.Event, _display: Display, changes: string[]): void => {
    if (changes.some((key) => key !== 'workArea')) interrupted()
  }
  const close = (): void => {
    if (closed) return
    closed = true
    globalShortcut.unregister(Escape)
    screen.off('display-added', interrupted)
    screen.off('display-removed', interrupted)
    screen.off('display-metrics-changed', metrics)
    if (!visible || statusText === undefined) return destroy()
    dismissPrevious = destroy
    timers.after(ExitDurationMs, destroy)
    for (const panel of windows()) {
      if (panel.isDestroyed()) continue
      panel.setIgnoreMouseEvents(true)
      void panel.webContents
        .executeJavaScript("document.body.className='finished'")
        .catch((error) => {
          Log.tag('ComputerOverlay').caught('结束提示绘制失败', error)
          destroy()
        })
    }
  }

  // 仅接受本地状态条页面的两个固定信号，无需开放 preload 或业务 IPC。
  const toggle = (requested: boolean): void => {
    if (closed || requested === paused) return
    paused = requested
    pause(paused)
    for (const panel of windows()) {
      if (panel.isDestroyed()) continue
      void panel.webContents
        .executeJavaScript(
          `document.body.classList.toggle('paused', ${paused}); if (document.querySelector('button')) document.title = ''; else document.querySelector('.viewport').hidden = true`
        )
        .catch(interrupted)
    }
  }

  // 原生拖动区域只能移动所属窗口，所以状态条不与穿透整屏的光效共用窗口。
  const open = async (display: Display, layer: 'effects' | 'status'): Promise<void> => {
    const status = layer === 'status'
    const area = display.workArea
    const panel = new BrowserWindow({
      ...(status ? { ...area, height: 64 } : display.bounds),
      show: false,
      title: status ? 'VelarOS' : 'VelarOS Computer Overlay',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      focusable: false,
      skipTaskbar: true,
      hasShadow: status,
      acceptFirstMouse: status,
      maximizable: false,
      minimizable: false,
      resizable: false,
      movable: status,
      fullscreenable: false,
      enableLargerThanScreen: true,
      roundedCorners: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: false,
        backgroundThrottling: false,
        partition: 'computer-overlay',
      },
    })
    if (status) bars.set(display.id, panel)
    else panels.push(panel)
    tagVelarWindow(panel, 'computer-overlay')
    if (!status) panel.setIgnoreMouseEvents(true)
    if (platform !== 'linux') panel.setContentProtection(true)
    panel.setAlwaysOnTop(true, 'screen-saver')
    if (platform !== 'win32')
      panel.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      })
    if (!status) panel.setBounds(display.bounds)
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    panel.webContents.on('will-navigate', (event) => event.preventDefault())
    panel.webContents.on('render-process-gone', interrupted)
    panel.on('closed', interrupted)
    panel.on('hide', interrupted)
    panel.on('unresponsive', interrupted)
    const html = status ? computerStatusPage(locale) : computerOverlayPage(locale)
    await panel.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    if (status && !closed) {
      panel.webContents.on('page-title-updated', (event, title) => {
        event.preventDefault()
        if (title === 'pause' || title === 'resume') toggle(title === 'pause')
      })
      await panel.webContents.executeJavaScript(
        "document.querySelector('button').addEventListener('click', () => { document.title = document.body.classList.contains('paused') ? 'resume' : 'pause' })"
      )
    }
  }

  // 被遮挡时仍标明后台目标。只读进程名，不把窗口标题或应用名拼入可执行代码。
  const updateStatus = async (label: string): Promise<void> => {
    if (statusText === label) return
    const first = statusText === undefined
    await Promise.all(
      [...bars.values()].map(async (bar) => {
        const bounds = bar.getBounds()
        const area = screen.getDisplayMatching(bounds).workArea
        const size: { width: number; height: number } = await bar.webContents.executeJavaScript(
          `(() => {
          const header = document.querySelector('header')
          header.style.maxWidth = '${area.width}px'
          header.querySelector('.label').textContent = ${JSON.stringify(label)}
          const rect = header.getBoundingClientRect()
          return {width:Math.ceil(rect.width),height:Math.ceil(rect.height)}
        })()`
        )
        if (closed) return
        const x = bounds.x + Math.round((bounds.width - size.width) / 2)
        bar.setBounds({
          ...size,
          x: Math.max(area.x, Math.min(x, area.x + area.width - size.width)),
          y: first ? area.y + 12 : bounds.y,
        })
        if (first) bar.showInactive()
        await bar.webContents.executeJavaScript(
          'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))'
        )
      })
    )
    statusText = label
  }

  const start = async (): Promise<void> => {
    screen.on('display-added', interrupted)
    screen.on('display-removed', interrupted)
    screen.on('display-metrics-changed', metrics)
    const displays = screen.getAllDisplays()
    if (!displays.length) throw new AppError('UNAVAILABLE', 'No display for desktop control.')
    const timeout = timers.after(LoadTimeoutMs, interrupted)
    await Promise.all(
      displays.flatMap((display) => [open(display, 'effects'), open(display, 'status')])
    )
    if (closed) return
    for (const panel of panels) panel.showInactive()
    // loadURL 完成不代表系统已合成窗口；跨过首次绘制才允许 helper 触发输入。
    await Promise.all(
      panels.map((panel) =>
        panel.webContents.executeJavaScript(
          'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))'
        )
      )
    )
    if (closed) return
    timeout.cancel()
    visible = true
  }
  // 只在落点所在屏幕的可见矩形中短暂绘制。换窗和遮挡时清除上一帧，不跨窗插值。
  const point = async (
    feedback: Nullable<PointerFeedback>,
    apps: readonly string[]
  ): Promise<void> => {
    const label = computerStatusText(locale, apps)
    if (closed || !visible || (!feedback && !apps.length && statusText === label)) return
    const expired = Promise.withResolvers<void>()
    const watchdog = timers.after(PaintTimeoutMs, () => {
      interrupted()
      expired.resolve()
    })
    try {
      const paint = Promise.all([
        updateStatus(label),
        ...panels.map(async (panel) => {
          if (panel.isDestroyed()) return
          const state = feedback && localPointer(feedback, panel.getBounds(), platform === 'darwin')
          await panel.webContents.executeJavaScript(`(async () => {
            const state = ${JSON.stringify(state)}
            const box = document.querySelector('.viewport')
            box.hidden = true
            if (state) {
              const { left, top, width, height, x, y, pressed } = state
              Object.assign(box.style, { left:left+'px', top:top+'px', width:width+'px', height:height+'px' })
              const cursor = box.querySelector('.pointer')
              cursor.style.transform = 'translate('+x+'px,'+y+'px)'
              cursor.classList.toggle('pressed', pressed)
              const flip = width - x < 28 && x > width / 2
              const up = height - y < 28 && y > height / 2
              cursor.querySelector('svg').style.transform = 'scale('+(flip?-1:1)+','+(up?-1:1)+')'
              void box.offsetWidth
              box.hidden = false
            }
            await new Promise(resolve => requestAnimationFrame(() => resolve(true)))
          })()`)
        }),
      ])
      await Promise.race([paint, expired.promise])
    } catch (error) {
      if (closed) return
      Log.tag('ComputerOverlay').caught('虚拟光标渲染失败', error)
      interrupted()
    } finally {
      watchdog.cancel()
    }
  }
  return { ready: start(), close, point }
}

// 物理坐标只在绘制时换算。按落点所在屏幕的缩放裁切，避免跨屏两角使用不同缩放。
function localPointer(
  feedback: PointerFeedback,
  panel: Electron.Rectangle,
  logical: boolean
): Nullable<{
  left: number
  top: number
  width: number
  height: number
  x: number
  y: number
  pressed: boolean
}> {
  const { x, y, clip, pressed } = feedback
  if (!clip) return null
  const tip = logical ? { x, y } : screen.screenToDipPoint({ x, y })
  const px = tip.x - panel.x
  const py = tip.y - panel.y
  if (px < 0 || py < 0 || px >= panel.width || py >= panel.height) return null
  const scale = logical ? 1 : screen.getDisplayNearestPoint(tip).scaleFactor
  const left = Math.max(0, px - Math.floor((x - clip.x) / scale))
  const top = Math.max(0, py - Math.floor((y - clip.y) / scale))
  const right = Math.min(panel.width, px + Math.floor((clip.x + clip.width - x) / scale))
  const bottom = Math.min(panel.height, py + Math.floor((clip.y + clip.height - y) / scale))
  if (right <= px || bottom <= py) return null
  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
    x: px - left,
    y: py - top,
    pressed,
  }
}
