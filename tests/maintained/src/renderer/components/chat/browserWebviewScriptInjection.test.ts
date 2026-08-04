import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { BrowserWebviewElement } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/browser/browserPageStage.shared'
import { injectBrowserWebviewScript } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/browser/browserWebviewScriptInjection'

class FakeBrowserWebview extends EventTarget {
  isPageLoading = true
  executeCount = 0
  readonly activeListeners = new Map<string, number>()
  readonly maxListeners = new Map<string, number>()

  override addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean
  ): void {
    const active = (this.activeListeners.get(type) ?? 0) + 1
    this.activeListeners.set(type, active)
    this.maxListeners.set(type, Math.max(active, this.maxListeners.get(type) ?? 0))
    super.addEventListener(type, callback, options)
  }

  override removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean
  ): void {
    this.activeListeners.set(type, Math.max(0, (this.activeListeners.get(type) ?? 0) - 1))
    super.removeEventListener(type, callback, options)
  }

  isLoading(): boolean {
    return this.isPageLoading
  }

  async executeJavaScript(code: string): Promise<string> {
    this.executeCount += 1
    return code
  }
}

function asBrowserWebview(webview: FakeBrowserWebview): BrowserWebviewElement {
  return webview as unknown as BrowserWebviewElement
}

void test('coalesces repeated lifecycle injections behind one loading listener', async () => {
  const webview = new FakeBrowserWebview()
  const pending = Array.from({ length: 24 }, () =>
    injectBrowserWebviewScript(asBrowserWebview(webview), 'zoom-bridge', 'install()', true)
  )

  await Promise.resolve()
  assert.equal(webview.executeCount, 0)
  assert.equal(webview.maxListeners.get('did-stop-loading'), 1)

  webview.isPageLoading = false
  webview.dispatchEvent(new Event('did-stop-loading'))

  assert.deepEqual(await Promise.all(pending), Array.from({ length: 24 }, () => 'install()'))
  assert.equal(webview.executeCount, 1)
  assert.equal(webview.activeListeners.get('did-stop-loading'), 0)
  assert.equal(webview.activeListeners.get('did-fail-load'), 0)
})

void test('serializes different injection kinds per webview', async () => {
  const webview = new FakeBrowserWebview()
  webview.isPageLoading = false

  const first = injectBrowserWebviewScript(asBrowserWebview(webview), 'first', 'first()')
  const second = injectBrowserWebviewScript(asBrowserWebview(webview), 'second', 'second()')

  assert.deepEqual(await Promise.all([first, second]), ['first()', 'second()'])
  assert.equal(webview.executeCount, 2)
})
