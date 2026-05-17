import type { BrowserWaitForSelectorOptions } from './types'

/** 构造等待 selector 出现/可见的页面脚本。 */
class BrowserWaitForSelectorScriptBuilder {
  /** 轮询 selector，命中后返回目标描述，超时也返回最终状态。 */
  public buildWaitForSelectorScript(options: BrowserWaitForSelectorOptions): string {
    const payload = JSON.stringify({
      selector: options.selector,
      visible: options.visible === true,
      timeoutMs: this.clampInteger(options.timeoutMs, 1, 60_000, 5_000),
    })

    return `(() => {
      const payload = ${payload}
      const startedAt = Date.now()
      const normalize = (value) => String(value || '').replace(/\\s+/g, ' ').trim()
      const escapeCss = (value) => {
        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value))
        return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&')
      }
      const quoteAttr = (value) => String(value).replace(/"/g, '\\\\"')
      const buildCssPath = (node) => {
        if (!(node instanceof Element)) return null
        const id = node.getAttribute('id')
        if (id) return '#' + escapeCss(id)
        for (const attr of ['data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) return node.tagName.toLowerCase() + '[' + attr + '="' + quoteAttr(value) + '"]'
        }
        const name = node.getAttribute('name')
        if (name) return node.tagName.toLowerCase() + '[name="' + quoteAttr(name) + '"]'
        const parts = []
        let current = node
        while (current && current instanceof Element && parts.length < 4) {
          const parent = current.parentElement
          const tagName = current.tagName.toLowerCase()
          if (!parent) {
            parts.unshift(tagName)
            break
          }
          const siblings = Array.from(parent.children).filter((child) => child.tagName === current.tagName)
          const index = siblings.indexOf(current) + 1
          parts.unshift(siblings.length > 1 ? tagName + ':nth-of-type(' + index + ')' : tagName)
          current = parent
        }
        return parts.join(' > ') || null
      }
      const inferRole = (node) => {
        const explicitRole = normalize(node.getAttribute('role'))
        if (explicitRole) return explicitRole
        const tagName = node.tagName.toLowerCase()
        if (tagName === 'a') return 'link'
        if (tagName === 'button') return 'button'
        if (tagName === 'select') return 'combobox'
        if (tagName === 'textarea') return 'textbox'
        if (tagName === 'input') {
          const type = normalize(node.getAttribute('type')).toLowerCase()
          if (type === 'submit') return 'submit'
          if (type === 'button') return 'button'
          if (type === 'checkbox') return 'checkbox'
          if (type === 'radio') return 'radio'
          return 'textbox'
        }
        return null
      }
      const isVisible = (node) => {
        if (!(node instanceof Element)) return false
        const style = window.getComputedStyle(node)
        const rect = node.getBoundingClientRect()
        return style.display !== 'none'
          && style.visibility !== 'hidden'
          && style.opacity !== '0'
          && rect.width > 0
          && rect.height > 0
      }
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
        const deadline = startedAt + payload.timeoutMs
        const timer = setInterval(() => {
          const state = inspect()
          if (state.matched || Date.now() >= deadline) {
            clearInterval(timer)
            resolve(finish(state))
          }
        }, 100)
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
