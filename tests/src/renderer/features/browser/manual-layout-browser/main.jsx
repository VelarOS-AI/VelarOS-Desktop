// 用途：真实浏览器工作台布局、工具栏、联动聊天和弹窗，仅控制网页执行与聊天内容边界。
import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { useEffect, useMemo, useRef } from 'react'
import { createRoot } from 'react-dom/client'

// 在页面打开前由测试运行器预热这些真实懒加载模块，避免依赖优化在交互中触发整页重载。
import '@/features/browser/chrome/BrowserHeaderControls'
import '@/features/browser/panels/BrowserLinkedChatPanels'
import '@/features/browser/workspace/BrowserWorkspaceStage'

import { GlobalMessageProvider } from '@/contexts/GlobalMessageContext'
import { ChatBrowserStageSurface } from '@/features/browser/ChatBrowserStageSurface'
import { useChatPageChromeState } from '@/features/browser/hooks/useChatPageChromeState'
import { ChatWorkspaceStageTopBarControlsId } from '@/features/chat/surfaces/chatTopBarControlsHost'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const proof = { calls: [], unhandled: [] }
window.browserLayoutProof = proof
window.addEventListener('unhandledrejection', (event) => proof.unhandled.push(String(event.reason)))

const i18n = {
  locale: 'zh-CN',
  setLocale: async () => {},
  t: (key, params) => translateMessage('zh-CN', key, params),
}

function ChatContent({ full = false }) {
  return (
    <section className="fixture-chat" aria-label={full ? '完整对话' : '联动对话内容'}>
      <p>请整理当前网页的主要内容。</p>
      <p>我会结合页面信息，为你整理重点与下一步建议。</p>
      <form onSubmit={(event) => event.preventDefault()}>
        <label>
          输入消息
          <textarea aria-label="输入消息" placeholder="继续讨论这个页面…" />
        </label>
      </form>
    </section>
  )
}

function Fixture() {
  const viewportRef = useRef(null)
  const webviewRef = useRef(null)
  const chrome = useChatPageChromeState({ isBrowserLayoutActive: true })
  const browserSurface = useMemo(() => {
    const browserContext = { url: 'https://example.com/', workspaceRoot: '/browser/fixture' }
    const record = async (...args) => proof.calls.push(args)
    return {
      browserContext,
      browserSiteUrls: [browserContext.url],
      webviewPartition: 'persist:manual-layout-proof',
      openBrowserHome: () => record('home'),
      openBrowserLink: (url) => record('open', url),
      selectBrowserSite: (url) => record('select', url),
      stage: {
        scopeId: 'manual-browser-layout',
        browserContext,
        viewportRef,
        webviewRef,
        addressUrl: browserContext.url,
        addressLabel: 'example.com',
        pageState: {
          url: browserContext.url,
          canGoBack: true,
          canGoForward: false,
          viewport: null,
        },
        browserViewMode: 'fullscreen',
        pageZoomFactor: 1,
        isCapturing: false,
        isNavigating: false,
        isPagePending: false,
        isSettingViewport: false,
        isZooming: false,
        isZoomOverlayVisible: false,
        navigate: (action, url) => record('navigate', action, url),
        captureScreenshot: () => record('capture'),
        setBrowserViewMode: (mode, viewport) => record('viewport', mode, viewport),
        setPageZoom: (value) => record('zoom', value),
        setViewport: (value) => record('resize', value),
        dismissScreenshotShutter: () => {},
        confirmCaptureFreeze: () => {},
      },
    }
  }, [])

  useEffect(() => {
    // Chromium 不提供 Electron 的网页容器，用固定页面内容代替外部网页；舞台及其布局仍是真实组件。
    const showPage = () => {
      const webview = webviewRef.current
      if (!webview || webview.dataset.fixturePage) return
      webview.dataset.fixturePage = 'true'
      const page = document.createElement('article')
      page.className = 'fixture-web-page'
      page.setAttribute('aria-label', '测试网页内容')
      page.innerHTML =
        '<span>示例站点</span><h1>让信息变成下一步行动</h1><p>这是用于核对工作台布局的固定网页内容。</p><p>浏览页面时，可以在右侧继续讨论，也可以将对话弹出为独立窗口。</p>'
      webview.replaceChildren(page)
    }
    const observer = new MutationObserver(showPage)
    observer.observe(document.getElementById('root'), { childList: true, subtree: true })
    showPage()
    return () => observer.disconnect()
  }, [])

  return (
    <div className="fixture-shell">
      <header className="fixture-topbar">
        <span>浏览器工作台</span>
        <div id={ChatWorkspaceStageTopBarControlsId} />
      </header>
      <div className="fixture-content">
        <ChatBrowserStageSurface
          browserSurface={browserSurface}
          isBrowserLayoutActive
          chatPane={<ChatContent />}
          fullChatPane={<ChatContent full />}
          chromeState={chrome}
          isWorkspaceMutating={false}
          sessionId="manual-browser-layout"
        />
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(
  <I18nContext.Provider value={i18n}>
    <GlobalMessageProvider>
      <Fixture />
    </GlobalMessageProvider>
  </I18nContext.Provider>
)
