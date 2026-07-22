import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowClockwiseIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowSquareOutIcon,
} from '@phosphor-icons/react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

/** 工作台调试用 webview 的持久 partition（与聊天浏览器隔离，登录态自成一份）。 */
const WorkbenchDebugWebviewPartition = 'persist:velaros-workbench-debug'

/** Electron `<webview>` 标签上我们用到的导航方法（dom-ready 后才可调用）。 */
type DebugWebviewElement = HTMLElement & {
  loadURL: (url: string) => Promise<void>
  getURL: () => string
  reload: () => void
  goBack: () => void
  goForward: () => void
  canGoBack: () => boolean
  canGoForward: () => boolean
}

interface WebviewNavigateEvent extends Event {
  url?: string
}

interface WebviewTitleEvent extends Event {
  title?: string
}

interface WebviewFailLoadEvent extends Event {
  errorCode?: number
  errorDescription?: string
  validatedURL?: string
  isMainFrame?: boolean
}

function normalizeDebugUrl(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ''
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || trimmed.startsWith('about:')) return trimmed

  return `http://${trimmed}`
}

interface WorkbenchWebviewDebugPanelProps {
  url: string
  /** webview 内部导航后回填地址/标题给上层选项卡。 */
  onNavigate?: (url: string, title?: string) => void
}

