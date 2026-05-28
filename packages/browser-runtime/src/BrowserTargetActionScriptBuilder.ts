import type { BrowserTargetActionOptions } from './types'

/** 构造点击/填充目标元素的页面脚本。 */
class BrowserTargetActionScriptBuilder {
  /** 根据 target 的 css/属性/文本线索定位元素并执行 click 或 fill。 */
  public buildTargetActionScript(options: BrowserTargetActionOptions): string {
    const payload = JSON.stringify({
      action: options.action,
      target: options.target,
      value: options.value ?? '',
    })

    // target 来自 inspect/query/wait 返回的结构，脚本会按 selector -> 属性 -> 文本顺序兜底定位。
    return `(() => {
      const payload = ${payload}
      const normalize = (value) => String(value || '').replace(/\\s+/g, ' ').trim()
      const escapeCss = (value) => {
        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value))
        return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&')
      }
      const quoteAttr = (value) => String(value).replace(/"/g, '\\\\"')
      const tryQuery = (selector) => {
        if (!selector) return null
        try {
          return document.querySelector(selector)
        } catch {
          return null
        }
      }
      const addAttributeSelector = (selectors, tagName, attr, value) => {
        if (!value) return
        selectors.push((tagName || '') + '[' + attr + '="' + quoteAttr(value) + '"]')
      }
      const target = payload.target || {}
      const attributes = target.attributes || {}
      const selectors = []
      if (target.css) selectors.push(target.css)
      if (attributes.id) selectors.push('#' + escapeCss(attributes.id))
      addAttributeSelector(selectors, '', 'data-testid', attributes['data-testid'])
      addAttributeSelector(selectors, '', 'data-test', attributes['data-test'])
      addAttributeSelector(selectors, '', 'data-qa', attributes['data-qa'])
      addAttributeSelector(selectors, '', 'name', attributes.name || target.name)
      addAttributeSelector(selectors, '', 'aria-label', attributes['aria-label'])
      addAttributeSelector(selectors, 'a', 'href', attributes.href)

      let element = null
      let matchedSelector = null
      for (const selector of selectors) {
        element = tryQuery(selector)
        if (element) {
          matchedSelector = selector
          break
        }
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
      const elementText = (node) => normalize(
        node.textContent
        || node.getAttribute('aria-label')
        || node.getAttribute('title')
        || node.getAttribute('placeholder')
        || node.getAttribute('value')
      )

      if (!element) {
        const targetRole = normalize(target.role)
        const targetText = normalize(target.text)
        const targetName = normalize(target.name || attributes.name)
        const candidates = Array.from(document.querySelectorAll(
          'button,input,textarea,select,a[href],[role="button"],[role="link"]'
        ))
        element = candidates.find((node) => {
          const role = inferRole(node)
          const roleMatches =
            !targetRole
            || role === targetRole
            || (targetRole === 'textbox' && role === 'textbox')
            || (targetRole === 'button' && role === 'submit')
          if (!roleMatches) return false
          if (targetName && normalize(node.getAttribute('name')) === targetName) return true
          if (!targetText) return false
          const text = elementText(node)
          return text === targetText || text.includes(targetText)
        }) || null
      }

      if (!element) {
        return {
          action: payload.action,
          url: location.href,
          matched: false,
          selector: matchedSelector,
          text: null,
          capturedAt: Date.now(),
        }
      }

      const visibleText = elementText(element)
      element.scrollIntoView({ block: 'center', inline: 'center' })

      if (payload.action === 'fill') {
        const value = String(payload.value || '')
        if (element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type.toLowerCase())) {
          const normalizedValue = value.trim().toLowerCase()
          element.focus()
          element.checked = ['true', '1', 'yes', 'y', 'on', 'checked'].includes(normalizedValue)
          element.dispatchEvent(new Event('input', { bubbles: true }))
          element.dispatchEvent(new Event('change', { bubbles: true }))
        } else if (element instanceof HTMLSelectElement) {
          element.focus()
          const optionByText = Array.from(element.options).find((option) => normalize(option.textContent) === value)
          element.value = optionByText?.value ?? value
          element.dispatchEvent(new Event('input', { bubbles: true }))
          element.dispatchEvent(new Event('change', { bubbles: true }))
        } else if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
          element.focus()
          element.value = value
          element.dispatchEvent(new Event('input', { bubbles: true }))
          element.dispatchEvent(new Event('change', { bubbles: true }))
        } else if (element.isContentEditable) {
          element.focus()
          element.textContent = value
          element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }))
        } else {
          return {
            action: payload.action,
            url: location.href,
            matched: false,
            selector: matchedSelector || target.css || null,
            text: visibleText || null,
            capturedAt: Date.now(),
          }
        }
      } else {
        element.click()
      }

      return {
        action: payload.action,
        url: location.href,
        matched: true,
        selector: matchedSelector || target.css || null,
        text: visibleText || null,
        capturedAt: Date.now(),
      }
    })()`
  }
}

export { BrowserTargetActionScriptBuilder }
