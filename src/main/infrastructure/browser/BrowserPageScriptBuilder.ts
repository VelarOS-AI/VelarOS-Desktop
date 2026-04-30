import type {
  BrowserElementQueryOptions,
  BrowserEvaluateScriptOptions,
  BrowserPageScrollOptions,
  BrowserPageStorageOptions,
  BrowserTargetActionOptions,
  BrowserWaitForSelectorOptions,
} from '@shared/types'

class BrowserPageScriptBuilder {
  buildInspectionScript(args: {
    includeHtml: boolean
    maxTextChars: number
    maxHtmlChars: number
    maxElements: number
  }): string {
    return `(() => {
      const normalize = (value) => String(value || '').replace(/\\s+/g, ' ').trim()
      const escapeCss = (value) => {
        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value))
        return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&')
      }
      const truncate = (value, max) => {
        const text = String(value || '')
        return {
          value: text.length > max ? text.slice(0, max) : text,
          truncated: text.length > max,
        }
      }
      const buildCssPath = (node) => {
        if (!(node instanceof Element)) return null
        const id = node.getAttribute('id')
        if (id) return '#' + escapeCss(id)
        for (const attr of ['data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) return node.tagName.toLowerCase() + '[' + attr + '="' + value.replace(/"/g, '\\\\"') + '"]'
        }
        const name = node.getAttribute('name')
        if (name) return node.tagName.toLowerCase() + '[name="' + name.replace(/"/g, '\\\\"') + '"]'
        const ariaLabel = node.getAttribute('aria-label')
        if (ariaLabel) return node.tagName.toLowerCase() + '[aria-label="' + ariaLabel.replace(/"/g, '\\\\"') + '"]'
        const href = node instanceof HTMLAnchorElement ? node.getAttribute('href') : null
        if (href) return 'a[href="' + href.replace(/"/g, '\\\\"') + '"]'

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
      const buildTarget = (node, role, text) => {
        if (!(node instanceof Element)) return null
        const attributes = {}
        // A3: 补充 placeholder / title / aria-label，让模型精准定位表单字段和按钮
        for (const attr of ['id', 'name', 'type', 'href', 'aria-label', 'placeholder', 'title', 'data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) attributes[attr] = value
        }
        return {
          css: buildCssPath(node),
          role,
          text: text || null,
          name: node.getAttribute('name') || null,
          attributes,
        }
      }
      const inferFormFieldRole = (node) => {
        const tagName = node.tagName.toLowerCase()
        if (tagName === 'select') return 'combobox'
        if (node instanceof HTMLInputElement) {
          const type = normalize(node.type).toLowerCase()
          if (type === 'checkbox') return 'checkbox'
          if (type === 'radio') return 'radio'
        }
        return 'textbox'
      }
      const textResult = truncate(document.body?.innerText || '', ${args.maxTextChars})
      const htmlResult = truncate(document.documentElement?.outerHTML || '', ${args.maxHtmlChars})
      const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6'))
        .slice(0, 40)
        .map((node) => ({
          level: Number(node.tagName.slice(1)),
          text: normalize(node.textContent),
        }))
        .filter((entry) => entry.text)
      const links = Array.from(document.querySelectorAll('a[href]'))
        .slice(0, 80)
        .map((node) => {
          const text = normalize(node.textContent || node.getAttribute('aria-label') || node.getAttribute('title'))
          return {
            text,
            href: node.href,
            target: buildTarget(node, 'link', text),
          }
        })
        .filter((entry) => entry.href)
      // A2: 可见性检测 — 过滤 display:none / visibility:hidden / disabled 元素
      const isVisible = (el) => {
        if (!el || !(el instanceof Element)) return false
        if (el.hasAttribute('disabled')) return false
        const style = window.getComputedStyle(el)
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
        // offsetParent 为 null 说明元素或其父元素被隐藏（position:fixed 例外，单独保留）
        if (el.offsetParent === null && style.position !== 'fixed') return false
        return true
      }
      // A1: 权重排序 — 核心交互元素优先，减少无关 a 标签占用 maxElements 配额
      const ACTION_WEIGHT = { button: 10, submit: 10, reset: 8, input: 7, select: 7, textarea: 6, link: 2 }
      const actionNodes = Array.from(
        document.querySelectorAll('button, input[type="button"], input[type="submit"], input[type="reset"], [role="button"], a[href]')
      )
        .filter(isVisible)
        .map((node) => {
          const tagName = node.tagName.toLowerCase()
          const inputType = node instanceof HTMLInputElement ? normalize(node.type) : ''
          const role =
            tagName === 'a'
              ? 'link'
              : inputType === 'submit'
                ? 'submit'
                : inputType === 'reset'
                  ? 'reset'
                  : 'button'
          const text = normalize(
            node.textContent
            || node.getAttribute('aria-label')
            || node.getAttribute('title')
            || (node instanceof HTMLInputElement ? node.value : '')
          )
          return {
            text,
            role,
            _weight: ACTION_WEIGHT[role] ?? 2,
            target: buildTarget(node, role, text),
          }
        })
        .filter((entry) => entry.text)
        .sort((a, b) => b._weight - a._weight)
        .slice(0, ${args.maxElements})
        .map(({ _weight: _w, ...entry }) => entry)
      // A2: formFields 同样过滤不可见/禁用元素，避免隐藏字段干扰模型理解
      const formFields = Array.from(document.querySelectorAll('input, textarea, select'))
        .filter((node) => {
          const t = (node instanceof HTMLInputElement ? node.type : '').toLowerCase()
          // hidden type 字段保留（有些表单依赖 hidden 字段传值），但 display:none 的不要
          if (t === 'hidden') return false
          return isVisible(node)
        })
        .slice(0, 60)
        .map((node) => {
          const element = node
          const fieldId = element.getAttribute('id')
          const labelText = fieldId
            ? normalize(document.querySelector('label[for="' + escapeCss(fieldId) + '"]')?.textContent)
            : ''
          const ariaLabel = normalize(element.getAttribute('aria-label'))
          const placeholder = normalize(element.getAttribute('placeholder'))
          const name = normalize(element.getAttribute('name'))
          const type = normalize(element.getAttribute('type') || node.tagName.toLowerCase())
          return {
            label: labelText || ariaLabel || placeholder || name || type,
            type: type || 'field',
            name: name || null,
            placeholder: placeholder || null,
            required: element.hasAttribute('required') || element.getAttribute('aria-required') === 'true',
            target: buildTarget(element, inferFormFieldRole(element), labelText || ariaLabel || placeholder || name || type),
          }
        })
        .filter((entry) => entry.label)
      const metaDescription = document.querySelector('meta[name="description"]')?.getAttribute('content') || null
      return {
        url: location.href,
        title: document.title || '',
        metaDescription,
        text: textResult.value,
        textTruncated: textResult.truncated,
        ${args.includeHtml ? 'html: htmlResult.value, htmlTruncated: htmlResult.truncated,' : ''}
        headings,
        links,
        actions: actionNodes,
        formFields,
        capturedAt: Date.now(),
      }
    })()`
  }

