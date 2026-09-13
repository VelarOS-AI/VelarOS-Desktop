import { isAbsolute, normalize, relative, resolve, sep } from 'node:path'

import type {
  ModShellCommand,
  ModShellContributionDeclaration,
  ModShellNativeModule,
  ModShellPageItem,
  ModShellRenderer,
  ModShellSidePanelItem,
  ModShellSlotItem,
  ModShellToolCardItem,
} from '@velaros/ipc'

import type {
  ModShellActionItemDraft,
  ModShellCommandDraft,
  ModShellContributionDeclarationDraft,
  ModShellDockItemDraft,
  ModShellNativeModuleDraft,
  ModShellRendererDraft,
  ModShellT2Source,
} from './ModShellContributions'

/**
 * T2 / T3 载荷的**磁盘解析**——把草案里的 `entry`（pack 目录内的相对路径）读成正文
 * （T2 = HTML，T3 = 模块 JS）。
 *
 * 为什么单独一个文件：{@link parseModShellContributions} 是纯函数（探针直驱），而读盘是 IO。
 * 把两件事焊在一起会让解析器绑上文件系统，也会让「越界路径拒载」这条安全断言没法单测。
 * 这里的 IO 也是**注入**的（`readAsset` 端口），本模块自身只依赖 `node:path`。
 *
 * 三条防线（越界即拒载，不降级、不静默）：
 *  ① **相对路径**：绝对路径 / 盘符路径一律拒——mod 声明的是「我包里的文件」，不是「机器上的文件」；
 *  ② **目录包含**：解析后必须仍在 pack 目录内（`..` 逃逸、`./` 绕写一并挡掉）。这一层是**纯词法**的，
 *     挡不住符号链接——真实路径的包含校验由注入的 reader 在 storage 边界做（见 {@link ModShellAssetReader}）；
 *  ③ **扩展名白名单 + 体积上限**：按载荷种类取白名单（`.html`/`.htm` 或 `.js`/`.mjs`），且有字节上限。
 *
 * **为什么不给渲染进程一条读 mod 文件的 IPC**：那会开出一条「渲染层可读任意 pack 文件」的通道，
 * 它的越界防护要在跨进程边界上重做一遍，而最弱的那一份决定实际水位（§8.4 收敛铁律）。
 * 载荷在主进程读完、随 overview 快照下发，渲染侧因此只认已解析的正文字符串——**T3 的模块源码
 * 走的是与 T2 逐字相同的这条路**（10.11 判决5 同理），不为原生档开第二条跨进程读盘通道。
 */

/** 载荷种类 → 入口扩展名白名单。 */
const ModShellAssetExtensions = {
  html: ['.html', '.htm'],
  module: ['.js', '.mjs'],
} as const satisfies Record<string, readonly string[]>

type ModShellAssetKind = keyof typeof ModShellAssetExtensions

/** 入口文件体积上限（512 KiB）：沙箱面板与原生模块都不是资源分发通道。 */
export const MaxModShellAssetBytes = 512 * 1024

type ModShellAssetPathResolution = { ok: true; path: string } | { ok: false; reason: string }

/**
 * pack 目录内的相对路径 → 绝对路径；越界一律拒。
 *
 * 纯函数（只用 `node:path`），构造级探针直驱：安全断言不该依赖一个真实的文件系统才能跑。
 */
export function resolveModPackAssetPath(
  packDirectory: string,
  relativePath: string,
  kind: ModShellAssetKind
): ModShellAssetPathResolution {
  const candidate = relativePath.trim()
  const escaped = { ok: false, reason: `入口路径越出了 pack 目录：${candidate}` } as const
  const allowedExtensions: readonly string[] = ModShellAssetExtensions[kind]

  if (candidate.length === 0) return { ok: false, reason: '入口路径为空' }
  if (candidate.includes('\0')) return { ok: false, reason: '入口路径含非法字符' }
  if (isAbsolute(candidate) || /^[A-Za-z]:[\\/]/u.test(candidate))
    return {
      ok: false,
      reason: `入口路径必须是 pack 目录内的相对路径：${candidate}`,
    }

  const extension = candidate.slice(candidate.lastIndexOf('.')).toLowerCase()
  if (!allowedExtensions.includes(extension))
    return {
      ok: false,
      reason: `入口文件扩展名不在白名单 ${allowedExtensions.join('/')} 内：${candidate}`,
    }

  const packRoot = resolve(packDirectory)
  const target = resolve(packRoot, normalize(candidate))
  const inside = relative(packRoot, target)
  if (inside.length === 0 || inside.startsWith('..') || isAbsolute(inside)) return escaped
  // Windows 上 `relative` 跨盘符会给绝对路径（已被上一条挡住）；这里再挡一次分隔符异常。
  if (inside.split(sep).includes('..')) return escaped

  return { ok: true, path: target }
}

/**
 * 有界读取端口：由 ModService 注入真实读盘（`AgentModPackStore.readPackAsset`），探针注入假读。
 *
 * **符号链接那一半防线落在这里**：本模块是纯函数（只依赖 `node:path`，架构守卫禁止 kernel 层直连
 * `node:fs`），词法校验挡不住「包内一个名为 `panel.js`、实指 `~/.ssh/id_rsa` 的软链」。真实路径的
 * 包含校验只能由持有 pack 目录的 reader 在读之前做——两层各测各的：词法越界脱离文件系统单测，
 * realpath 越界在 storage 边界单测。
 */