export function WorkbenchWebviewDebugPanel({
  url,
  onNavigate,
}: WorkbenchWebviewDebugPanelProps): ReactElement {
  const { t } = useWorkbenchI18n()
  const webviewRef = useRef<Nullable<DebugWebviewElement>>(null)
  const readyRef = useRef(false)
  const lastLoadedRef = useRef('')
  const onNavigateRef = useRef(onNavigate)
  onNavigateRef.current = onNavigate

  const [addressDraft, setAddressDraft] = useState(url)
  const [currentUrl, setCurrentUrl] = useState(url)
  const [canGoBack, setCanGoBack] = useState(false)
  const [canGoForward, setCanGoForward] = useState(false)
  // 加载失败（如 dev server 还没起 → ERR_CONNECTION_REFUSED）时展示可重试的覆盖层，
  // 而不是 Chromium 原生错误页。
  const [failedLoad, setFailedLoad] = useState<Nullable<{ url: string; description: string }>>(null)

  const loadUrl = useCallback((target: string): void => {
    const webview = webviewRef.current
    const normalized = normalizeDebugUrl(target)
    if (!webview || !readyRef.current || !normalized) return

    lastLoadedRef.current = normalized
    void webview.loadURL(normalized).catch(() => undefined)
  }, [])

  // 挂载后监听 webview 事件；dom-ready 才开始导航（此前调用 loadURL 会抛错）。
  useEffect(() => {
    const webview = webviewRef.current
    if (!webview) return

    const syncNavState = (): void => {
      try {
        setCanGoBack(webview.canGoBack())
        setCanGoForward(webview.canGoForward())
      } catch {
        // dom-ready 之前调用会抛错，忽略即可。
      }
    }

    const handleDomReady = (): void => {
      readyRef.current = true
      syncNavState()
      if (lastLoadedRef.current !== normalizeDebugUrl(url)) {
        loadUrl(url)
      }
    }

    const handleNavigate = (event: Event): void => {
      const nextUrl = (event as WebviewNavigateEvent).url
      if (!nextUrl || nextUrl === 'about:blank') {
        syncNavState()
        return
      }

      lastLoadedRef.current = nextUrl
      setCurrentUrl(nextUrl)
      setAddressDraft(nextUrl)
      syncNavState()
      onNavigateRef.current?.(nextUrl)
    }

    const handleTitle = (event: Event): void => {
      const title = (event as WebviewTitleEvent).title
      onNavigateRef.current?.(webview.getURL(), title)
    }

    const handleStartLoading = (): void => {
      setFailedLoad(null)
    }

    const handleFailLoad = (event: Event): void => {
      const failure = event as WebviewFailLoadEvent
      // 只关心主框架的真实失败；-3 是 ERR_ABORTED（导航被新导航打断），忽略。
      if (failure.isMainFrame === false || failure.errorCode === -3) return

      setFailedLoad({
        url: failure.validatedURL || webview.getURL() || lastLoadedRef.current,
        description: failure.errorDescription ?? '',
      })
      syncNavState()
    }

    webview.addEventListener('dom-ready', handleDomReady)
    webview.addEventListener('did-navigate', handleNavigate)
    webview.addEventListener('did-navigate-in-page', handleNavigate)
    webview.addEventListener('page-title-updated', handleTitle)
    webview.addEventListener('did-start-loading', handleStartLoading)
    webview.addEventListener('did-fail-load', handleFailLoad)

    return () => {
      webview.removeEventListener('dom-ready', handleDomReady)
      webview.removeEventListener('did-navigate', handleNavigate)
      webview.removeEventListener('did-navigate-in-page', handleNavigate)
      webview.removeEventListener('page-title-updated', handleTitle)
      webview.removeEventListener('did-start-loading', handleStartLoading)
      webview.removeEventListener('did-fail-load', handleFailLoad)
    }
    // 只在挂载时接线；url 变化由下方 effect 处理。
  }, [])

  // 外部（如点击运行台链接）改了 url → 导航过去。
  useEffect(() => {
    if (readyRef.current && normalizeDebugUrl(url) !== lastLoadedRef.current) {
      setAddressDraft(url)
      loadUrl(url)
    }
  }, [url, loadUrl])

  const handleReload = useCallback((): void => {
    if (readyRef.current) webviewRef.current?.reload()
  }, [])

  const handleRetry = useCallback((): void => {
    const target = failedLoad?.url || currentUrl || addressDraft
    setFailedLoad(null)
    loadUrl(target)
  }, [addressDraft, currentUrl, failedLoad, loadUrl])

  const handleBack = useCallback((): void => {
    if (readyRef.current && webviewRef.current?.canGoBack()) webviewRef.current.goBack()
  }, [])

  const handleForward = useCallback((): void => {
    if (readyRef.current && webviewRef.current?.canGoForward()) webviewRef.current.goForward()
  }, [])

  const handleOpenExternal = useCallback((): void => {
    const target = normalizeDebugUrl(currentUrl || addressDraft)
    if (target) window.open(target, '_blank', 'noopener,noreferrer')
  }, [addressDraft, currentUrl])

  return (
    <div className={styles.webviewDebugPanel}>
      <div className={styles.webviewDebugChrome}>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.webviewDebugChromeButton}
          label={t('workbench.debugBack')}
          title={t('workbench.debugBack')}
          disabled={!canGoBack}
          onClick={handleBack}
        >
          <ArrowLeftIcon size={15} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.webviewDebugChromeButton}
          label={t('workbench.debugForward')}
          title={t('workbench.debugForward')}
          disabled={!canGoForward}
          onClick={handleForward}
        >
          <ArrowRightIcon size={15} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.webviewDebugChromeButton}
          label={t('workbench.debugReload')}
          title={t('workbench.debugReload')}
          onClick={handleReload}
        >
          <ArrowClockwiseIcon size={15} />
        </IconButton>
        <form
          className={styles.webviewDebugAddressForm}
          onSubmit={(event) => {
            event.preventDefault()
            loadUrl(addressDraft)
          }}
        >
          <Input
            size="sm"
            variant="ghost"
            className={styles.webviewDebugAddressInput}
            value={addressDraft}
            spellCheck={false}
            aria-label={t('workbench.debugAddress')}
            placeholder={t('workbench.debugAddress')}
            onChange={(event) => setAddressDraft(event.target.value)}
          />
        </form>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.webviewDebugChromeButton}
          label={t('workbench.runOpenExternal')}
          title={t('workbench.runOpenExternal')}
          onClick={handleOpenExternal}
        >
          <ArrowSquareOutIcon size={15} />
        </IconButton>
      </div>
      <div className={styles.webviewDebugFrame}>
        <webview
          ref={(element) => {
            webviewRef.current = element as Nullable<DebugWebviewElement>
          }}
          partition={WorkbenchDebugWebviewPartition}
          src="about:blank"
          className={styles.webviewDebugView}
          data-failed={!!failedLoad}
        />
        {!!failedLoad && (
          <div className={styles.webviewDebugError} role="status" aria-live="polite">
            <div className={styles.webviewDebugErrorBody}>
              <span className={styles.webviewDebugErrorTitle}>
                {t('browser.pageUnavailable')}
              </span>
              <span className={styles.webviewDebugErrorUrl}>{failedLoad.url}</span>
              <span className={styles.webviewDebugErrorHint}>{t('workbench.debugLoadFailedHint')}</span>
              <IconButton
                variant="ghost"
                size="icon-sm"
                className={styles.webviewDebugRetryButton}
                label={t('browser.reload')}
                title={t('browser.reload')}
                onClick={handleRetry}
              >
                <ArrowClockwiseIcon size={16} />
              </IconButton>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
