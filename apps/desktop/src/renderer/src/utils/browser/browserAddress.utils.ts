import { Log } from '@velaros-ai/core'
import type { BrowserSearchEngineId } from '@velaros-ai/core/types'
import {
  getBrowserSiteHost,
  getBrowserUrlCandidate,
  isLocalBrowserUrl,
  resolveBrowserNavigationInput as resolveCoreBrowserNavigationInput,
  resolveBrowserSearchFallbackUrl as resolveCoreBrowserSearchFallbackUrl,
  resolveBrowserSearchOrNavigationInput as resolveCoreBrowserSearchOrNavigationInput,
} from '@velaros-ai/core/utils/BrowserAddressHelper'

const BrowserPlaceholderUrls = new Set(['about:blank', 'about:srcdoc'])
const BrowserInvalidUrlLiterals = new Set(['null', 'undefined'])
let browserAddressLog: Nullable<ReturnType<typeof Log.tag>> = null

function getBrowserAddressLog(): Nullable<ReturnType<typeof Log.tag>> {
  // @arch-guard:suspend velaros/code-style/forbid-redundant-strict-literal-comparison 理由：该纯工具可在未加载全局日志器的测试环境中执行。
  if (Log === undefined) return null

  browserAddressLog ??= Log.tag('browser-address-utils')
  return browserAddressLog
}

/** 规范化缺失或不支持的浏览器地址；渲染层用 undefined 表示缺失。 */
export function normalizeBrowserDisplayUrl(url?: LooseOptional<string>): LooseOptional<string> {
  const value = url?.trim()
  if (!value || BrowserInvalidUrlLiterals.has(value.toLowerCase())) return undefined

  const normalizedValue = value.toLowerCase()
  if (
    BrowserPlaceholderUrls.has(normalizedValue) ||
    normalizedValue.startsWith('chrome-error://')
  ) return undefined

  return value
}

export function resolveBrowserAddressUrl(
  pageUrl?: LooseOptional<string>,
  browserUrl?: LooseOptional<string>
): LooseOptional<string> {
  return normalizeBrowserDisplayUrl(pageUrl) ?? normalizeBrowserDisplayUrl(browserUrl)
}

export function resolveBrowserNavigationInput(
  input?: LooseOptional<string>
): LooseOptional<string> {
  const value = normalizeBrowserDisplayUrl(input)
  if (!value) return undefined

  const url = resolveCoreBrowserNavigationInput(value)
  if (!url) getBrowserAddressLog()?.debug('解析浏览器导航输入失败', { input })
  return url
}

export function resolveBrowserSearchOrNavigationInput(
  input?: LooseOptional<string>,
  options: {
    searchEngine?: BrowserSearchEngineId
  } = {}
): LooseOptional<string> {
  const value = input?.trim()
  if (!value) return undefined

  return resolveCoreBrowserSearchOrNavigationInput(value, options)
}

export function resolveBrowserSearchFallbackUrl(
  url?: LooseOptional<string>
): LooseOptional<string> {
  return resolveCoreBrowserSearchFallbackUrl(url)
}

export function getBrowserSiteKey(url?: LooseOptional<string>): LooseOptional<string> {
  const displayUrl = normalizeBrowserDisplayUrl(url)
  if (!displayUrl) return undefined

  const candidate = getBrowserUrlCandidate(displayUrl)

  try {
    const parsedUrl = new URL(candidate)
    if (isLocalBrowserUrl(parsedUrl)) return `local://${parsedUrl.host.toLowerCase()}`

    const siteHost = getBrowserSiteHost(parsedUrl.hostname)
    return siteHost
      ? `site://${siteHost}${parsedUrl.port ? `:${parsedUrl.port}` : ''}`
      : parsedUrl
          .toString()
          .replace(/[?#].*$/, '')
          .toLowerCase()
  } catch (error) {
    // arch-guard:silent-catch-ok 站点键解析失败时使用展示地址作为稳定 fallback。
    getBrowserAddressLog()?.debug('构建浏览器站点键失败', { url, candidate, error })
    return displayUrl.toLowerCase()
  }
}

export function normalizeBrowserWorkspaceUrls(urls: Array<LooseOptional<string>>): string[] {
  const seenKeys = new Set<string>()
  const normalizedUrls: string[] = []

  for (const url of urls) {
    const normalizedUrl = normalizeBrowserDisplayUrl(url)
    const siteKey = getBrowserSiteKey(normalizedUrl)
    if (!normalizedUrl || !siteKey || seenKeys.has(siteKey)) {
      continue
    }

    seenKeys.add(siteKey)
    normalizedUrls.push(normalizedUrl)
  }

  return normalizedUrls
}

export function areBrowserSiteUrlsEquivalent(
  leftUrl?: LooseOptional<string>,
  rightUrl?: LooseOptional<string>
): boolean {
  const leftKey = getBrowserSiteKey(leftUrl)
  const rightKey = getBrowserSiteKey(rightUrl)
  return !!leftKey && leftKey === rightKey
}

function normalizeBrowserPageUrlForComparison(
  url?: LooseOptional<string>
): LooseOptional<string> {
  const displayUrl = normalizeBrowserDisplayUrl(url)
  if (!displayUrl) return undefined

  try {
    return new URL(getBrowserUrlCandidate(displayUrl)).toString()
  } catch (error) {
    // arch-guard:silent-catch-ok 无法解析时仍可用稳定文本避免相同输入重复导航。
    getBrowserAddressLog()?.debug('规范化浏览器页面比较地址失败', {
      url: displayUrl,
      error,
    })
    return displayUrl.toLowerCase()
  }
}

/** 比较完整页面 URL；与站点级去重不同，路径、查询和 hash 都属于页面身份。 */
export function areBrowserPageUrlsEquivalent(
  leftUrl?: LooseOptional<string>,
  rightUrl?: LooseOptional<string>
): boolean {
  const leftPageUrl = normalizeBrowserPageUrlForComparison(leftUrl)
  const rightPageUrl = normalizeBrowserPageUrlForComparison(rightUrl)
  return !!leftPageUrl && leftPageUrl === rightPageUrl
}

export function formatBrowserAddressLabel(url: LooseOptional<string>, fallback: string): string {
  const displayUrl = normalizeBrowserDisplayUrl(url)
  if (!displayUrl) return fallback

  try {
    const parsedUrl = new URL(displayUrl)
    if (parsedUrl.protocol === 'file:') return formatFileAddressPath(parsedUrl) || parsedUrl.href || fallback
    if (parsedUrl.host) return parsedUrl.host
    if (parsedUrl.origin && parsedUrl.origin !== 'null') return parsedUrl.origin

    return parsedUrl.href || fallback
  } catch (error) {
    // arch-guard:silent-catch-ok 展示标签解析失败时保留原始 displayUrl。
    getBrowserAddressLog()?.debug('格式化浏览器显示地址失败', { url, displayUrl, error })
    return displayUrl
  }
}

function formatFileAddressPath(url: URL): string | undefined {
  try {
    const pathname = decodeURIComponent(url.pathname)
    if (!pathname) return undefined

    return /^\/[a-z]:\//i.test(pathname) ? pathname.slice(1) : pathname
  } catch (error) {
    // arch-guard:silent-catch-ok 文件 URL path 解码失败时回退到原始 pathname。
    getBrowserAddressLog()?.debug('解码文件浏览器地址路径失败', { path: url.pathname, error })
    return url.pathname || undefined
  }
}
