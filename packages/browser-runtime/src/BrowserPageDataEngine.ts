import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import electron from 'electron'

import { isArray, isBoolean, isEmpty, isFalse, isFiniteNumber, isNonBlankString, isNotNull, isNumber, isPlainObject, isString, isTrue, optionalWhen, toNullable,toOptional } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  BrowserElementQueryOptions,
  BrowserElementQueryResult,
  BrowserEmulationOptions,
  BrowserEmulationResult,
  BrowserEvaluateScriptOptions,
  BrowserEvaluateScriptResult,
  BrowserExportPagePdfOptions,
  BrowserExportPagePdfResult,
  BrowserFetchResourceOptions,
  BrowserFetchResourceResult,
  BrowserInspectPageOptions,
  BrowserListMediaSourcesOptions,
  BrowserListMediaSourcesResult,
  BrowserListPageResourcesOptions,
  BrowserListPageResourcesResult,
  BrowserMediaSourceItem,
  BrowserNetworkControlOptions,
  BrowserNetworkControlResult,
  BrowserNetworkRequestDetailsOptions,
  BrowserNetworkRequestDetailsResult,
  BrowserNetworkResponseBodyOptions,
  BrowserNetworkResponseBodyResult,
  BrowserOriginStorage,
  BrowserPageDiagnostics,
  BrowserPageDiagnosticsOptions,
  BrowserPageInspection,
  BrowserPageStorageOptions,
  BrowserPageStorageResult,
  BrowserPageWaitOptions,
  BrowserPageWaitResult,
  BrowserSiteContext,
  BrowserStorageEntry,
  BrowserUploadFileOptions,
  BrowserUploadFileResult,
  BrowserWaitForSelectorOptions,
  BrowserWaitForSelectorResult,
} from '@velaros/core/types'

import type { BrowserDiagnosticsRecorder } from './BrowserDiagnosticsRecorder'
import type { BrowserInteractionEngine } from './BrowserInteractionEngine'
import type {
  BrowserPageDriver,
  BrowserPageDriverCookie,
  BrowserPageDriverState,
} from './BrowserPageDriver'
import type { BrowserPageScriptBuilder } from './BrowserPageScriptBuilder'
import type { BrowserPageWaiter } from './BrowserPageWaiter'
import {
  type BrowserRuntimeKernel,
  clampInteger,
  type ExternalBrowserPageSession,
  readBoundedString,
  readFiniteNumber,
  resolveExternalPageUrl,
  resolveWorkspaceFilePath,
} from './BrowserRuntimeInternals'
import type { BrowserSession } from './BrowserRuntimeTypes'
import type { BrowserTargetRefStore } from './BrowserTargetRefStore'

type ElectronNetFetchOptions = Parameters<typeof electron.net.fetch>[1] & {
  session?: Electron.Session
}

const DefaultFetchResourceMaxBytes = 50 * 1024 * 1024

const DefaultListMediaSourcesLimit = 80

/**
 * 页面数据域执行体：页面检查与元素查询、脚本评估、存储/cookie 读取、
 * 网络数据与环境模拟、媒体与资源清单、诊断摘要、上传与 PDF 导出、页面等待。
 *
 * 方法默认在 runtime 的 actionQueue 内被调用。
 */
export class BrowserPageDataEngine {
  private readonly log = logRuntime.tag('BrowserPageDataEngine')

  constructor(
    private readonly kernel: BrowserRuntimeKernel,
    private readonly scripts: BrowserPageScriptBuilder,
    private readonly pageWaiter: BrowserPageWaiter,
    private readonly diagnostics: BrowserDiagnosticsRecorder,
    private readonly targetRefs: BrowserTargetRefStore,
    private readonly interaction: BrowserInteractionEngine
  ) {}

  // ---- kernel 桥接:保持搬入方法体零改写 ----
  private getExternalPageSession(sessionId: string): Nullable<ExternalBrowserPageSession> {
    return this.kernel.getExternalPageSession(sessionId)
  }

  private getLivePageSessionUnlocked(
    sessionId: string,
    abortSignal?: AbortSignal
  ): Promise<BrowserSession> {
    return this.kernel.getLivePageSession(sessionId, abortSignal)
  }

  private getPageDriver(sessionId: string, session: BrowserSession): BrowserPageDriver {
    return this.kernel.wrapPageDriver(sessionId, session)
  }

  private resolveCurrentPageUrl(session: BrowserSession, fallbackUrl: string): string {
    return this.kernel.resolveCurrentPageUrl(session, fallbackUrl)
  }

