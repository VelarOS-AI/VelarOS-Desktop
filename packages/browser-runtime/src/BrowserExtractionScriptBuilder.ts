/** 构造表格/列表结构化提取脚本。 */
class BrowserExtractionScriptBuilder {
  /** 从页面表格中提取 headers 和 rows。 */
  public buildTableExtractionScript(args: {
    selector?: string
    maxRows: number
    tableIndex: number
  }): string {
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

  /** 从列表、卡片、文章等节点中提取标题、链接和描述。 */
  public buildListExtractionScript(args: { selector?: string; maxItems: number }): string {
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

  /** 提取可见正文为 plain / markdown / html。 */
  public buildPageContentExtractionScript(args: {
    format: 'plain' | 'markdown' | 'html'
    selector?: string
    maxChars: number
  }): string {
    const payload = JSON.stringify(args)
    return `(() => {
      const payload = ${payload}
      const normalize = (v) => String(v || '').replace(/\\s+/g, ' ').trim()
      const pickRoot = () => {
        if (payload.selector) {
          const el = document.querySelector(payload.selector)
          return el || document.body
        }
        return document.querySelector('main, article, [role="main"], #content, .content, .article') || document.body
      }
      const root = pickRoot()
      if (!root) return { ok: false, format: payload.format, selector: payload.selector || null, content: '', truncated: false, url: location.href, capturedAt: Date.now() }
      const truncate = (text) => {
        const raw = String(text || '')
        return { content: raw.length > payload.maxChars ? raw.slice(0, payload.maxChars) : raw, truncated: raw.length > payload.maxChars }
      }
      if (payload.format === 'html') {
        const html = root instanceof Element ? root.outerHTML : String(root)
        const result = truncate(html)
        return { ok: true, format: 'html', selector: payload.selector || null, ...result, url: location.href, capturedAt: Date.now() }
      }
      if (payload.format === 'plain') {
        const text = root instanceof Element ? (root.innerText || root.textContent || '') : String(root)
        const result = truncate(text)
        return { ok: true, format: 'plain', selector: payload.selector || null, ...result, url: location.href, capturedAt: Date.now() }
      }
      const lines = []
      const walk = (node) => {
        if (!node) return
        if (node.nodeType === Node.TEXT_NODE) {
          const text = normalize(node.textContent)
          if (text) lines.push(text)
          return
        }
        if (!(node instanceof Element)) return
        const tag = node.tagName.toLowerCase()
        if (tag === 'script' || tag === 'style' || tag === 'noscript') return
        const style = getComputedStyle(node)
        if (style.display === 'none' || style.visibility === 'hidden') return
        if (/^h[1-6]$/.test(tag)) {
          const level = Number(tag.slice(1))
          const text = normalize(node.textContent)
          if (text) lines.push('#'.repeat(level) + ' ' + text, '')
          return
        }
        if (tag === 'a' && node instanceof HTMLAnchorElement && node.href) {
          const text = normalize(node.textContent) || node.href
          lines.push('[' + text + '](' + node.href + ')')
          return
        }
        if (tag === 'li') {
          lines.push('- ' + normalize(node.textContent))
          return
        }
        if (tag === 'p') {
          const text = normalize(node.textContent)
          if (text) lines.push(text, '')
          return
        }
        if (tag === 'br') {
          lines.push('')
          return
        }
        for (const child of Array.from(node.childNodes)) walk(child)
      }
      walk(root)
      const markdown = lines.join('\\n').replace(/\\n{3,}/g, '\\n\\n').trim()
      const result = truncate(markdown)
      return { ok: true, format: 'markdown', selector: payload.selector || null, ...result, url: location.href, capturedAt: Date.now() }
    })()`
  }

  /** 枚举页面链接、iframe 与媒体数量。 */
  public buildPageResourcesScript(args: { limit: number; includeIframes: boolean }): string {
    const payload = JSON.stringify(args)
    return `(() => {
      const payload = ${payload}
      const normalize = (v) => String(v || '').replace(/\\s+/g, ' ').trim()
      const links = Array.from(document.querySelectorAll('a[href]'))
        .slice(0, payload.limit)
        .map((node) => ({
          text: normalize(node.textContent || node.getAttribute('aria-label') || node.getAttribute('title')) || null,
          href: node.href,
        }))
        .filter((entry) => entry.href)
      const iframes = payload.includeIframes
        ? Array.from(document.querySelectorAll('iframe'))
            .slice(0, payload.limit)
            .map((node) => ({
              src: node.src || node.getAttribute('src'),
              title: node.getAttribute('title'),
              sandbox: node.getAttribute('sandbox'),
            }))
        : []
      const mediaCount =
        document.querySelectorAll('img, video, audio, picture source, a[href*=".pdf" i]').length
      const truncated = document.querySelectorAll('a[href]').length > payload.limit
      return { links, iframes, mediaCount, truncated, url: location.href, capturedAt: Date.now() }
    })()`
  }
}

export { BrowserExtractionScriptBuilder }
