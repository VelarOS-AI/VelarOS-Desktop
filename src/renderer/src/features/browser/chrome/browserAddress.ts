import { Log } from '@velaros-ai/velaros/core'

/** 地址栏闲置时展示站点，编辑时仍使用完整地址。 */
export function formatBrowserAddressLabel(url: string): string {
  if (!url || !URL.canParse(url)) return url
  const parsed = new URL(url)
  if (parsed.protocol !== 'file:') return parsed.host || parsed.href
  try {
    const pathname = decodeURIComponent(parsed.pathname)
    return /^\/[a-z]:\//i.test(pathname) ? pathname.slice(1) : pathname
  } catch (error) {
    Log.tag('BrowserAddress').debug('文件地址无法解码，保留原始路径', { error, url })
    return parsed.pathname
  }
}