  private refreshExternalPageState(
    sessionId: string,
    session: ExternalBrowserPageSession,
    fallbackUrl: string
  ): Promise<BrowserPageDriverState> {
    return this.kernel.refreshExternalPageState(sessionId, session, fallbackUrl)
  }

  private updateExternalPageStateFromInspection(
    sessionId: string,
    session: ExternalBrowserPageSession,
    inspection: BrowserPageInspection
  ): void {
    this.kernel.updateExternalPageStateFromInspection(sessionId, session, inspection)
  }

  private syncExternalPageStateFromScriptResult(
    sessionId: string,
    session: ExternalBrowserPageSession,
    result: unknown,
    fallbackUrl: string
  ): void {
    this.kernel.syncExternalPageStateFromScriptResult(sessionId, session, result, fallbackUrl)
  }


  public async inspectPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserInspectPageOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageInspection> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      const inspection = await externalSession.driver.executeJavaScript<BrowserPageInspection>(
        this.scripts.buildInspectionScript({
          includeHtml: !!options.includeHtml,
          maxTextChars: options.maxTextChars ?? 20_000,
          maxHtmlChars: options.maxHtmlChars ?? 30_000,
          maxElements: options.maxElements ?? 80,
          ignoreSelectors: options.ignoreSelectors,
        }),
        true
      )
      this.targetRefs.storeInspection(sessionId, inspection)
      this.updateExternalPageStateFromInspection(sessionId, externalSession, inspection)
      return inspection
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    // E1: network idle 等待 — SPA 渲染完成后再抓取，避免拿到旧内容
    if (options.waitForNetworkIdle) {
      await this.pageWaiter.waitForNetworkIdle(
        session.webContents,
        isNumber(options.waitForNetworkIdle) ? options.waitForNetworkIdle : 500
      )
    }
    const maxTextChars = options.maxTextChars ?? 20_000
    const maxHtmlChars = options.maxHtmlChars ?? 30_000
    const maxElements = options.maxElements ?? 80

