/** 构造页面结构检查脚本。 */
class BrowserInspectionScriptBuilder {
  /** 提取页面标题、正文、标题、链接、动作和表单字段。 */
  public buildInspectionScript(args: {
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
}

export { BrowserInspectionScriptBuilder }
