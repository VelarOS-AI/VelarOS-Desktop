/**
 * 陈旧模块自愈：识别「懒加载 chunk 已失效」类渲染错误并触发硬刷新恢复。
 *
 * 成因：Vite dev 的 .vite/deps 产物以 immutable + ?v=browserHash 缓存,而缓存目录可能被
 * 并行 dev 实例/重启以相同 browserHash 重写。旧 importer 引用的懒加载 chunk 文件从磁盘
 * 消失后,import() 抛 TypeError 且被浏览器 module map 永久缓存——页内重试与普通 reload
 * （命中 immutable HTTP 缓存）都不可能恢复,唯一出路是绕过 HTTP 缓存的整窗硬刷新。
 * 生产构建走 file:// 分包,常规情况下不会触发;检测按错误签名门控,不误伤其他错误。
 */
import { isPresent, isString } from '@velaros-ai/velaros/core'

import { rendererIpc, rendererIpcAvailable } from '@/ipc'

/** Chromium/WebKit/Firefox 对动态 import 加载失败的三种签名 + rollup 预载助手的错误名。 */
const StaleModuleErrorPatterns = [
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /ChunkLoadError/i,
]

/** 环路保护窗口：窗口 sessionStorage 存活于 reload 之间,近期已自愈过则不再自动刷新。 */
const RecoveryLoopGuardStorageKey = 'velaros:stale-module-recovery-at'
const RecoveryLoopGuardWindowMs = 60_000

/** 本页生命周期内是否已发出硬刷新（页面即将替换,永不复位）;供降级 UI 区分「自愈中/需手动」。 */
let recoveryInFlight = false

export function isStaleModuleRecoveryInFlight(): boolean {
  return recoveryInFlight
}

export function isStaleModuleLoadError(error: unknown): boolean {
  if (!isPresent(error)) return false

  const message =
    error instanceof Error ? `${error.name} ${error.message}` : isString(error) ? error : ''
  return StaleModuleErrorPatterns.some((pattern) => pattern.test(message))
}

function readLastRecoveryAt(): number {
  try {
    const raw = window.sessionStorage.getItem(RecoveryLoopGuardStorageKey)
    const value = raw ? Number.parseInt(raw, 10) : Number.NaN
    return Number.isFinite(value) ? value : 0
  } catch {
    // arch-guard:silent-catch-ok sessionStorage 不可用按从未恢复过处理
    return 0
  }
}

function markRecoveryAt(): void {
  try {
    window.sessionStorage.setItem(RecoveryLoopGuardStorageKey, String(Date.now()))
  } catch {
    // arch-guard:silent-catch-ok sessionStorage 不可用时放弃环路保护,但仍允许恢复。
  }
}

/** 近期（60s 内）已硬刷新过仍再次撞到陈旧模块错误——自动恢复无效,交还手动兜底。 */
export function isStaleModuleRecoveryLoopGuardActive(): boolean {
  return Date.now() - readLastRecoveryAt() < RecoveryLoopGuardWindowMs
}

/**
 * 硬刷新当前窗口（绕过 HTTP 缓存）。IPC 不可用（如组件库网页预览）时退化为普通 reload。
 * force 供用户手动触发的「重新加载」按钮跳过环路保护。
 */
export function requestStaleModuleRecovery({ force = false }: { force?: boolean } = {}): boolean {
  // force（用户手动点「重新加载」）永远放行——inFlight 的 IPC 可能已静默失败,不能吞掉显式意图。
  if (recoveryInFlight && !force) return true
  if (!force && isStaleModuleRecoveryLoopGuardActive()) return false

  recoveryInFlight = true
  markRecoveryAt()
  if (rendererIpcAvailable) {
    void rendererIpc.app.reloadWindowIgnoringCache().catch(() => {
      window.location.reload()
    })
  } else {
    window.location.reload()
  }
  return true
}

/**
 * 全局兜底监听：生产构建的 rollup 预载助手在 chunk 加载失败时派发 vite:preloadError;
 * 自愈成功则 preventDefault 阻止错误继续抛出。须在首个动态 import 调度前注册（入口顶层）。
 */
export function installStaleModuleRecoveryListener(): void {
  window.addEventListener('vite:preloadError', (event) => {
    if (requestStaleModuleRecovery()) event.preventDefault()
  })
}