    // 检查脚本在页面上下文中执行，返回纯 JSON 结构。
    const driver = this.getPageDriver(sessionId, session)
    const inspection = await driver.executeJavaScript<BrowserPageInspection>(
      this.scripts.buildInspectionScript({
        includeHtml: !!options.includeHtml,
        maxTextChars,
        maxHtmlChars,
        maxElements,
        ignoreSelectors: options.ignoreSelectors,
      }),
      true
    )
    this.targetRefs.storeInspection(sessionId, inspection)
    return inspection
  }


  public async queryElements(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserElementQueryOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserElementQueryResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      const result = await externalSession.driver.executeJavaScript<BrowserElementQueryResult>(
        this.scripts.buildElementQueryScript(options),
        true
      )
      this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
      return result
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

    const result = (await session.webContents.executeJavaScript(
      this.scripts.buildElementQueryScript(options),
      true
    )) as BrowserElementQueryResult

    const firstElement = result.elements[0]
    if (firstElement?.target?.css || options.selector) {
      void this.interaction.highlightTarget(
        session,
        firstElement?.target ?? {
          css: options.selector,
          role: null,
          text: null,
          name: null,
          attributes: {},
        },
        firstElement?.text ?? options.selector
      )
    }

    return result
  }


  public async evaluateScript(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserEvaluateScriptOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserEvaluateScriptResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      const result = await externalSession.driver.executeJavaScript<BrowserEvaluateScriptResult>(
        this.scripts.buildEvaluateScript(options),
        true
      )
      this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
      return result
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

    return session.webContents.executeJavaScript(
      this.scripts.buildEvaluateScript(options),
      true
    ) as Promise<BrowserEvaluateScriptResult>
  }


  public async readPageStorage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageStorageOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageStorageResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      const result = await externalSession.driver.executeJavaScript<BrowserPageStorageResult>(
        this.scripts.buildPageStorageScript(options),
        true
      )
      this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
      const origins = await this.readExternalStorageOrigins(externalSession, options)
      if (options.includeCookies && externalSession.driver.readCookies) {
        const cookies = await this.readExternalBrowserCookies(
          externalSession,
          options,
          result.cookies ?? []
        )
        return {
          ...result,
          origins: toOptional(origins),
          cookies,
        }
      }
      return {
        ...result,
        origins: toOptional(origins),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

    return session.webContents.executeJavaScript(
      this.scripts.buildPageStorageScript(options),
      true
    ) as Promise<BrowserPageStorageResult>
  }

  private async readExternalStorageOrigins(
    externalSession: ExternalBrowserPageSession,
    options: BrowserPageStorageOptions
  ): Promise<Nullable<BrowserOriginStorage[]>> {
    if (options.storageScope !== 'all-origins' || !externalSession.driver.readStorageOrigins) return null

    try {
      const limit = clampInteger(options.limit, 1, 300, 100)
      const maxValueChars = clampInteger(options.maxValueChars, 1, 50_000, 4_000)
      return await externalSession.driver.readStorageOrigins({
        includeLocalStorage: options.includeLocalStorage ?? true,
        includeSessionStorage: options.includeSessionStorage ?? true,
        limit,
        maxValueChars,
      })
    } catch (error) {
      this.log.debug('读取外部浏览器跨 origin storage 失败，回退当前页面 storage', {
        error: AppError.from(error).message,
      })
      return null
    }
  }

  private async readExternalBrowserCookies(
    externalSession: ExternalBrowserPageSession,
    options: BrowserPageStorageOptions,
    fallbackCookies: BrowserStorageEntry[]
  ): Promise<BrowserStorageEntry[]> {
    if (!externalSession.driver.readCookies) return fallbackCookies

    try {
      const limit = clampInteger(options.limit, 1, 300, 100)
      const maxValueChars = clampInteger(options.maxValueChars, 1, 50_000, 4_000)
      const cookies = await externalSession.driver.readCookies({
        scope: options.cookieScope ?? 'current-url',
      })
      return cookies
        .map((cookie) => this.mapExternalCookieToStorageEntry(cookie, maxValueChars))
        .filter((entry): entry is BrowserStorageEntry => Boolean(entry))
        .slice(0, limit)
    } catch (error) {
      this.log.debug('读取外部浏览器 cookie jar 失败，回退页面脚本 cookie', {
        error: AppError.from(error).message,
      })
      return fallbackCookies
    }
  }

  private mapExternalCookieToStorageEntry(
    cookie: BrowserPageDriverCookie,
    maxValueChars: number
  ): Nullable<BrowserStorageEntry> {
    const name = cookie.name.trim()
    if (!name) return null

    const value = String(cookie.value ?? '')
    const details = this.buildExternalCookieDetails(cookie)
    const detailKeys = Object.keys(details)
    return {
      name,
      value: value.length > maxValueChars ? value.slice(0, maxValueChars) : value,
      valueTruncated: value.length > maxValueChars,
      ...(!isEmpty(detailKeys) ? { details } : {}),
    }
  }

  private buildExternalCookieDetails(cookie: BrowserPageDriverCookie): Record<string, unknown> {
    const details: Record<string, unknown> = {}
    this.assignCookieStringDetail(details, 'domain', cookie.domain)
    this.assignCookieStringDetail(details, 'path', cookie.path)
    this.assignCookieNumberDetail(details, 'expires', cookie.expires)
    this.assignCookieNumberDetail(details, 'size', cookie.size)
    this.assignCookieBooleanDetail(details, 'httpOnly', cookie.httpOnly)
    this.assignCookieBooleanDetail(details, 'secure', cookie.secure)
    this.assignCookieBooleanDetail(details, 'session', cookie.session)
    this.assignCookieStringDetail(details, 'sameSite', cookie.sameSite)
    return details
  }

  private assignCookieStringDetail(
    details: Record<string, unknown>,
    key: string,
    value: LooseOptional<string>
  ): void {
    if (isNonBlankString(value)) {
      details[key] = value
    }
  }

  private assignCookieNumberDetail(
    details: Record<string, unknown>,
    key: string,
    value: LooseOptional<number>
  ): void {
    if (isFiniteNumber(value)) {
      details[key] = value
    }
  }

  private assignCookieBooleanDetail(
    details: Record<string, unknown>,
    key: string,
    value: LooseOptional<boolean>
  ): void {
    if (isBoolean(value)) {
      details[key] = value
    }
  }


  public async fetchResource(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserFetchResourceOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserFetchResourceResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    const targetUrl = this.normalizeFetchResourceUrl(options.url)
    const artifactPath = resolveWorkspaceFilePath(context.workspaceRoot, options.savePath)
    if (externalSession) {
      if (!externalSession.driver.fetchResource) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持资源抓取。')
      }
      const referer =
        options.referer?.trim() || resolveExternalPageUrl(externalSession, context.url)
      const response = await externalSession.driver.fetchResource({
        url: targetUrl,
        referer,
      })
      const status = response.status
      if (!response.ok) {
        throw new AppError('VALIDATION', `资源下载失败：HTTP ${status}`, undefined, {
          url: targetUrl,
          status,
        })
      }
      if (
        isFiniteNumber(response.contentLength) &&
        response.contentLength > DefaultFetchResourceMaxBytes
      ) {
        throw new AppError(
          'VALIDATION',
          `资源过大（${response.contentLength} 字节），超过 ${DefaultFetchResourceMaxBytes} 字节上限。`,
          undefined,
          { url: targetUrl, bytes: response.contentLength }
        )
      }
      if (response.bytes.byteLength > DefaultFetchResourceMaxBytes) {
        throw new AppError(
          'VALIDATION',
          `资源过大（${response.bytes.byteLength} 字节），超过 ${DefaultFetchResourceMaxBytes} 字节上限。`,
          undefined,
          { url: targetUrl, bytes: response.bytes.byteLength }
        )
      }

      await mkdir(dirname(artifactPath.path), { recursive: true })
      await writeFile(artifactPath.path, response.bytes)

      return {
        url: targetUrl,
        path: artifactPath.path,
        relativePath: artifactPath.relativePath,
        mimeType: response.mimeType,
        bytes: response.bytes.byteLength,
        status,
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    const referer =
      options.referer?.trim() || this.resolveCurrentPageUrl(session, context.url) || context.url

    const fetchOptions: ElectronNetFetchOptions = {
      session: session.webContents.session,
      headers: {
        Referer: referer,
      },
    }
    const response = await electron.net.fetch(targetUrl, fetchOptions)

    const status = response.status
    if (!response.ok) {
      throw new AppError('VALIDATION', `资源下载失败：HTTP ${status}`, undefined, {
        url: targetUrl,
        status,
      })
    }

    const contentLengthHeader = response.headers.get('content-length')
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader)
      if (Number.isFinite(contentLength) && contentLength > DefaultFetchResourceMaxBytes) {
        throw new AppError(
          'VALIDATION',
          `资源过大（${contentLength} 字节），超过 ${DefaultFetchResourceMaxBytes} 字节上限。`,
          undefined,
          { url: targetUrl, bytes: contentLength }
        )
      }
    }

    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.byteLength > DefaultFetchResourceMaxBytes) {
      throw new AppError(
        'VALIDATION',
        `资源过大（${bytes.byteLength} 字节），超过 ${DefaultFetchResourceMaxBytes} 字节上限。`,
        undefined,
        { url: targetUrl, bytes: bytes.byteLength }
      )
    }

    await mkdir(dirname(artifactPath.path), { recursive: true })
    await writeFile(artifactPath.path, bytes)

    return {
      url: targetUrl,
      path: artifactPath.path,
      relativePath: artifactPath.relativePath,
      mimeType: response.headers.get('content-type'),
      bytes: bytes.byteLength,
      status,
      capturedAt: Date.now(),
    }
  }

  private normalizeFetchResourceUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim()
    if (!trimmed) {
      throw new AppError('VALIDATION', 'url 不能为空。')
    }

    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch (error) {
      throw new AppError('VALIDATION', `无效的资源 URL：${rawUrl}`, error)
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AppError('VALIDATION', '仅支持 http(s) 资源 URL。', undefined, {
        protocol: parsed.protocol,
      })
    }

    return parsed.toString()
  }


  public async listMediaSources(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserListMediaSourcesOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserListMediaSourcesResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    const limit = clampInteger(options.limit, 1, 200, DefaultListMediaSourcesLimit)
    const includeDataUrls = !!options.includeDataUrls
    const includeBlobUrls = !!options.includeBlobUrls
    if (externalSession) {
      const result = await externalSession.driver.executeJavaScript<{
        items?: unknown
        truncated?: boolean
      }>(
        this.scripts.buildListMediaSourcesScript({
          limit,
          includeDataUrls,
          includeBlobUrls,
        }),
        true
      )
      this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)

      return {
        url: resolveExternalPageUrl(externalSession, context.url),
        items: this.normalizeMediaSourceItems(result.items),
        truncated: !!result.truncated,
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

    const result = (await session.webContents.executeJavaScript(
      this.scripts.buildListMediaSourcesScript({
        limit,
        includeDataUrls,
        includeBlobUrls,
      }),
      true
    )) as { items?: unknown; truncated?: boolean }

    return {
      url: this.resolveCurrentPageUrl(session, context.url),
      items: this.normalizeMediaSourceItems(result.items),
      truncated: !!result.truncated,
      capturedAt: Date.now(),
    }
  }

  private normalizeMediaSourceItems(value: unknown): BrowserMediaSourceItem[] {
    if (!isArray(value)) return []

    return value
      .map((item): Nullable<BrowserMediaSourceItem> => {
        if (!isPlainObject(item) || !isString(item.url)) return null

        const kind = item.kind
        const normalizedKind =
          kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'other'
            ? kind
            : 'other'

        return {
          kind: normalizedKind,
          url: item.url,
          fetchable: isTrue(item.fetchable),
          tagName: readBoundedString(item.tagName, 32),
          attribute: readBoundedString(item.attribute, 32),
          alt: readBoundedString(item.alt, 240),
          width: optionalWhen(isFiniteNumber, item.width) ? Math.round(item.width as number) : null,
          height: optionalWhen(isFiniteNumber, item.height)
            ? Math.round(item.height as number)
            : null,
        }
      })
      .filter((entry): entry is BrowserMediaSourceItem => !!entry)
  }


  public async listPageResources(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserListPageResourcesOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserListPageResourcesResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    const limit = clampInteger(options.limit, 1, 500, 120)
    const includeIframes = !isFalse(options.includeIframes)
    if (externalSession) {
      const result = await externalSession.driver.executeJavaScript<{
        links?: unknown
        iframes?: unknown
        resourceOrigins?: unknown
        mediaCount?: unknown
        truncated?: boolean
      }>(this.scripts.buildPageResourcesScript({ limit, includeIframes }), true)
      this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)

      return {
        url: resolveExternalPageUrl(externalSession, context.url),
        links: this.normalizePageResourceLinks(result.links),
        iframes: this.normalizePageResourceIframes(result.iframes),
        resourceOrigins: this.normalizePageResourceOrigins(result.resourceOrigins, context.url),
        mediaCount: clampInteger(readFiniteNumber(result.mediaCount), 0, 100_000, 0),
        truncated: !!result.truncated,
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

    const result = (await session.webContents.executeJavaScript(
      this.scripts.buildPageResourcesScript({ limit, includeIframes }),
      true
    )) as {
      links?: unknown
      iframes?: unknown
      resourceOrigins?: unknown
      mediaCount?: unknown
      truncated?: boolean
    }

    return {
      url: this.resolveCurrentPageUrl(session, context.url),
      links: this.normalizePageResourceLinks(result.links),
      iframes: this.normalizePageResourceIframes(result.iframes),
      resourceOrigins: this.normalizePageResourceOrigins(result.resourceOrigins, context.url),
      mediaCount: clampInteger(readFiniteNumber(result.mediaCount), 0, 100_000, 0),
      truncated: !!result.truncated,
      capturedAt: Date.now(),
    }
  }

  private normalizePageResourceLinks(value: unknown): BrowserListPageResourcesResult['links'] {
    if (!isArray(value)) return []

    return value
      .map((item): Nullable<BrowserListPageResourcesResult['links'][number]> => {
        if (!isPlainObject(item) || !isString(item.href)) return null
        return {
          text: readBoundedString(item.text, 240),
          href: item.href,
        }
      })
      .filter((entry): entry is BrowserListPageResourcesResult['links'][number] => !!entry)
  }

  private normalizePageResourceIframes(value: unknown): BrowserListPageResourcesResult['iframes'] {
    if (!isArray(value)) return []

    return value
      .map((item): Nullable<BrowserListPageResourcesResult['iframes'][number]> => {
        if (!isPlainObject(item)) return null
        return {
          src: readBoundedString(item.src, 4096),
          title: readBoundedString(item.title, 240),
          sandbox: readBoundedString(item.sandbox, 240),
        }
      })
      .filter((entry): entry is BrowserListPageResourcesResult['iframes'][number] => !!entry)
  }

  private normalizePageResourceOrigins(
    value: unknown,
    fallbackUrl: string
  ): BrowserListPageResourcesResult['resourceOrigins'] {
    const pageOrigin = this.resolveOrigin(fallbackUrl)
    if (!isPlainObject(value)) return {
        pageOrigin,
        sameOrigin: [],
        crossOrigin: [],
        totalUniqueOrigins: 0,
      }

    const sameOrigin = this.normalizeOriginList(value.sameOrigin)
    const crossOrigin = this.normalizeOriginList(value.crossOrigin)
    const uniqueOrigins = new Set([...sameOrigin, ...crossOrigin])

    return {
      pageOrigin: this.normalizeOriginValue(value.pageOrigin) ?? pageOrigin,
      sameOrigin,
      crossOrigin,
      totalUniqueOrigins: Math.max(
        uniqueOrigins.size,
        Math.round(readFiniteNumber(value.totalUniqueOrigins) ?? uniqueOrigins.size)
      ),
    }
  }

  private normalizeOriginList(value: unknown): string[] {
    if (!isArray(value)) return []

    return [...new Set(value.map((origin) => this.normalizeOriginValue(origin)).filter(isString))]
      .sort()
  }

  private normalizeOriginValue(value: unknown): Nullable<string> {
    if (!isString(value) || !URL.canParse(value)) return null

    return new URL(value).origin
  }

  private resolveOrigin(url: string): string {
    return URL.canParse(url) ? new URL(url).origin : ''
  }


  public async getPageDiagnostics(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageDiagnosticsOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageDiagnostics> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      const limit = clampInteger(options.limit, 1, this.diagnostics.maxEntries, 100)
      const entries = externalSession.driver.readDiagnostics?.({
        limit,
        clear: options.clear,
      }) ?? []
      const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
      return {
        url: state.url || context.url,
        title: state.title || null,
        entries,
        summary: this.summarizePageDiagnostics(entries),
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    const limit = clampInteger(options.limit, 1, this.diagnostics.maxEntries, 100)
    // 嵌入式:控制台诊断在 session.diagnostics,网络诊断在 driver 的网络采集缓冲(惰性建立)。
    // 两处按 capturedAt 合并再取窗口,list_network_events 才能拿到嵌入式的网络事件。
    const driverSession = await this.kernel.getLivePageDriverSession(sessionId, abortSignal)
    const networkEntries =
      driverSession.driver.readDiagnostics?.({ limit, clear: options.clear }) ?? []
    const entries = [...session.diagnostics.slice(-limit), ...networkEntries]
      .sort((left, right) => left.capturedAt - right.capturedAt)
      .slice(-limit)

    if (options.clear) {
      // clear=true 用于 UI 读取后清空本次诊断窗口。
      session.diagnostics = []
    }

    return {
      url: this.resolveCurrentPageUrl(session, context.url),
      title: session.webContents.getTitle() || null,
      entries,
      summary: this.summarizePageDiagnostics(entries),
      capturedAt: Date.now(),
    }
  }

  private summarizePageDiagnostics(
    entries: BrowserPageDiagnostics['entries']
  ): BrowserPageDiagnostics['summary'] {
    const byLevel: Record<string, number> = {}
    const byKind: Record<string, number> = {}
    const byOrigin: Record<string, number> = {}
    const byStatus: Record<string, number> = {}
    const byResourceType: Record<string, number> = {}

    for (const entry of entries) {
      this.incrementCount(byLevel, entry.level)
      this.incrementCount(byKind, entry.kind)

      const origin = entry.url ? this.resolveOrigin(entry.url) : ''
      if (origin) this.incrementCount(byOrigin, origin)

      const status = this.readDiagnosticNetworkStatus(entry)
      if (isNotNull(status)) this.incrementCount(byStatus, String(status))

      const resourceType = this.readDiagnosticResourceType(entry)
      if (resourceType) this.incrementCount(byResourceType, resourceType)
    }

    return {
      total: entries.length,
      byLevel: this.sortCountRecord(byLevel),
      byKind: this.sortCountRecord(byKind),
      byOrigin: this.sortCountRecord(byOrigin),
      byStatus: this.sortCountRecord(byStatus),
      byResourceType: this.sortCountRecord(byResourceType),
    }
  }

  private incrementCount(record: Record<string, number>, key: string): void {
    record[key] = (record[key] ?? 0) + 1
  }

  private sortCountRecord(record: Record<string, number>): Record<string, number> {
    return Object.fromEntries(
      Object.entries(record).sort(([left], [right]) => left.localeCompare(right))
    )
  }

  private readDiagnosticNetworkStatus(
    entry: BrowserPageDiagnostics['entries'][number]
  ): Nullable<number> {
    if (entry.kind !== 'network') return null

    const detailStatus = isPlainObject(entry.details) ? entry.details.status : null
    const status = isFiniteNumber(detailStatus) ? detailStatus : entry.code
    if (!isFiniteNumber(status) || status <= 0) return null

    return Math.round(status)
  }

  private readDiagnosticResourceType(
    entry: BrowserPageDiagnostics['entries'][number]
  ): Nullable<string> {
    if (entry.kind !== 'network') return null
    if (!isPlainObject(entry.details)) return null

    const resourceType = entry.details.resourceType
    if (!isString(resourceType)) return null

    return resourceType.trim() || null
  }


  public async uploadFile(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserUploadFileOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserUploadFileResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    const absolutePath = this.resolveUploadFilePath(context.workspaceRoot, options.filePath)
    if (externalSession) {
      if (!externalSession.driver.setFileInputFiles) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持文件上传。')
      }
      const locator = await externalSession.driver.executeJavaScript<{
        matched: boolean
        selector: Nullable<string>
      }>(this.scripts.buildResolveFileInputScript(options.target), true)
      this.syncExternalPageStateFromScriptResult(sessionId, externalSession, locator, context.url)

      if (!locator.matched || !locator.selector)
        return {
          matched: false,
          selector: toNullable(locator.selector),
          files: [],
          capturedAt: Date.now(),
        }

      const matched = await externalSession.driver.setFileInputFiles({
        selector: locator.selector,
        files: [absolutePath],
      })
      if (!matched)
        return {
          matched: false,
          selector: locator.selector,
          files: [],
          capturedAt: Date.now(),
        }

      return {
        matched: true,
        selector: locator.selector,
        files: [absolutePath],
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

    const locator = (await session.webContents.executeJavaScript(
      this.scripts.buildResolveFileInputScript(options.target),
      true
    )) as { matched: boolean; selector: Nullable<string> }

    if (!locator.matched || !locator.selector)
      return {
        matched: false,
        selector: toNullable(locator.selector),
        files: [],
        capturedAt: Date.now(),
      }

    const webContents = session.webContents
    const wasAttached = webContents.debugger.isAttached()
    try {
      if (!wasAttached) {
        webContents.debugger.attach('1.3')
      }

      await webContents.debugger.sendCommand('DOM.enable')
      const document = (await webContents.debugger.sendCommand('DOM.getDocument')) as {
        root?: { nodeId?: number }
      }
      const rootNodeId = document.root?.nodeId
      if (!isNumber(rootNodeId)) {
        throw new AppError('VALIDATION', '无法定位页面 DOM 根节点。')
      }

      const query = (await webContents.debugger.sendCommand('DOM.querySelector', {
        nodeId: rootNodeId,
        selector: locator.selector,
      })) as { nodeId?: number }

      if (!isNumber(query.nodeId))
        return {
          matched: false,
          selector: locator.selector,
          files: [],
          capturedAt: Date.now(),
        }

      await webContents.debugger.sendCommand('DOM.setFileInputFiles', {
        nodeId: query.nodeId,
        files: [absolutePath],
      })
    } finally {
      if (!wasAttached && webContents.debugger.isAttached()) {
        try {
          webContents.debugger.detach()
        } catch (error) {
          this.log.debug('分离 debugger 失败', { error: AppError.from(error).message })
        }
      }
    }

    void this.interaction.highlightTarget(session, options.target, locator.selector)

    return {
      matched: true,
      selector: locator.selector,
      files: [absolutePath],
      capturedAt: Date.now(),
    }
  }

  private resolveUploadFilePath(workspaceRoot: string, requestedPath: string): string {
    return resolveWorkspaceFilePath(workspaceRoot, requestedPath).path
  }



  public async exportPagePdf(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserExportPagePdfOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserExportPagePdfResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      if (!externalSession.driver.printToPdf) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持 PDF 导出。')
      }
      const pdfBuffer = await externalSession.driver.printToPdf({
        printBackground: !isFalse(options.printBackground),
      })
      const defaultPath = `artifacts/exports/page-${new Date().toISOString().replace(/[:.]/g, '-')}.pdf`
      const artifactPath = resolveWorkspaceFilePath(
        context.workspaceRoot,
        options.savePath ?? defaultPath
      )
      const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)

      await mkdir(dirname(artifactPath.path), { recursive: true })
      await writeFile(artifactPath.path, pdfBuffer)

      return {
        url: state.url || context.url,
        path: artifactPath.path,
        relativePath: artifactPath.relativePath,
        bytes: pdfBuffer.byteLength,
        capturedAt: Date.now(),
      }
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    const pdfBuffer = await session.webContents.printToPDF({
      printBackground: !isFalse(options.printBackground),
    })
    const defaultPath = `artifacts/exports/page-${new Date().toISOString().replace(/[:.]/g, '-')}.pdf`
    const artifactPath = resolveWorkspaceFilePath(
      context.workspaceRoot,
      options.savePath ?? defaultPath
    )

    await mkdir(dirname(artifactPath.path), { recursive: true })
    await writeFile(artifactPath.path, pdfBuffer)

    return {
      url: this.resolveCurrentPageUrl(session, context.url),
      path: artifactPath.path,
      relativePath: artifactPath.relativePath,
      bytes: pdfBuffer.byteLength,
      capturedAt: Date.now(),
    }
  }


  public async configureNetwork(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserNetworkControlOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserNetworkControlResult> {
    abortSignal?.throwIfAborted()
    // 多态:嵌入式 webview 与外部 CDP 都经 webContents.debugger/WebSocket 走同一套网络控制。
    const pageSession = await this.kernel.getLivePageDriverSession(sessionId, abortSignal)
    if (!pageSession.driver.configureNetwork) {
      throw new AppError('VALIDATION', '当前浏览器页面 driver 不支持网络控制。')
    }

    const networkState = await pageSession.driver.configureNetwork(options)
    const state = await this.kernel.refreshPageDriverSessionState(sessionId, pageSession, context.url)
    return {
      url: state.url || context.url,
      offline: networkState.offline,
      extraHTTPHeaders: networkState.extraHTTPHeaders,
      blockedURLPatterns: networkState.blockedURLPatterns,
      blockedResourceTypes: networkState.blockedResourceTypes,
      mockResponses: networkState.mockResponses,
      capturedAt: Date.now(),
    }
  }


  public async readNetworkResponseBody(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserNetworkResponseBodyOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserNetworkResponseBodyResult> {
    abortSignal?.throwIfAborted()
    const pageSession = await this.kernel.getLivePageDriverSession(sessionId, abortSignal)
    if (!pageSession.driver.readNetworkResponseBody) {
      throw new AppError('VALIDATION', '当前浏览器页面 driver 不支持网络响应体读取。')
    }

    const body = await pageSession.driver.readNetworkResponseBody(options)
    const state = await this.kernel.refreshPageDriverSessionState(sessionId, pageSession, context.url)
    return {
      url: state.url || context.url,
      requestId: body.requestId,
      body: body.body,
      base64Encoded: body.base64Encoded,
      bodyLength: body.bodyLength,
      returnedChars: body.returnedChars,
      bodyTruncated: body.bodyTruncated,
      capturedAt: Date.now(),
    }
  }


  public async readNetworkRequestDetails(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserNetworkRequestDetailsOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserNetworkRequestDetailsResult> {
    abortSignal?.throwIfAborted()
    const pageSession = await this.kernel.getLivePageDriverSession(sessionId, abortSignal)
    if (!pageSession.driver.readNetworkRequestDetails) {
      throw new AppError('VALIDATION', '当前浏览器页面 driver 不支持网络请求详情读取。')
    }

    const details = await pageSession.driver.readNetworkRequestDetails(options)
    const state = await this.kernel.refreshPageDriverSessionState(sessionId, pageSession, context.url)
    return {
      url: state.url || context.url,
      requestId: details.requestId,
      request: details.request,
      response: details.response,
      failure: details.failure,
      durationMs: details.durationMs,
      responseBody: details.responseBody,
      capturedAt: Date.now(),
    }
  }


  public async configureEmulation(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserEmulationOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserEmulationResult> {
    abortSignal?.throwIfAborted()
    // 多态:嵌入式 webview 与外部 CDP 都经 webContents.debugger/WebSocket 走 CDP Emulation。
    const pageSession = await this.kernel.getLivePageDriverSession(sessionId, abortSignal)
    if (!pageSession.driver.configureEmulation) {
      throw new AppError('VALIDATION', '当前浏览器页面 driver 不支持环境模拟。')
    }

    const emulationState = await pageSession.driver.configureEmulation(options)
    const pageState = await this.kernel.refreshPageDriverSessionState(
      sessionId,
      pageSession,
      context.url
    )
    return {
      url: pageState.url || context.url,
      colorScheme: emulationState.colorScheme,
      reducedMotion: emulationState.reducedMotion,
      timezoneId: emulationState.timezoneId,
      locale: emulationState.locale,
      geolocation: emulationState.geolocation,
      cpuThrottlingRate: emulationState.cpuThrottlingRate,
      networkThrottling: emulationState.networkThrottling,
      capturedAt: Date.now(),
    }
  }


  public async waitForSelector(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserWaitForSelectorOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserWaitForSelectorResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      const result = await externalSession.driver.executeJavaScript<BrowserWaitForSelectorResult>(
        this.scripts.buildWaitForSelectorScript(options),
        true
      )
      this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
      return result
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

    return session.webContents.executeJavaScript(
      this.scripts.buildWaitForSelectorScript(options),
      true
    ) as Promise<BrowserWaitForSelectorResult>
  }


  public async waitForPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageWaitOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWaitResult> {
    abortSignal?.throwIfAborted()
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) {
      if (options.loadState === 'networkidle') {
        if (!externalSession.driver.waitForNetworkIdle) {
          throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持 networkidle 等待。')
        }
        await externalSession.driver.waitForNetworkIdle({
          idleMs: 500,
          timeoutMs: options.timeoutMs ?? 5000,
        })
      }
      const result = await externalSession.driver.executeJavaScript<BrowserPageWaitResult>(
        this.scripts.buildPageWaitScript(options),
        true
      )
      this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
      return result
    }

    const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    if (options.loadState === 'networkidle') {
      await this.pageWaiter.waitForNetworkIdle(
        session.webContents,
        500,
        options.timeoutMs ?? 5000
      )
    }

    return session.webContents.executeJavaScript(
      this.scripts.buildPageWaitScript(options),
      true
    ) as Promise<BrowserPageWaitResult>
  }

}
