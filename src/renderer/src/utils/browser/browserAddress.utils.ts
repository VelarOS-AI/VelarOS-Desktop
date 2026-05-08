const BrowserPlaceholderUrls = new Set(['about:blank', 'about:srcdoc'])
const BrowserInvalidUrlLiterals = new Set(['null', 'undefined'])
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

export function normalizeBrowserDisplayUrl(url: string | null | undefined): string | null {
  const value = url?.trim()
  if (!value || BrowserInvalidUrlLiterals.has(value.toLowerCase())) {
    return null
  }

  const normalizedValue = value.toLowerCase()
  if (BrowserPlaceholderUrls.has(normalizedValue) || normalizedValue.startsWith('chrome-error://')) {
    return null
  }

  return value
}

export function resolveBrowserAddressUrl(
  pageUrl: string | null | undefined,
  browserUrl: string | null | undefined
): string | null {
  return normalizeBrowserDisplayUrl(pageUrl) ?? normalizeBrowserDisplayUrl(browserUrl)
}

export function resolveBrowserNavigationInput(input: string | null | undefined): string | null {
  const value = normalizeBrowserDisplayUrl(input)
  if (!value) {
    return null
  }

  const candidate = getBrowserUrlCandidate(value)

  try {
    const parsedUrl = new URL(candidate)
    const supportedProtocol =
      parsedUrl.protocol === 'http:' ||
      parsedUrl.protocol === 'https:' ||
      parsedUrl.protocol === 'file:'

    return supportedProtocol ? parsedUrl.toString() : null
  } catch {
    return null
  }
}

export function getBrowserSiteKey(url: string | null | undefined): string | null {
  const displayUrl = normalizeBrowserDisplayUrl(url)
  if (!displayUrl) {
    return null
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
  } catch {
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

function getBrowserSiteHost(hostname: string): string | null {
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
  if (BrowserMultiPartPublicSuffixes.has(suffix) && labels.length >= 3) {
    return labels.slice(-3).join('.')
  }

  return labels.slice(-2).join('.')
}

export function areBrowserSiteUrlsEquivalent(
  leftUrl: string | null | undefined,
  rightUrl: string | null | undefined
): boolean {
  const leftKey = getBrowserSiteKey(leftUrl)
  const rightKey = getBrowserSiteKey(rightUrl)
  return !!leftKey && leftKey === rightKey
}

export function formatBrowserAddressLabel(
  url: string | null | undefined,
  fallback: string
): string {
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
  } catch {
    return displayUrl
  }
}

function formatFileAddressPath(url: URL): string | null {
  try {
    const pathname = decodeURIComponent(url.pathname)
    if (!pathname) {
      return null
    }

    return /^\/[a-z]:\//i.test(pathname) ? pathname.slice(1) : pathname
  } catch {
    return url.pathname || null
  }
}
