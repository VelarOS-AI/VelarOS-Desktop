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
}

export { BrowserExtractionScriptBuilder }
