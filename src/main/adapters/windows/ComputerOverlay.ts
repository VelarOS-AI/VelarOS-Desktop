import type { AppLocale } from '@velaros/ipc/protocol'
import { BrowserWindow, type Display, globalShortcut, screen } from 'electron'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import type { PointerFeedback } from '../../application/runtime/BackgroundComputer'

import { computerOverlayPage, computerStatusPage } from './computerOverlayPage'
import { tagVelarWindow } from './WindowIdentity'

const LoadTimeoutMs = 5000
const TravelTimeoutMs = 2200
const ExitDurationMs = 950
const Escape = 'Escape'
let dismissPrevious: (() => void) | undefined

/** 不激活窗口，不设置 cursor。仅在任务回执时绘制虚拟指针，不读取或装饰用户的光标。 */
export function showComputerOverlay(
  locale: AppLocale,
  stop: () => void
): {
  point(feedback: PointerFeedback): Promise<void>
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
    if (!visible) return destroy()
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

  // 原生拖动区域只能移动所属窗口，所以状态条不与穿透整屏的光效共用窗口。
  const open = async (display: Display, layer: 'effects' | 'status'): Promise<void> => {
    const status = layer === 'status'
    const area = display.workArea
    const panel = new BrowserWindow({
      ...(status ? { ...area, height: 64 } : display.bounds),
      show: false,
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
    if (!status || closed) return
    const size: { width: number; height: number } = await panel.webContents.executeJavaScript(
      "(() => {const rect = document.querySelector('header').getBoundingClientRect(); return {width:Math.ceil(rect.width),height:Math.ceil(rect.height)}})()"
    )
    if (closed) return
    panel.setBounds({
      ...size,
      x: area.x + Math.round((area.width - size.width) / 2),
      y: area.y + 12,
    })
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
    for (const panel of windows()) panel.showInactive()
    // loadURL 完成不代表系统已合成窗口；跨过首次绘制才允许 helper 触发输入。
    await Promise.all(
      windows().map((panel) =>
        panel.webContents.executeJavaScript(
          'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))'
        )
      )
    )
    if (closed) return
    timeout.cancel()
    visible = true
  }
  // 全部显示器共享同一条全局轨迹，只让各自的窗口裁切；跨屏时不隐藏再重新出现。
  let last: Electron.Point | undefined
  const point = async ({ x, y, covered, pressed }: PointerFeedback): Promise<void> => {
    if (closed || !visible) return
    const primary = screen.getPrimaryDisplay()
    const bar = bars.get(primary.id)!
    if (bar.isDestroyed()) return
    const bounds = bar.getBounds()
    const area = screen.getDisplayMatching(bounds).workArea
    const below = bounds.y + bounds.height + 8
    const dock = {
      x: Math.round(bounds.x + bounds.width / 2),
      y: below + 28 <= area.y + area.height ? below : bounds.y - 32,
    }
    const from = last ?? dock
    // UIA 和 X11 返回物理像素；每个显示器的缩放和负原点由 Electron 处理。仅绘制时转换。
    const to = covered ? dock : platform === 'darwin' ? { x, y } : screen.screenToDipPoint({ x, y })
    const dx = to.x - from.x
    const dy = to.y - from.y
    const distance = Math.hypot(dx, dy)
    const duration = distance ? Math.round(Math.min(720, 145 + Math.sqrt(distance) * 11)) : 0
    const bend = Math.min(0.075, 48 / Math.max(1, distance))
    const expired = Promise.withResolvers<void>()
    const watchdog = timers.after(TravelTimeoutMs, () => {
      interrupted()
      expired.resolve()
    })
    try {
      const animation = Promise.all(
        panels.map(async (panel) => {
          if (panel.isDestroyed()) return
          const bounds = panel.getBounds()
          const state = JSON.stringify({
            x: from.x - bounds.x,
            y: from.y - bounds.y,
            dx,
            dy,
            bend,
            duration,
            pressed,
          })
          await panel.webContents.executeJavaScript(`(async () => {
          const {x,y,dx,dy,bend,duration,pressed} = ${state}
          const cursor = document.querySelector('.pointer')
          const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
          const travel = reduce ? Math.min(duration,160) : duration
          const at = t => {
            const arc = reduce ? 0 : 4*t*(1-t)*bend
            return 'translate3d('+(x+dx*t-dy*arc)+'px,'+(y+dy*t+dx*arc)+'px,0)'
          }
          cursor.hidden = false
          cursor.classList.remove('pressed','resting')
          cursor.style.transform = at(0)
          void cursor.offsetWidth
          if (travel) {
            const frames = Array.from({length:25}, (_,i) => ({transform:at(i/24)}))
            const config = {duration:travel,easing:'cubic-bezier(.35,.05,.2,1)'}
            if (!reduce) document.querySelectorAll('.trail').forEach((dot,i) => {
              const alpha = .44-i*.11
              dot.animate(frames.map((frame,k) => ({...frame,opacity:alpha*Math.sin(Math.PI*k/24)})),
                {...config,delay:14*(i+1)})
            })
            await cursor.animate(frames,config).finished
          }
          cursor.style.transform = at(1)
          const arrow = cursor.querySelector('svg')
          const flip = x+dx > innerWidth-arrow.width.baseVal.value && x+dx < innerWidth
          const up = y+dy > innerHeight-arrow.height.baseVal.value && y+dy < innerHeight
          arrow.style.transform = 'scale('+(flip?-1:1)+','+(up?-1:1)+')'
          cursor.classList.toggle('pressed',pressed)
          cursor.classList.add('resting')
          await new Promise(resolve => requestAnimationFrame(() => resolve(true)))
        })()`)
        })
      )
      await Promise.race([animation, expired.promise])
      last = to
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
