import {
  type CSSProperties,
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import { ArrowLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowLeft'
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight'
import {
  BrowserSessionToolbarHeight,
  type DesktopBrowserPageCaptureFreezeEvent,
  type DesktopBrowserSessionState,
} from '@velaros/ipc'

import type { BrowserPageNavigationOptions } from '@velaros-ai/capabilities/browser/contracts'
import { Log } from '@velaros-ai/velaros/core'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/browser/BrowserWindowPage.module.css'

const log = Log.tag('BrowserWindowPage')

/** 独立窗口只装配浏览器控件，不恢复聊天或运行主应用启动流程。 */
export function BrowserWindowPage(): ReactElement {
  const { t } = useI18n()
  const sessionId = new URL(
    globalThis.location.hash.slice(1),
    'http://velaros.local'
  ).searchParams.get('sessionId')!
  const [state, setState] = useState<Nullable<DesktopBrowserSessionState>>(null)
  const [address, setAddress] = useState('')
  const [error, setError] = useState<Nullable<string>>(null)
  const [freeze, setFreeze] = useState<Nullable<DesktopBrowserPageCaptureFreezeEvent>>(null)

  const applyState = useCallback(
    (next: DesktopBrowserSessionState): void => {
      setState(next)
      setAddress(next.site?.url ?? '')
      setError(next.error)
      document.title = next.title
        ? `${next.title} · ${t('browser.windowTitle')}`
        : t('browser.windowTitle')
    },
    [t]
  )

  useEffect(() => {
    let active = true
    const refresh = (): void => {
      void rendererIpc.browser
        .getSessionState(sessionId)
        .then((result) => {
          if (!active) return
          if (result.ok) applyState(result.data)
          else setError(t('browser.windowReadFailed'))
        })
        .catch((error: unknown) => {
          log.caught('Failed to read browser window state', error)
          if (active) setError(t('browser.windowReadFailed'))
        })
    }
    const releaseSite = rendererIpc.browser.onBrowserSiteChanged((event) => {
      if (event.sessionId === sessionId) applyState(event.state)
    })
    const releaseFreeze = rendererIpc.browser.onBrowserPageCaptureFreeze((event) => {
      if (event.sessionId === sessionId) setFreeze(event.frame ? event : null)
    })
    window.addEventListener('focus', refresh)
    refresh()
    return () => {
      active = false
      releaseSite()
      releaseFreeze()
      window.removeEventListener('focus', refresh)
    }
  }, [applyState, sessionId, t])

  const navigate = async (options: BrowserPageNavigationOptions): Promise<void> => {
    setError(null)
    try {
      const result = await rendererIpc.browser.navigateBrowserPage(sessionId, options)
      if (!result.ok) setError(t('browser.windowNavigateFailed'))
    } catch (error) {
      log.caught('Failed to navigate browser page', error)
      setError(t('browser.windowNavigateFailed'))
    }
  }
  const openAddress = async (): Promise<void> => {
    if (!address.trim()) return
    setError(null)
    try {
      const result = await rendererIpc.browser.enterBrowserSite(sessionId, address)
      if (result.ok) applyState(result.data)
      else setError(t('browser.windowOpenFailed'))
    } catch (error) {
      log.caught('Failed to open browser address', error)
      setError(t('browser.windowOpenFailed'))
    }
  }

  return (
    <main
      className={styles.page}
      style={{ '--browser-toolbar-height': `${BrowserSessionToolbarHeight}px` } as CSSProperties}
    >
      <form
        className={styles.toolbar}
        onSubmit={(event) => {
          event.preventDefault()
          void openAddress()
        }}
      >
        <button
          type="button"
          title={t('browser.windowBack')}
          aria-label={t('browser.windowBack')}
          disabled={!state?.canGoBack}
          onClick={() => void navigate({ action: 'back' })}
        >
          <ArrowLeftIcon size={18} />
        </button>
        <button
          type="button"
          title={t('browser.windowForward')}
          aria-label={t('browser.windowForward')}
          disabled={!state?.canGoForward}
          onClick={() => void navigate({ action: 'forward' })}
        >
          <ArrowRightIcon size={18} />
        </button>
        <button
          type="button"
          title={t('browser.windowReload')}
          aria-label={t('browser.windowReload')}
          disabled={!state?.site}
          onClick={() => void navigate({ action: 'reload' })}
        >
          <ArrowClockwiseIcon size={17} className={state?.loading ? styles.loading : undefined} />
        </button>
        <input
          aria-label={t('browser.windowAddressLabel')}
          placeholder={t('browser.windowAddressPlaceholder')}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
        <button type="submit" className={styles.openButton}>
          {t('browser.windowOpen')}
        </button>
        {error && (
          <span className={styles.error} role="alert" title={error}>
            {error}
          </span>
        )}
      </form>
      {freeze?.frame && <CaptureFreeze key={freeze.freezeId} freeze={freeze} />}
    </main>
  )
}

function CaptureFreeze({ freeze }: { freeze: DesktopBrowserPageCaptureFreezeEvent }): ReactElement {
  const imageRef = useRef<HTMLImageElement>(null)
  const timers = useTimerScope('BrowserWindowCaptureFreeze')
  useEffect(() => {
    let active = true
    const image = imageRef.current!
    void image
      .decode()
      .catch((error: unknown) => {
        log.caught('Failed to decode browser capture cover', error)
      })
      .then(() => {
        if (!active) return
        timers.nextFrame(() =>
          timers.nextFrame(() => {
            if (active)
              void rendererIpc.browser
                .confirmBrowserPageCaptureFrozen(freeze.freezeId)
                .catch((error: unknown) => {
                  log.caught('Failed to confirm browser capture cover', error)
                })
          })
        )
      })
    return () => {
      active = false
    }
  }, [freeze.freezeId, timers])
  return (
    <img
      ref={imageRef}
      className={styles.freeze}
      src={freeze.frame!.dataUrl}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  )
}