  buildTargetActionScript(options: BrowserTargetActionOptions): string {
    const payload = JSON.stringify({
      action: options.action,
      target: options.target,
      value: options.value ?? '',
    })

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
        } else if ('value' in element) {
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

  buildScrollScript(options: BrowserPageScrollOptions): string {
    const payload = JSON.stringify({
      direction: options.direction ?? 'down',
      amount: this.clampInteger(options.amount, 1, 5000, 600),
      x: this.clampInteger(options.x, -10000, 10000, 0),
      y: this.clampInteger(options.y, -10000, 10000, 0),
      hasExplicitX: typeof options.x === 'number',
      hasExplicitY: typeof options.y === 'number',
    })

    return `(() => {
      const payload = ${payload}
      const page = document.scrollingElement || document.documentElement || document.body
      const getState = () => {
        const maxScrollX = Math.max(0, (page?.scrollWidth || 0) - window.innerWidth)
        const maxScrollY = Math.max(0, (page?.scrollHeight || 0) - window.innerHeight)
        return {
          url: location.href,
          scrollX: Math.round(window.scrollX || page?.scrollLeft || 0),
          scrollY: Math.round(window.scrollY || page?.scrollTop || 0),
          maxScrollX: Math.round(maxScrollX),
          maxScrollY: Math.round(maxScrollY),
          viewportWidth: Math.round(window.innerWidth),
          viewportHeight: Math.round(window.innerHeight),
          capturedAt: Date.now(),
        }
      }

      if (!page) return getState()

      const amount = Number(payload.amount) || 600
      let left = payload.hasExplicitX ? Number(payload.x) || 0 : 0
      let top = payload.hasExplicitY ? Number(payload.y) || 0 : 0

      if (!payload.hasExplicitX && !payload.hasExplicitY) {
        if (payload.direction === 'up') top = -amount
        else if (payload.direction === 'left') left = -amount
        else if (payload.direction === 'right') left = amount
        else if (payload.direction === 'top') window.scrollTo({ top: 0, left: window.scrollX, behavior: 'auto' })
        else if (payload.direction === 'bottom') window.scrollTo({ top: page.scrollHeight, left: window.scrollX, behavior: 'auto' })
        else top = amount
      }

      if (left || top) {
        window.scrollBy({ left, top, behavior: 'auto' })
      }

      return getState()
    })()`
  }

  buildElementQueryScript(options: BrowserElementQueryOptions): string {
    const defaultAttributes = [
      'id',
      'class',
      'name',
      'type',
      'href',
      'role',
      'aria-label',
      'data-testid',
      'data-test',
      'data-qa',
      'placeholder',
    ]
    const payload = JSON.stringify({
      selector: options.selector,
      attributes: (options.attributes?.length ? options.attributes : defaultAttributes).slice(0, 20),
      includeHtml: options.includeHtml === true,
      limit: this.clampInteger(options.limit, 1, 100, 50),
      maxTextChars: this.clampInteger(options.maxTextChars, 1, 20000, 2000),
      maxHtmlChars: this.clampInteger(options.maxHtmlChars, 1, 50000, 5000),
    })

    return `(() => {
      const payload = ${payload}
      const normalize = (value) => String(value || '').replace(/\\s+/g, ' ').trim()
      const escapeCss = (value) => {
        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value))
        return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&')
      }
      const truncate = (value, max) => {
        const text = String(value || '')
        return {
          value: text.length > max ? text.slice(0, max) : text,
          truncated: text.length > max,
        }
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
        const ariaLabel = node.getAttribute('aria-label')
        if (ariaLabel) return node.tagName.toLowerCase() + '[aria-label="' + quoteAttr(ariaLabel) + '"]'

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
      const buildTarget = (node, text) => {
        if (!(node instanceof Element)) return null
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

      let nodes = []
      try {
        nodes = Array.from(document.querySelectorAll(payload.selector))
      } catch (error) {
        return {
          url: location.href,
          selector: payload.selector,
          selectorError: error instanceof Error ? error.message : String(error),
          count: 0,
          limit: payload.limit,
          elements: [],
          capturedAt: Date.now(),
        }
      }

      const elements = nodes.slice(0, payload.limit).map((node, index) => {
        const textResult = truncate(normalize(node.textContent), payload.maxTextChars)
        const htmlResult = truncate(node.outerHTML || '', payload.maxHtmlChars)
        const attributes = {}
        for (const attr of payload.attributes) {
          const value = node.getAttribute(attr)
          if (value !== null) attributes[attr] = value
        }

        return {
          index,
          tagName: node.tagName.toLowerCase(),
          text: textResult.value,
          textTruncated: textResult.truncated,
          ...(payload.includeHtml ? { html: htmlResult.value, htmlTruncated: htmlResult.truncated } : {}),
          attributes,
          href: node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement ? node.href : null,
          value: 'value' in node ? String(node.value ?? '') : null,
          checked: node instanceof HTMLInputElement && ['checkbox', 'radio'].includes(node.type.toLowerCase()) ? node.checked : null,
          visible: isVisible(node),
          target: buildTarget(node, textResult.value),
        }
      })

      return {
        url: location.href,
        selector: payload.selector,
        selectorError: null,
        count: nodes.length,
        limit: payload.limit,
        elements,
        capturedAt: Date.now(),
      }
    })()`
  }

  buildWaitForSelectorScript(options: BrowserWaitForSelectorOptions): string {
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

  buildPageStorageScript(options: BrowserPageStorageOptions): string {
    const payload = JSON.stringify({
      includeLocalStorage: options.includeLocalStorage !== false,
      includeSessionStorage: options.includeSessionStorage !== false,
      includeCookies: options.includeCookies === true,
      limit: this.clampInteger(options.limit, 1, 300, 100),
      maxValueChars: this.clampInteger(options.maxValueChars, 1, 50_000, 4_000),
    })

    return `(() => {
      const payload = ${payload}
      const truncate = (value) => {
        const text = String(value || '')
        return {
          value: text.length > payload.maxValueChars ? text.slice(0, payload.maxValueChars) : text,
          valueTruncated: text.length > payload.maxValueChars,
        }
      }
      const readStorage = (storage) => {
        const entries = []
        try {
          for (let index = 0; index < storage.length && entries.length < payload.limit; index += 1) {
            const name = storage.key(index)
            if (!name) continue
            entries.push({
              name,
              ...truncate(storage.getItem(name) || ''),
            })
          }
        } catch (error) {
          entries.push({
            name: '__error__',
            ...truncate(error instanceof Error ? error.message : String(error)),
          })
        }
        return entries
      }
      const readCookies = () => {
        if (!document.cookie) return []
        return document.cookie
          .split(';')
          .map((entry) => entry.trim())
          .filter(Boolean)
          .slice(0, payload.limit)
          .map((entry) => {
            const separator = entry.indexOf('=')
            const name = separator >= 0 ? entry.slice(0, separator) : entry
            const value = separator >= 0 ? entry.slice(separator + 1) : ''
            return {
              name,
              ...truncate(value),
            }
          })
      }

      return {
        url: location.href,
        ...(payload.includeLocalStorage ? { localStorage: readStorage(window.localStorage) } : {}),
        ...(payload.includeSessionStorage ? { sessionStorage: readStorage(window.sessionStorage) } : {}),
        ...(payload.includeCookies ? { cookies: readCookies() } : {}),
        capturedAt: Date.now(),
      }
    })()`
  }

  buildEvaluateScript(options: BrowserEvaluateScriptOptions): string {
    const payload = JSON.stringify({
      script: options.script,
      mode: options.mode ?? 'expression',
      timeoutMs: this.clampInteger(options.timeoutMs, 1, 30_000, 5_000),
      maxResultChars: this.clampInteger(options.maxResultChars, 1, 200_000, 20_000),
    })

    return `(() => {
      const payload = ${payload}
      const startedAt = Date.now()
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
      const truncateText = (value, max) => {
        const text = String(value || '')
        return {
          text: text.length > max ? text.slice(0, max) : text,
          truncated: text.length > max,
        }
      }
      const describeElement = (node) => {
        if (!(node instanceof Element)) return null
        const attributes = {}
        for (const attr of ['id', 'class', 'name', 'type', 'href', 'role', 'aria-label', 'data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) attributes[attr] = value
        }
        return {
          nodeType: 'Element',
          tagName: node.tagName.toLowerCase(),
          text: String(node.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 500),
          attributes,
        }
      }
      const simplify = (value, depth = 0, seen = new WeakSet()) => {
        if (value === null || value === undefined) return value
        const type = typeof value
        if (type === 'string' || type === 'number' || type === 'boolean') return value
        if (type === 'bigint' || type === 'symbol' || type === 'function') return String(value)
        if (value instanceof Error) {
          return {
            name: value.name,
            message: value.message,
            stack: value.stack || null,
          }
        }
        if (value instanceof Element) return describeElement(value)
        if (value instanceof Node) {
          return {
            nodeType: value.nodeType,
            nodeName: value.nodeName,
            text: String(value.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 500),
          }
        }
        if (depth >= 4) return Object.prototype.toString.call(value)
        if (type === 'object') {
          if (seen.has(value)) return '[Circular]'
          seen.add(value)
          if (Array.isArray(value)) {
            return value.slice(0, 100).map((item) => simplify(item, depth + 1, seen))
          }
          const output = {}
          for (const key of Object.keys(value).slice(0, 100)) {
            try {
              output[key] = simplify(value[key], depth + 1, seen)
            } catch (error) {
              output[key] = error instanceof Error ? error.message : String(error)
            }
          }
          return output
        }
        return String(value)
      }
      const serialize = (value) => {
        const simplified = simplify(value)
        let resultText
        try {
          resultText = JSON.stringify(simplified, null, 2)
        } catch {
          resultText = String(simplified)
        }
        if (resultText === undefined) resultText = 'undefined'
        const truncated = truncateText(resultText, payload.maxResultChars)
        return {
          result: truncated.truncated ? null : simplified,
          resultText: truncated.text,
          resultTruncated: truncated.truncated,
        }
      }
      const run = async () => {
        const source = payload.mode === 'function-body'
          ? payload.script
          : 'return (' + payload.script + ')'
        const fn = new AsyncFunction(source)
        return Promise.race([
          fn.call(window),
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error('browser evaluate timeout after ' + payload.timeoutMs + 'ms')), payload.timeoutMs)
          }),
        ])
      }

      return run()
        .then((value) => {
          const serialized = serialize(value)
          return {
            url: location.href,
            ok: true,
            mode: payload.mode,
            ...serialized,
            error: null,
            durationMs: Date.now() - startedAt,
            capturedAt: Date.now(),
          }
        })
        .catch((error) => {
          const err = error instanceof Error ? error : new Error(String(error))
          const stack = truncateText(err.stack || '', 8000)
          return {
            url: location.href,
            ok: false,
            mode: payload.mode,
            result: null,
            resultText: '',
            resultTruncated: false,
            error: {
              name: err.name || 'Error',
              message: err.message,
              stack: stack.text || null,
            },
            durationMs: Date.now() - startedAt,
            capturedAt: Date.now(),
          }
        })
    })()`
  }

  /** D1: 表格提取脚本 — 返回 headers + rows 结构，支持 CSS selector 定位目标表格 */
  buildTableExtractionScript(args: { selector?: string; maxRows: number; tableIndex: number }): string {
    const payload = JSON.stringify(args)
    return `(() => {
      const payload = ${payload}
      const normalize = (v) => String(v || '').replace(/\\s+/g, ' ').trim()
      let tables
      if (payload.selector) {
        const el = document.querySelector(payload.selector)
        tables = el ? [el] : []
      } else {
        tables = Array.from(document.querySelectorAll('table'))
      }
      const target = tables[payload.tableIndex] || tables[0]
      if (!target) return { ok: false, error: 'no table found', tables: tables.length, selector: payload.selector || null, headers: [], rows: [], capturedAt: Date.now() }
      const allRows = Array.from(target.querySelectorAll('tr'))
      const headers = []
      let dataRowStart = 0
      const firstRow = allRows[0]
      if (firstRow) {
        const cells = Array.from(firstRow.querySelectorAll('th, td'))
        if (cells.some((c) => c.tagName === 'TH')) {
          headers.push(...cells.map((c) => normalize(c.textContent)))
          dataRowStart = 1
        }
      }
      const rows = allRows.slice(dataRowStart, dataRowStart + payload.maxRows).map((tr) =>
        Array.from(tr.querySelectorAll('td, th')).map((c) => normalize(c.textContent))
      ).filter((r) => r.some(Boolean))
      return { ok: true, error: null, tables: tables.length, tableIndex: payload.tableIndex, selector: payload.selector || null, headers, rows, rowCount: rows.length, capturedAt: Date.now(), url: location.href }
    })()`
  }

  /** D2: 列表提取脚本 — 提取列表项（标题 + 链接 + 描述），支持 CSS selector */
  buildListExtractionScript(args: { selector?: string; maxItems: number }): string {
    const payload = JSON.stringify(args)
    return `(() => {
      const payload = ${payload}
      const normalize = (v) => String(v || '').replace(/\\s+/g, ' ').trim()
      let items = []
      const selector = payload.selector || 'ul > li, ol > li, [role="list"] > [role="listitem"], article, .item, .card, .result, .entry'
      const nodes = Array.from(document.querySelectorAll(selector)).slice(0, payload.maxItems)
      items = nodes.map((node) => {
        const link = node.querySelector('a[href]')
        const heading = node.querySelector('h1,h2,h3,h4,h5,h6')
        const desc = node.querySelector('p, [class*="desc"], [class*="summary"], [class*="excerpt"]')
        const title = normalize(heading?.textContent || link?.textContent || node.getAttribute('aria-label') || '')
        const href = link ? link.href : null
        const description = normalize(desc?.textContent || '')
        const text = normalize(node.textContent || '')
        return { title: title || text.slice(0, 120), href, description: description || null }
      }).filter((item) => item.title)
      return { ok: true, selector, items, itemCount: items.length, capturedAt: Date.now(), url: location.href }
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

export { BrowserPageScriptBuilder }
