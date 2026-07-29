import { isAbsolute, normalize, relative, resolve, sep } from 'node:path'

import type {
  ModShellContributionDeclaration,
  ModShellRenderer,
  ModShellSidePanelItem,
  ModShellToolCardItem,
} from '@velaros/ipc'

import type {
  ModShellContributionDeclarationDraft,
  ModShellRendererDraft,
  ModShellT2Source,
} from './ModShellContributions'

/**
 * T2 载荷的**磁盘解析**——把草案里的 `entry`（pack 目录内的相对路径）读成 HTML 正文。
 *
 * 为什么单独一个文件：{@link parseModShellContributions} 是纯函数（探针直驱），而读盘是 IO。
 * 把两件事焊在一起会让解析器绑上文件系统，也会让「越界路径拒载」这条安全断言没法单测。
 * 这里的 IO 也是**注入**的（`readAsset` 端口），本模块自身只依赖 `node:path`。
 *
 * 三条防线（越界即拒载，不降级、不静默）：
 *  ① **相对路径**：绝对路径 / 盘符路径一律拒——mod 声明的是「我包里的文件」，不是「机器上的文件」；
 *  ② **目录包含**：解析后必须仍在 pack 目录内（`..` 逃逸、符号链接式写法一并挡掉）；
 *  ③ **扩展名白名单 + 体积上限**：只读 `.html` / `.htm`，且有字节上限。
 *
 * **为什么不给渲染进程一条读 mod 文件的 IPC**：那会开出一条「渲染层可读任意 pack 文件」的通道，
 * 它的越界防护要在跨进程边界上重做一遍，而最弱的那一份决定实际水位（§8.4 收敛铁律）。
 * 载荷在主进程读完、随 overview 快照下发，渲染侧因此只认已解析的 HTML 字符串。
 */

/** T2 入口文件的扩展名白名单。 */
const AllowedModShellAssetExtensions: readonly string[] = ['.html', '.htm']

/** T2 入口文件体积上限（512 KiB）：沙箱面板不是资源分发通道。 */
export const MaxModShellAssetBytes = 512 * 1024

export type ModShellAssetPathResolution =
  | { ok: true; path: string }
  | { ok: false; reason: string }

/**
 * pack 目录内的相对路径 → 绝对路径；越界一律拒。
 *
 * 纯函数（只用 `node:path`），构造级探针直驱：安全断言不该依赖一个真实的文件系统才能跑。
 */
export function resolveModPackAssetPath(
  packDirectory: string,
  relativePath: string
): ModShellAssetPathResolution {
  const candidate = relativePath.trim()
  const escaped = { ok: false, reason: `入口路径越出了 pack 目录：${candidate}` } as const

  if (candidate.length === 0) return { ok: false, reason: '入口路径为空' }
  if (candidate.includes('\0')) return { ok: false, reason: '入口路径含非法字符' }
  if (isAbsolute(candidate) || /^[A-Za-z]:[\\/]/u.test(candidate)) return {
      ok: false,
      reason: `入口路径必须是 pack 目录内的相对路径：${candidate}`,
    }

  const extension = candidate.slice(candidate.lastIndexOf('.')).toLowerCase()
  if (!AllowedModShellAssetExtensions.includes(extension)) return {
      ok: false,
      reason: `入口文件扩展名不在白名单 ${AllowedModShellAssetExtensions.join('/')} 内：${candidate}`,
    }

  const packRoot = resolve(packDirectory)
  const target = resolve(packRoot, normalize(candidate))
  const inside = relative(packRoot, target)
  if (inside.length === 0 || inside.startsWith('..') || isAbsolute(inside)) return escaped
  // Windows 上 `relative` 跨盘符会给绝对路径（已被上一条挡住）；这里再挡一次分隔符异常。
  if (inside.split(sep).includes('..')) return escaped

  return { ok: true, path: target }
}

/** 有界读取端口：由 ModService 注入真实 `readFile`，探针注入假读。 */
export type ModShellAssetReader = (absolutePath: string) => Promise<string>

export interface ModShellAssetResolutionContext {
  packDirectory: string
  readAsset: ModShellAssetReader
}

async function resolveT2Source(
  source: ModShellT2Source,
  where: string,
  context: ModShellAssetResolutionContext,
  diagnostics: string[]
): Promise<Nullable<string>> {
  if (source.kind === 'inline') return source.html

  const resolved = resolveModPackAssetPath(context.packDirectory, source.path)
  if (!resolved.ok) {
    diagnostics.push(`${where} 的 t2 入口被拒载：${resolved.reason}`)
    return null
  }
  try {
    const html = await context.readAsset(resolved.path)
    if (Buffer.byteLength(html, 'utf8') > MaxModShellAssetBytes) {
      diagnostics.push(
        `${where} 的 t2 入口超过 ${MaxModShellAssetBytes} 字节上限，已跳过。`
      )
      return null
    }
    if (html.trim().length === 0) {
      diagnostics.push(`${where} 的 t2 入口是空文件，已跳过。`)
      return null
    }
    return html
  } catch (error) {
    diagnostics.push(
      `${where} 的 t2 入口读取失败，已跳过：${error instanceof Error ? error.message : String(error)}`
    )
    return null
  }
}

async function resolveRenderer(
  renderer: ModShellRendererDraft,
  where: string,
  context: ModShellAssetResolutionContext,
  diagnostics: string[]
): Promise<Nullable<ModShellRenderer>> {
  if (renderer.tier !== 't2') return renderer

  const html = await resolveT2Source(renderer.source, where, context, diagnostics)
  return html === null ? null : { tier: 't2', html }
}

export interface ModShellAssetResolutionResult {
  declaration: Nullable<ModShellContributionDeclaration>
  diagnostics: readonly string[]
}

/**
 * 草案 → 可下发声明：解析所有 T2 入口，读不动 / 越界的贡献**整条丢弃**。
 *
 * 为什么丢弃而不是降级成空面板：空面板是「点开什么都没有」，用户会当产品坏了；
 * 丢弃 + 诊断则在 mod 注册表页有据可查（拒载优先于静默降级，§3.4 C26）。
 */
export async function resolveModShellContributionAssets(
  draft: Nullable<ModShellContributionDeclarationDraft>,
  context: ModShellAssetResolutionContext
): Promise<ModShellAssetResolutionResult> {
  const diagnostics: string[] = []
  if (!draft) return { declaration: null, diagnostics }

  const sidePanels: ModShellSidePanelItem[] = []
  for (const panel of draft.sidePanels) {
    const renderer = await resolveRenderer(
      panel.renderer,
      `ui.sidePanels[${panel.id}]`,
      context,
      diagnostics
    )
    if (renderer) sidePanels.push({ ...panel, renderer })
  }

  const toolCards: ModShellToolCardItem[] = []
  for (const card of draft.toolCards) {
    const renderer = await resolveRenderer(
      card.renderer,
      `ui.toolCards[${card.toolName}]`,
      context,
      diagnostics
    )
    if (renderer) toolCards.push({ ...card, renderer })
  }

  if (
    draft.dock.length === 0
    && draft.actions.length === 0
    && sidePanels.length === 0
    && toolCards.length === 0
  ) return { declaration: null, diagnostics }

  return {
    declaration: { dock: draft.dock, actions: draft.actions, sidePanels, toolCards },
    diagnostics,
  }
}
