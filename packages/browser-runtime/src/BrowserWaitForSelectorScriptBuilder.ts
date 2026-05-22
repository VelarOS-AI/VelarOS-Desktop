import { buildBrowserInlineInferenceToolkitSnippet } from './browserInlineInferenceToolkit'
import type { BrowserWaitForSelectorOptions } from './types'

/** 构造等待 selector 出现/可见的页面脚本。 */
class BrowserWaitForSelectorScriptBuilder {
  /** 监听 DOM 变化等待 selector，命中后返回目标描述，超时也返回最终状态。 */
  public buildWaitForSelectorScript(options: BrowserWaitForSelectorOptions): string {
    const payload = JSON.stringify({
      selector: options.selector,
      visible: !!options.visible,
      timeoutMs: this.clampInteger(options.timeoutMs, 1, 60_000, 5_000),
    })

    return `(() => {
      const payload = ${payload}
      const startedAt = Date.now()
      ${buildBrowserInlineInferenceToolkitSnippet(false)}
      const buildTarget = (node) => {
        if (!(node instanceof Element)) return null
        const text = normalize(node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || node.getAttribute('value'))
        const attributes = {}
        for (const attr of ['id', 'name', 'type', 'href', 'aria-label', 'data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) attributes[attr] = value
        }
        return {
          css: buildCssPath(node),
          role: inferRole(node),
          text: text || null,
          name: node.getAttribute('name') || null,
          attributes,
        }
      }
      const inspect = () => {
        let nodes = []
        try {
          nodes = Array.from(document.querySelectorAll(payload.selector))
        } catch {
          nodes = []
        }
        const firstVisible = nodes.find((node) => isVisible(node)) || null
        const first = payload.visible ? firstVisible : nodes[0] || null
        const visible = !!firstVisible
        return {
          matched: payload.visible ? visible : nodes.length > 0,
          visible,
          count: nodes.length,
          target: first ? buildTarget(first) : null,
        }
      }
      const finish = (state) => ({
        url: location.href,
        selector: payload.selector,
        matched: state.matched,
        visible: state.visible,
        count: state.count,
        elapsedMs: Date.now() - startedAt,
        target: state.target,
        capturedAt: Date.now(),
      })
      const initial = inspect()
      if (initial.matched) return finish(initial)

      return new Promise((resolve) => {
        let settled = false
        let timeout = null
        let observer = null
        const finishOnce = (state) => {
          if (settled) return
          settled = true
          observer?.disconnect()
          if (timeout) clearTimeout(timeout)
          resolve(finish(state))
        }
        const check = () => {
          const state = inspect()
          if (state.matched) {
            finishOnce(state)
          }
        }
        observer = new MutationObserver(check)
        observer.observe(document.documentElement || document, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true,
        })
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', check, { once: true })
        }
        timeout = setTimeout(
          () => finishOnce(inspect()),
          Math.max(0, startedAt + payload.timeoutMs - Date.now())
        )
        check()
      })
    })()`
  }

  private clampInteger(
    value: number | undefined,
    min: number,
    max: number,
    fallback: number
  ): number {
    if (!Number.isFinite(value)) {
      return fallback
    }

    return Math.min(Math.max(Math.round(value as number), min), max)
  }
}

export { BrowserWaitForSelectorScriptBuilder }
