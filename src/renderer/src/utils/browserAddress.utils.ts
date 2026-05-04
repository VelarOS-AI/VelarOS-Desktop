const BrowserPlaceholderUrls = new Set(['about:blank', 'about:srcdoc'])
const BrowserInvalidUrlLiterals = new Set(['null', 'undefined'])

export function normalizeBrowserDisplayUrl(url: string | null | undefined): string | null {
  const value = url?.trim()
  if (!value || BrowserInvalidUrlLiterals.has(value.toLowerCase())) {
    return null
  }

  if (BrowserPlaceholderUrls.has(value.toLowerCase())) {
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

  const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
  const candidate = hasExplicitScheme ? value : `https://${value}`

  try {
    const parsedUrl = new URL(candidate)
    return parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:'
      ? parsedUrl.toString()
      : null
  } catch {
    return null
  }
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
