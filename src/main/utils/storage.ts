import { createHash } from 'node:crypto'

import { browserAddress } from '@velaros-ai/velaros/browser/renderer'

import { userFacingError } from '../../shared/errors/UserFacingError'

/** 生成稳定的 SHA-256 文本指纹。 */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** 生成稳定的 SHA-1 文本指纹，供已有目录命名规则使用。 */
function sha1Hex(value: string): string {
  return createHash('sha1').update(value).digest('hex')
}

/** 将数据身份转换为单个稳定目录段。 */
export function getSafeStorageSegment(value: string, fallbackPrefix: string): string {
  const sanitized = value
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/gu, '-')
    .replace(/^[.-]+|[.-]+$/gu, '')
  if (sanitized) return sanitized

  const digest = sha1Hex(value).slice(0, 12)
  return `${fallbackPrefix}-${digest}`
}

/** 根据 URL 生成稳定且可读的网站 workspace 目录名。 */
export function getBrowserWorkspaceDirectoryName(url: string): string {
  const siteKey = normalizeBrowserWorkspaceSiteKey(url)
  const digest = sha1Hex(siteKey).slice(0, 10)
  const readableName =
    siteKey
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 48) || 'site'

  return `${readableName}-${digest}`
}

/** 网站的可读名字，与站点工作区同一个分格：公网站点是主域名，本地地址是 host（带端口）。 */
export function getBrowserSiteName(url: string): string {
  return normalizeBrowserWorkspaceSiteKey(url).replace(/^(?:site|local):\/\//u, '')
}

/**
 * 归一化浏览器网站 key。
 *
 * 本地地址按 host 区分；公网 http/https 站点按站点主域名区分；其他协议去掉 query/hash。
 */
function normalizeBrowserWorkspaceSiteKey(url: string): string {
  const rawUrl = url.trim()
  if (!rawUrl) {
    throw userFacingError('VALIDATION', '浏览器工作区 URL 不能为空', {
      key: 'errors.browserWorkspace.urlRequired',
    })
  }

  const normalizedUrl = parseBrowserWorkspaceUrl(rawUrl)

  if (browserAddress.isLocalUrl(normalizedUrl)) return `local://${normalizedUrl.host.toLowerCase()}`

  if (
    (normalizedUrl.protocol === 'http:' || normalizedUrl.protocol === 'https:') &&
    normalizedUrl.hostname
  ) {
    const siteHost = browserAddress.siteHost(normalizedUrl.hostname)
    if (siteHost) return `site://${siteHost}${normalizedUrl.port ? `:${normalizedUrl.port}` : ''}`
  }

  normalizedUrl.hash = ''
  normalizedUrl.search = ''
  return normalizedUrl.toString().toLowerCase()
}

/** 解析用户输入 URL；缺 scheme 时本地地址默认 http，其他默认 https。 */
function parseBrowserWorkspaceUrl(url: string): URL {
  const candidate = browserAddress.urlCandidate(url)

  try {
    return new URL(candidate)
  } catch (error) {
    throw userFacingError(
      'VALIDATION',
      `无效的浏览器 URL：${url}`,
      { key: 'errors.browserWorkspace.urlInvalid', params: { url } },
      { cause: error }
    )
  }
}