export type ModShellAssetReader = (absolutePath: string) => Promise<string>

interface ModShellAssetResolutionContext {
  packDirectory: string
  readAsset: ModShellAssetReader
}

/** 有界读取：越界 / 超限 / 空文件 / 读不动 一律返回 null + 诊断（四种失败一条路）。 */
async function readBoundedAsset(
  relativePath: string,
  kind: ModShellAssetKind,
  what: string,
  where: string,
  context: ModShellAssetResolutionContext,
  diagnostics: string[]
): Promise<Nullable<string>> {
  const resolved = resolveModPackAssetPath(context.packDirectory, relativePath, kind)
  if (!resolved.ok) {
    diagnostics.push(`${where} 的 ${what} 入口被拒载：${resolved.reason}`)
    return null
  }
  try {
    const text = await context.readAsset(resolved.path)
    if (Buffer.byteLength(text, 'utf8') > MaxModShellAssetBytes) {
      diagnostics.push(`${where} 的 ${what} 入口超过 ${MaxModShellAssetBytes} 字节上限，已跳过。`)
      return null
    }
    if (text.trim().length === 0) {
      diagnostics.push(`${where} 的 ${what} 入口是空文件，已跳过。`)
      return null
    }
    return text
  } catch (error) {
    diagnostics.push(
      `${where} 的 ${what} 入口读取失败，已跳过：${error instanceof Error ? error.message : String(error)}`
    )
    return null
  }
}

async function resolveT2Source(
  source: ModShellT2Source,
  where: string,
  context: ModShellAssetResolutionContext,
  diagnostics: string[]
): Promise<Nullable<string>> {
  if (source.kind === 'inline') return source.html

  return readBoundedAsset(source.path, 'html', 't2', where, context, diagnostics)
}

async function resolveNativeModule(
  module: ModShellNativeModuleDraft,
  where: string,
  context: ModShellAssetResolutionContext,
  diagnostics: string[]
): Promise<Nullable<ModShellNativeModule>> {
  const source = await readBoundedAsset(
    module.entry,
    'module',
    't3 模块',
    where,
    context,
    diagnostics
  )
  if (source === null) return null

  // 与解析期草案同形：没声明导出名就不带 exportName 键。
  const resolved: ModShellNativeModule = { moduleId: module.moduleId, source }
  if (module.exportName) resolved.exportName = module.exportName
  return resolved
}

async function resolveRenderer(
  renderer: ModShellRendererDraft,
  where: string,
  context: ModShellAssetResolutionContext,
  diagnostics: string[]
): Promise<Nullable<ModShellRenderer>> {
  if (renderer.tier === 't1') return renderer
  if (renderer.tier === 't2') {
    const html = await resolveT2Source(renderer.source, where, context, diagnostics)
    return html === null ? null : { tier: 't2', html }
  }

  const module = await resolveNativeModule(renderer.module, where, context, diagnostics)
  return module === null ? null : { tier: 't3', module }
}

/**
 * 命令里的 `code-handler` 模块。
 *
 * 读不动就**整条贡献丢弃**（返回 null），不降级成「按钮还在但点了没反应」——死按钮是最难查的
 * 一类 mod 故障，用户会以为产品坏了。
 */
async function resolveCommand(
  command: ModShellCommandDraft,
  where: string,
  context: ModShellAssetResolutionContext,
  diagnostics: string[]
): Promise<Nullable<ModShellCommand>> {
  if (command.kind !== 'code-handler') return command

  const module = await resolveNativeModule(command.module, where, context, diagnostics)
  return module === null ? null : { kind: 'code-handler', module }
}

async function resolveCommandItems<TItem extends { id: string; command: ModShellCommandDraft }>(
  items: readonly TItem[],
  axis: string,
  context: ModShellAssetResolutionContext,
  diagnostics: string[]
): Promise<Array<Omit<TItem, 'command'> & { command: ModShellCommand }>> {
  const resolved: Array<Omit<TItem, 'command'> & { command: ModShellCommand }> = []
  for (const item of items) {
    const command = await resolveCommand(
      item.command,
      `ui.${axis}[${item.id}]`,
      context,
      diagnostics
    )
    if (command) resolved.push({ ...item, command })
  }
  return resolved
}

interface ModShellAssetResolutionResult {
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

  const dock = await resolveCommandItems<ModShellDockItemDraft>(
    draft.dock,
    'dock',
    context,
    diagnostics
  )
  const actions = await resolveCommandItems<ModShellActionItemDraft>(
    draft.actions,
    'actions',
    context,
    diagnostics
  )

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

  const pages: ModShellPageItem[] = []
  for (const page of draft.pages) {
    const renderer = await resolveRenderer(
      page.renderer,
      `ui.pages[${page.id}]`,
      context,
      diagnostics
    )
    if (renderer) pages.push({ ...page, renderer })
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

  const slots: ModShellSlotItem[] = []
  for (const slot of draft.slots) {
    const module = await resolveNativeModule(
      slot.module,
      `ui.slots[${slot.slotId}]`,
      context,
      diagnostics
    )
    if (module) slots.push({ slotId: slot.slotId, module })
  }

  if (
    dock.length === 0 &&
    actions.length === 0 &&
    sidePanels.length === 0 &&
    pages.length === 0 &&
    toolCards.length === 0 &&
    slots.length === 0
  )
    return { declaration: null, diagnostics }

  return { declaration: { dock, actions, sidePanels, pages, toolCards, slots }, diagnostics }
}
