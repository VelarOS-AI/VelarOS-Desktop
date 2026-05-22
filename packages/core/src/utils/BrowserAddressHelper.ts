const BrowserExplicitSchemePattern = /^[a-z][a-z0-9+.-]*:\/\//i
const BrowserLocalAddressPattern = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)(?::|\/|$)/i
const BrowserMultiPartPublicSuffixes = new Set([
  'co.uk',
  'com.au',
  'com.cn',
  'com.hk',
  'com.sg',
  'co.jp',
  'net.cn',
  'org.cn',
])

/** 给浏览器地址补齐可解析的默认协议。 */
export function getBrowserUrlCandidate(value: string): string {
  if (BrowserExplicitSchemePattern.test(value)) {
    return value
  }

  return `${BrowserLocalAddressPattern.test(value) ? 'http' : 'https'}://${value}`
}

/** 判断 URL 是否指向本机浏览器目标。 */
export function isLocalBrowserUrl(url: URL): boolean {
  return (
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '::1' ||
    url.hostname === '[::1]'
  )
}

/** 从 hostname 中提取站点级 host，尽量处理常见二级公共后缀。 */
export function getBrowserSiteHost(hostname: string): Nullable<string> {
  const host = hostname.toLowerCase().replace(/^www\./, '')
  if (!host) {
    return null
  }

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return host
  }

  const labels = host.split('.').filter(Boolean)
  if (labels.length <= 2) {
    return host
  }

  const suffix = labels.slice(-2).join('.')
  return BrowserMultiPartPublicSuffixes.has(suffix) ? labels.slice(-3).join('.') : suffix
}
