const BrowserPlaceholderUrls = new Set(['about:blank', 'about:srcdoc'])
const BrowserInvalidUrlLiterals = new Set(['null', 'undefined'])
const BrowserExplicitSchemePattern = /^[a-z][a-z0-9+.-]*:\/\//i
const BrowserLocalAddressPattern = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)(?::|\/|$)/i
const log = globalThis.Log != null ? globalThis.Log.tag('browser-address-utils') : null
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

/** 规范化缺失或不支持的浏览器地址；渲染层用 undefined 表示缺失。 */
export function normalizeBrowserDisplayUrl(url?: LooseOptional<string>): LooseOptional<string> {
  const value = url?.trim()
  if (!value || BrowserInvalidUrlLiterals.has(value.toLowerCase())) {
    return undefined
  }

  const normalizedValue = value.toLowerCase()
  if (BrowserPlaceholderUrls.has(normalizedValue) || normalizedValue.startsWith('chrome-error://')) {
    return undefined
  }

  return value
}

export function resolveBrowserAddressUrl(
  pageUrl?: LooseOptional<string>,
  browserUrl?: LooseOptional<string>
): LooseOptional<string> {
  return normalizeBrowserDisplayUrl(pageUrl) ?? normalizeBrowserDisplayUrl(browserUrl)
}

export function resolveBrowserNavigationInput(input?: LooseOptional<string>): LooseOptional<string> {
  const value = normalizeBrowserDisplayUrl(input)
  if (!value) {
    return undefined
  }

  const candidate = getBrowserUrlCandidate(value)

  try {
    const parsedUrl = new URL(candidate)
    const supportedProtocol =
      parsedUrl.protocol === 'http:' ||
      parsedUrl.protocol === 'https:' ||
      parsedUrl.protocol === 'file:'

    return supportedProtocol ? parsedUrl.toString() : undefined
  } catch (error) {
    log?.debug('解析浏览器导航输入失败', { input, candidate, error })
    return undefined
  }
}

export function getBrowserSiteKey(url?: LooseOptional<string>): LooseOptional<string> {
  const displayUrl = normalizeBrowserDisplayUrl(url)
  if (!displayUrl) {
    return undefined
  }

  const candidate = getBrowserUrlCandidate(displayUrl)

  try {
    const parsedUrl = new URL(candidate)
    if (isLocalBrowserUrl(parsedUrl)) {
      return `local://${parsedUrl.host.toLowerCase()}`
    }

    const siteHost = getBrowserSiteHost(parsedUrl.hostname)
    return siteHost
      ? `site://${siteHost}${parsedUrl.port ? `:${parsedUrl.port}` : ''}`
      : parsedUrl
          .toString()
          .replace(/[?#].*$/, '')
          .toLowerCase()
  } catch (error) {
    log?.debug('构建浏览器站点键失败', { url, candidate, error })
    return displayUrl.toLowerCase()
  }
}

function getBrowserUrlCandidate(value: string): string {
  if (BrowserExplicitSchemePattern.test(value)) {
    return value
  }

  return `${BrowserLocalAddressPattern.test(value) ? 'http' : 'https'}://${value}`
}

function isLocalBrowserUrl(url: URL): boolean {
  return (
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '::1' ||
    url.hostname === '[::1]'
  )
}

function getBrowserSiteHost(hostname: string): string | undefined {
  const host = hostname.toLowerCase().replace(/^www\./, '')
  if (!host) {
    return undefined
  }

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return host
  }

  const labels = host.split('.').filter((value) => !!value)
  if (labels.length <= 2) {
    return host
  }

  const suffix = labels.slice(-2).join('.')
  if (BrowserMultiPartPublicSuffixes.has(suffix) && labels.length >= 3) {
    return labels.slice(-3).join('.')
  }

  return labels.slice(-2).join('.')
}

export function areBrowserSiteUrlsEquivalent(leftUrl?: LooseOptional<string>, rightUrl?: LooseOptional<string>): boolean {
  const leftKey = getBrowserSiteKey(leftUrl)
  const rightKey = getBrowserSiteKey(rightUrl)
  return !!leftKey && leftKey === rightKey
}

export function formatBrowserAddressLabel(url: LooseOptional<string>, fallback: string): string {
  const displayUrl = normalizeBrowserDisplayUrl(url)
  if (!displayUrl) {
    return fallback
  }

  try {
    const parsedUrl = new URL(displayUrl)
    if (parsedUrl.protocol === 'file:') {
      return formatFileAddressPath(parsedUrl) || parsedUrl.href || fallback
    }
    if (parsedUrl.host) {
      return parsedUrl.host
    }
    if (parsedUrl.origin && parsedUrl.origin !== 'null') {
      return parsedUrl.origin
    }

    return parsedUrl.href || fallback
  } catch (error) {
    log?.debug('格式化浏览器显示地址失败', { url, displayUrl, error })
    return displayUrl
  }
}

function formatFileAddressPath(url: URL): string | undefined {
  try {
    const pathname = decodeURIComponent(url.pathname)
    if (!pathname) {
      return undefined
    }

    return /^\/[a-z]:\//i.test(pathname) ? pathname.slice(1) : pathname
  } catch (error) {
    log?.debug('解码文件浏览器地址路径失败', { path: url.pathname, error })
    return url.pathname || undefined
  }
}
