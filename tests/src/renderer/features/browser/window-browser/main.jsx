import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { createRoot } from 'react-dom/client'

import { Result } from '@velaros-ai/velaros/core/result'

import { BrowserWindowPage } from '@/features/browser/BrowserWindowPage'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const sessionId = 'browser-window-test'
const calls = []
const external = []
const listeners = new Set()
const unhandled = []
const state = {
  site: null,
  url: '',
  title: '',
  visible: true,
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: null,
  viewport: null,
  zoomFactor: 1,
}
if (new URL(location.hash.slice(1), 'http://velaros.local').searchParams.has('panel')) {
  state.site = { url: 'https://example.com/docs', workspaceRoot: '/browser-site' }
  state.url = state.site.url
}
const script = {
  id: 'page-helper',
  name: '页面助手',
  description: '',
  version: '1.0.0',
  revision: 1,
  enabled: true,
  position: 0,
  match: ['https://example.com/*'],
  excludeMatch: [],
  runAt: 'document-idle',
  world: 'isolated',
  source: 'user',
  relativePath: 'scripts/page-helper.js',
  createdAt: 1,
  updatedAt: 1,
}
let scriptCode = 'document.title = "助手"'
let screenshotBytes
const clone = (value) => structuredClone(value)
const overview = () => ({
  browserContext: state.site,
  globalEnabled: true,
  scripts: [clone(script)],
  matchedScriptIds: [script.id],
})
const publish = (patch) => {
  Object.assign(state, patch)
  for (const listener of listeners) listener({ sessionId, state: clone(state) })
}
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))
window.open = (url) => {
  external.push(url)
  return null
}
window.browserWindowProof = {
  invoke(method, input) {
    calls.push({ method, input: clone(input) })
    let result
    switch (method) {
      case 'getSessionState':
        result = clone(state)
        break
      case 'showBrowserPanelWindow':
        result = undefined
        break
      case 'enterBrowserSite':
        publish({
          site: { url: input.url, workspaceRoot: '/browser-site' },
          url: input.url,
          title: 'Example',
        })
        result = clone(state)
        break
      case 'openBrowserHome':
        publish({ site: null, url: '', title: '', canGoBack: false, canGoForward: false })
        result = clone(state)
        break
      case 'setBrowserViewport':
        publish({ viewport: input.options })
        result = { ...input.options, url: state.url }
        break
      case 'setBrowserPageZoom':
        publish({
          zoomFactor:
            input.options.action === 'reset'
              ? 1
              : state.zoomFactor + (input.options.action === 'in' ? 0.25 : -0.25),
        })
        result = { url: state.url, zoomFactor: state.zoomFactor }
        break
      case 'navigateBrowserPage':
        result = { url: state.url }
        break
      case 'captureBrowserPageScreenshot': {
        const canvas = document.createElement('canvas')
        canvas.width = state.viewport.width
        canvas.height = state.viewport.height
        canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height)
        screenshotBytes = Uint8Array.from(
          atob(canvas.toDataURL('image/png').split(',')[1]),
          (char) => char.charCodeAt(0)
        )
        result = {
          path: '/browser-site/artifacts/screenshots/page.png',
          relativePath: 'artifacts/screenshots/page.png',
          width: canvas.width,
          height: canvas.height,
          bytes: screenshotBytes.byteLength,
          capturedAt: 1,
        }
        break
      }
      case 'readLocalAttachmentFile':
        result = { data: screenshotBytes, mediaType: 'image/png', filename: 'page.png' }
        break
      case 'manageBrowserUserScripts': {
        const request = input.request
        if (request.action === 'read')
          result = { overview: overview(), script: clone(script), code: scriptCode }
        else if (request.action === 'update') {
          const { code, ...patch } = request.patch
          Object.assign(script, patch)
          if (code !== undefined) scriptCode = code
          result = { overview: overview(), script: clone(script) }
        } else if (request.action === 'list' || request.action === 'run_now')
          result = { overview: overview() }
        else throw new Error(`Unexpected user script operation: ${request.action}`)
        break
      }
      case 'getBrowserWorkspaceArtifacts':
        result = {
          browserContext: state.site,
          artifacts: [
            {
              kind: 'file',
              path: '/browser-site/notes.md',
              relativePath: 'notes.md',
              name: 'notes.md',
              size: 30,
              modifiedAt: 1,
            },
          ],
        }
        break
      case 'readBrowserWorkspaceFile':
        result = {
          content: '本次浏览器保存的记录',
          truncated: false,
          totalChars: 12,
          returnedChars: 12,
        }
        break
      case 'openPath':
      case 'revealPath':
        result = undefined
        break
      default:
        throw new Error(`Unexpected browser fixture call: ${method}`)
    }
    return Result.ok(result)
  },
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  changeState: publish,
  snapshot: () => ({
    calls: clone(calls),
    state: clone(state),
    external: [...external],
    unhandled: [...unhandled],
  }),
}

createRoot(document.getElementById('root')).render(
  <I18nContext.Provider
    value={{
      locale: 'zh-CN',
      setLocale: async () => {},
      t: (key, params) => translateMessage('zh-CN', key, params),
    }}
  >
    <BrowserWindowPage />
  </I18nContext.Provider>
)
