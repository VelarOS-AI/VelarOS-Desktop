import { isAbsolute, resolve } from 'node:path'

import { isFiniteNumber, isString, optionalWhen } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import type { BrowserViewportOptions } from '@velaros/core/types'
import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '@velaros/core/utils/PathContainmentHelper'

import type {
  BrowserPageDriver,
  BrowserPageDriverState,
} from './BrowserPageDriver'
import type { BrowserSession } from './BrowserRuntimeTypes'

/**
 * 浏览器运行时内部协作契约。
 *
 * ElectronBrowserRuntime 拆解后的各领域 engine（截图/交互/导航/页面数据/性能）
 * 通过这里的 kernel 面取会话与共享工具，不反向持有 runtime 类；
 * runtime 本体只保留会话生命周期、外部 driver 挂接与 actionQueue 编排。
 */

/** 外部浏览器页面会话；通过 CDP driver 接入，不依赖 Electron WebContents。 */
export interface ExternalBrowserPageSession {
  driver: BrowserPageDriver
  visible: boolean
  viewport?: LooseOptional<BrowserViewportOptions>
  url: Nullable<string>
  title: Nullable<string>
  disposeHost?: LooseOptional<() => void>
  unsubscribeDownloads?: LooseOptional<() => void>
}

/** 统一的页面 driver 会话：webview 与外部 CDP 二选一，driver 面向多态调用。 */
export interface BrowserRuntimePageDriverSession {
  driver: BrowserPageDriver
  browserSession?: BrowserSession
  externalSession?: ExternalBrowserPageSession
}

/**
 * engines 依赖的运行时内核面。
 *
 * 约束：只放「取会话、刷状态、跨域协作、共享工具」；领域逻辑一律进各自 engine。
 * 新增成员前先问：这是不是又在把 kernel 养成第二个上帝类。
 */
export interface BrowserRuntimeKernel {
  /** 统一多态入口：优先外部 CDP 会话，否则包裹 webview driver。 */
  getLivePageDriverSession(
    sessionId: string,
    abortSignal?: AbortSignal
  ): Promise<BrowserRuntimePageDriverSession>
  /** webview 专属路径（Electron 输入合成、注入脚本等 driver 覆盖不了的能力）。 */
  getLivePageSession(sessionId: string, abortSignal?: AbortSignal): Promise<BrowserSession>
  /** 外部 CDP 会话直查；能走 driver 多态就别用这个（boundary 守卫盯着扩散）。 */
  getExternalPageSession(sessionId: string): Nullable<ExternalBrowserPageSession>
  /** 读取页面 driver 会话的最新 url/title。 */
  refreshPageDriverSessionState(
    sessionId: string,
    pageSession: BrowserRuntimePageDriverSession,
    fallbackUrl: string
  ): Promise<BrowserPageDriverState>
  /** 从 webview 会话解析当前 URL（含占位页处理）。 */
  resolveCurrentPageUrl(session: BrowserSession, fallbackUrl: string): string
  /** WebContents 是否仍在加载（含销毁兜底）。 */
  isWebContentsLoading(webContents: Electron.WebContents): boolean
  /** 把 webview 会话包成 BrowserPageDriver（多态调用面）。 */
  wrapPageDriver(sessionId: string, session: BrowserSession): BrowserPageDriver
  /** 页面 URL 变化后同步 session 站点上下文。 */
  syncSessionSiteContext(sessionId: string, url: string): void
  /** 刷新外部 CDP 会话的 url/title 缓存。 */
  refreshExternalPageState(
    sessionId: string,
    session: ExternalBrowserPageSession,
    fallbackUrl: string
  ): Promise<BrowserPageDriverState>
  /** 用页面检查结果回填外部会话缓存态。 */
  updateExternalPageStateFromInspection(
    sessionId: string,
    session: ExternalBrowserPageSession,
    inspection: unknown
  ): void
  /** 用页面脚本返回值回填外部会话缓存态。 */
  syncExternalPageStateFromScriptResult(
    sessionId: string,
    session: ExternalBrowserPageSession,
    result: unknown,
    fallbackUrl: string
  ): void
  /** 可测的延时（TimerScope 包装）。 */
  delay(ms: number): Promise<void>
}

/* ------------------------------------------------------------------ *
 * 领域共用的纯工具（原 runtime 私有方法提出，engines 与 runtime 同源使用）
 * ------------------------------------------------------------------ */

export function readFiniteNumber(value: unknown): number | undefined {
  return optionalWhen(isFiniteNumber, value)
}

export function readBoundedString(value: unknown, maxLength: number): Nullable<string> {
  if (!isString(value)) return null

  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized ? normalized.slice(0, maxLength) : null
}

export function clampNumber(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number
): number {
  if (!Number.isFinite(value)) return fallback

  return Math.min(Math.max(value as number, min), max)
}

export function clampInteger(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number
): number {
  if (!Number.isFinite(value)) return fallback

  return Math.min(Math.max(Math.round(value as number), min), max)
}

/** 页面缩放因子归一化（0.25–3，两位小数）。 */
export function clampZoomFactor(value: number | undefined, fallback: number): number {
  if (!Number.isFinite(value)) return fallback

  const normalized = Math.round((value as number) * 100) / 100
  return Math.min(Math.max(normalized, 0.25), 3)
}

/** 解析外部 CDP 会话当前 URL，必要时回退。 */
export function resolveExternalPageUrl(
  session: ExternalBrowserPageSession,
  fallbackUrl: string
): string {
  return session.url || session.driver.getURL() || fallbackUrl
}

/** 解析浏览器工作区内的相对保存路径，防目录穿越。 */
export function resolveWorkspaceFilePath(
  workspaceRoot: string,
  requestedPath: string
): {
  path: string
  relativePath: string
} {
  const trimmed = requestedPath.trim()
  if (!trimmed) {
    throw new AppError('VALIDATION', 'savePath 不能为空。')
  }

  if (isAbsolute(trimmed)) {
    throw new AppError('VALIDATION', '路径必须是当前浏览器工作区内的相对路径。')
  }

  const resolvedRoot = resolve(workspaceRoot)
  const resolvedPath = resolve(resolvedRoot, trimmed)
  const pathFromRoot = getRelativePathInsideRoot(resolvedRoot, resolvedPath)
  if (!pathFromRoot) {
    throw new AppError('PERMISSION', '路径不能离开当前浏览器工作区。')
  }

  return {
    path: resolvedPath,
    relativePath: toPortableRelativePath(pathFromRoot),
  }
}
