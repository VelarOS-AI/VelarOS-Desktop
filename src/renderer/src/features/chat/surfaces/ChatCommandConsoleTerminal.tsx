import { type ReactElement, useEffect, useRef } from 'react'

import { isNotNull } from '@velaros-ai/velaros/core'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

import type { ChatCommandConsoleTask } from './ChatCommandConsoleState'
import {
  acquireConsoleTerminal,
  focusConsoleTerminal,
  mountConsoleTerminal,
  setConsoleTerminalInput,
  unmountConsoleTerminal,
} from './consoleTerminals'
import { buildConsoleTerminalTheme, readConsoleTerminalFontFamily } from './consoleTerminalTheme'

import styles from '@/styles/features/chat/ChatCommandConsole.module.css'

interface ChatCommandConsoleTerminalProps {
  sessionId: string
  task: ChatCommandConsoleTask
  /** 每次变化都把键盘焦点给这个终端。 */
  focusRequest: number
}

/**
 * 一条控制台任务的终端视图。xterm 实例在 `consoleTerminals` 的表里，这里只负责挂载、量尺寸、跟主题与聚焦；
 * 卸载只摘 DOM。命令台是 `window.open` 出来的子窗：尺寸观察、动画帧、主题变量都用子窗自己的，
 * 主窗口被遮住时它的动画帧会停，不能借用。
 */
export function ChatCommandConsoleTerminal({
  sessionId,
  task,
  focusRequest,
}: ChatCommandConsoleTerminalProps): ReactElement {
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const containerRef = useRef<HTMLDivElement>(null)
  const channel = task.channel ?? 'pipe'
  const acceptsKeys = task.status === 'running' && task.acceptsInput

  useEffect(() => {
    const container = containerRef.current
    if (!container) return undefined

    const view = container.ownerDocument.defaultView ?? window
    const instance = acquireConsoleTerminal({
      sessionId,
      taskId: task.taskId,
      channel,
      fontFamily: readConsoleTerminalFontFamily(container),
      notices: {
        dropped: (count) => tLatest.current('commandConsole.outputDropped', { count }),
        unavailable: tLatest.current('commandConsole.outputUnavailable'),
      },
      onOpenLink: (url) => window.open(url, '_blank', 'noopener,noreferrer'),
      onInputRejected: (result) => {
        messageLatest.current.open({
          title: tLatest.current(
            result.status === 'running'
              ? 'commandConsole.inputPending'
              : 'commandConsole.inputClosed'
          ),
          description: result.message,
          tone: 'warning',
        })
      },
      onInputError: (error) => {
        messageLatest.current.error({
          title: tLatest.current('commandConsole.commandFailed'),
          description: translateAppErrorMessage(locale, error),
        })
      },
    })
    mountConsoleTerminal(task.taskId, container)
    instance.terminal.options.theme = buildConsoleTerminalTheme(container)

    let frame: Nullable<number> = null
    const scheduleFit = (): void => {
      if (isNotNull(frame)) return
      frame = view.requestAnimationFrame(() => {
        frame = null
        if (container.clientWidth > 0 && container.clientHeight > 0) instance.fit.fit()
      })
    }
    const sizeObserver = new view.ResizeObserver(scheduleFit)
    sizeObserver.observe(container)
    scheduleFit()
    // 主窗口换了主题会同步到子窗的根元素上，跟着重算配色。
    const themeObserver = new view.MutationObserver(() => {
      instance.terminal.options.theme = buildConsoleTerminalTheme(container)
    })
    themeObserver.observe(container.ownerDocument.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    })

    return () => {
      sizeObserver.disconnect()
      themeObserver.disconnect()
      if (isNotNull(frame)) view.cancelAnimationFrame(frame)
      unmountConsoleTerminal(task.taskId)
    }
  }, [channel, locale, messageLatest, sessionId, tLatest, task.taskId])

  useEffect(() => {
    setConsoleTerminalInput(task.taskId, acceptsKeys)
  }, [acceptsKeys, task.taskId])

  useEffect(() => {
    focusConsoleTerminal(task.taskId)
  }, [focusRequest, task.taskId])

  return <div ref={containerRef} className={styles.terminalHost} data-channel={channel} />
}
