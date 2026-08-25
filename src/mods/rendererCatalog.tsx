import {
  type ComponentProps,
  type ComponentType,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import type { AppLocale } from '@velaros-ai/agent/protocol'
import { AppError } from '@velaros-ai/core/error'
import type {
  ConversationRenderSlots,
  ConversationStickyDockContent,
  FileChangeSummaryListEntry,
} from '@velaros-ai/ui/conversation'
import type { ToolRenderRegistration } from '@velaros-ai/ui/conversation/tool-render'

import type { AgentEngineId, SystemModOverview } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { desktopModReleaseProfile } from '@shared/mods/DesktopModReleaseProfile'
import type { SettingsContribution } from '@components/settings/registry/settingsContributionRegistry'
import type { ChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import {
  type CodeViewerPreviewRendererRegistration,
  CodeViewerPreviewRendererRegistry,
} from '@/features/codeViewer/codeViewerPreviewRegistry'
import type { CodeViewerAuxiliaryTab } from '@/features/codeViewer/codeViewerTypes'
import {
  isAgentModActiveInOverview,
  readShellModOverviewSnapshot,
  useShellModOverview,
} from '@/features/shell/contributions/useShellContributions'
import type { PageDefinition } from '@/pages/registry/pageTypes'

import { DesktopBuildTimeRendererContributions } from '../composition/buildTimeMods/renderer'

import { AgentEnginesRendererContribution } from './agent-engines/renderer/contribution'
import { BrowserRendererContribution } from './browser/renderer/contribution'
import type { ChatBrowserStageEntryPoint } from './browser/renderer/features/chat/ChatBrowserStageEntryPoint'
import { CliConnectorsRendererContribution } from './cli-connectors/renderer/contribution'
import { ComputerUseRendererContribution } from './computer-use/renderer/contribution'
import { FeedbackRendererContribution } from './feedback/renderer/contribution'
import { FlaggedTasksRendererContribution } from './flagged-tasks/renderer/contribution'
import { ImageGenerationRendererContribution } from './image-generation/renderer/contribution'
import { MemoryRendererContribution } from './memory/renderer/contribution'
import { OfficeRendererContribution } from './office/renderer/contribution'
import { ProjectRendererContribution } from './project/renderer/contribution'
import { ScheduledTasksRendererContribution } from './scheduled-tasks/renderer/contribution'
import { SystemRendererContribution } from './system/renderer/contribution'
import { VideoGenerationRendererContribution } from './video-generation/renderer/contribution'
import { WebAgentBridgeRendererContribution } from './web-agent-bridge/renderer/contribution'
import { WebSearchRendererContribution } from './web-search/renderer/contribution'
import { DesktopOfficialModIds } from './identityCatalog'

export interface DesktopRendererRuntimeProviderContribution {
  readonly id: string
  readonly Provider: ComponentType<{ readonly children: ReactNode }>
}

export interface DesktopRendererSpecialWindowContribution {
  readonly id: string
  readonly match: (location: Location) => Nullable<{ readonly locale: AppLocale }>
  readonly Component: ComponentType
}

export type DesktopRendererSidebarSlotContribution =
  | {
      readonly id: string
      readonly location: 'account-footer'
      readonly Component: ComponentType
    }
  | {
      readonly id: string
      readonly location: 'session-list-before'
      readonly Component: ComponentType<{ readonly onNavigateChat: () => void }>
    }

export type DesktopRendererBrandIconRequest =
  | { readonly kind: 'browser'; readonly size?: number | string }
  | { readonly kind: 'agent-engine'; readonly engineId: AgentEngineId; readonly size?: number }

export interface DesktopRendererBrandContribution {
  readonly id: string
  readonly renderIcon: (request: DesktopRendererBrandIconRequest) => Nullable<ReactElement>
}

export interface DesktopRendererWorkspaceStageRenderContext {
  readonly kind: 'project' | 'system'
  readonly instanceKey: string
  readonly sessionId: string
  readonly workspaceRootPath: Nullable<string>
  readonly auxiliaryTabs: CodeViewerAuxiliaryTab[]
  readonly requestedWorkspacePath: Nullable<string>
  readonly requestedSystemWorkspacePath: Nullable<string>
  readonly requestedFileChangeEntry: Nullable<FileChangeSummaryListEntry>
  readonly requestedReviewFileChangeEntries: Nullable<FileChangeSummaryListEntry[]>
  readonly embeddedChrome: {
    readonly filePanelWidth: number
    readonly isFilePanelInline: boolean
    readonly isFilePanelOpen: boolean
    readonly onFilePanelResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  }
  readonly onFileActionsChange: (actions: ChatWorkspaceStageFileActions) => void
  readonly onRequestedFileChangeConsumed: () => void
  readonly onRequestedReviewFileChangesConsumed: () => void
  readonly onRequestedWorkspacePathConsumed?: () => void
  readonly onRequestedSystemWorkspacePathConsumed?: () => void
  readonly onStageHasEditorTabsChange: (hasTabs: boolean) => void
  readonly onStageAuxiliaryTabsInactive: () => void
}

export interface DesktopRendererWorkspaceStageContribution {
  readonly id: string
  readonly kind: DesktopRendererWorkspaceStageRenderContext['kind']
  readonly render: (context: DesktopRendererWorkspaceStageRenderContext) => ReactElement
}

export interface DesktopRendererChatSessionBoundaryContribution {
  readonly id: string
  readonly Boundary: ComponentType<{ readonly children: ReactNode }>
}

export interface DesktopRendererTopBarStatusContribution {
  readonly id: string
  readonly render: (context: {
    readonly sessionId: string
    readonly space: WorkspaceSpaceKind
  }) => Nullable<ReactElement>
}

export interface DesktopRendererWorkspaceCreationDialogContribution {
  readonly id: string
  readonly kind: 'agent-engine'
  readonly render: (context: {
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly onConfirm: (engineId: AgentEngineId, workspaceRoot: string) => Promise<void>
  }) => ReactElement
}

export interface DesktopRendererWorkspaceSetupPlaceholderContribution {
  readonly id: string
  readonly kind: 'project'
  readonly render: (context: {
    readonly onCreateFolder: (name: string) => Promise<void>
    readonly onOpenFolder: () => Promise<void>
  }) => ReactElement
}

export interface DesktopRendererBrowserWorkspaceSurfaceContribution {
  readonly id: string
  readonly kind: 'browser'
  readonly Component: ComponentType<ComponentProps<typeof ChatBrowserStageEntryPoint>>
}

export interface DesktopRendererNavigationEffectContribution {
  readonly id: string
  /** 用户回到 Host 页面或普通会话时，清理 Mod 私有的临时选择态。 */
  readonly onLeaveCustomSession: () => void
}

type DesktopConversationCardRenderer = (
  content: ConversationStickyDockContent
) => Nullable<ReactElement>

export type DesktopConversationRenderSlots = Readonly<
  Omit<Partial<ConversationRenderSlots>, 'conversationCardContent' | 'stickyDockItemContent'> & {
    conversationCardContent?: DesktopConversationCardRenderer
    stickyDockItemContent?: DesktopConversationCardRenderer
  }
>

/**
 * 官方 Mod 的 renderer 贡献闭包。
 *
 * 所有官方 Mod 都必须导出这个完整形状；当前没有能力的轴也显式给空数组/空对象。Host 只消费本
 * catalog 的聚合结果，不再逐个 import 某个 Mod。尚未迁移的 composer executor 会在公开宿主 props
 * 契约确定后继续加在这个形状上，不另造一套注册机制。
 */
export interface DesktopRendererModContribution {
  readonly modId: string
  /** owner 由 catalog 按 modId 注入，贡献方只声明页面本身。 */
  readonly pages: ReadonlyArray<Omit<PageDefinition, 'ownerModId'>>
  readonly settingsSections: readonly SettingsContribution[]
  /** 官方 Mod 自有工具的原生结果卡；历史消息在 Mod 停用后仍保持可读。 */
  readonly toolRenderers?: readonly ToolRenderRegistration[]
  readonly sidebarSlots: readonly DesktopRendererSidebarSlotContribution[]
  readonly conversationRenderSlots: DesktopConversationRenderSlots
  readonly runtimeProviders: readonly DesktopRendererRuntimeProviderContribution[]
  readonly specialWindows: readonly DesktopRendererSpecialWindowContribution[]
  readonly brand: readonly DesktopRendererBrandContribution[]
  readonly workspaceStages: readonly DesktopRendererWorkspaceStageContribution[]
  readonly chatSessionBoundaries: readonly DesktopRendererChatSessionBoundaryContribution[]
  readonly topBarStatus: readonly DesktopRendererTopBarStatusContribution[]
  readonly workspaceCreationDialogs: readonly DesktopRendererWorkspaceCreationDialogContribution[]
  readonly workspaceSetupPlaceholders: readonly DesktopRendererWorkspaceSetupPlaceholderContribution[]
  readonly browserWorkspaceSurfaces: readonly DesktopRendererBrowserWorkspaceSurfaceContribution[]
  readonly navigationEffects: readonly DesktopRendererNavigationEffectContribution[]
  /** 文件查看器只认注册器；Office/PDF/Notebook 等格式实现由 Mod 贡献。 */
  readonly codeViewerPreviewRenderers: readonly CodeViewerPreviewRendererRegistration[]
}

/**
 * renderer 侧官方 Mod 的唯一完整名单。每一项的 modId 都来自对应 manifest 常量；不维护第二份 id
 * 字符串表。主/renderer catalog 的同构守卫可以直接消费这份未裁剪清单。
 */
export const DesktopOfficialRendererModContributions: readonly DesktopRendererModContribution[] =
  Object.freeze([
    SystemRendererContribution,
    ProjectRendererContribution,
    BrowserRendererContribution,
    FlaggedTasksRendererContribution,
    FeedbackRendererContribution,
    MemoryRendererContribution,
    OfficeRendererContribution,
    ComputerUseRendererContribution,
    CliConnectorsRendererContribution,
    WebSearchRendererContribution,
    ImageGenerationRendererContribution,
    VideoGenerationRendererContribution,
    AgentEnginesRendererContribution,
    WebAgentBridgeRendererContribution,
    ScheduledTasksRendererContribution,
  ] satisfies readonly DesktopRendererModContribution[])

const officialRendererModIds = new Set(
  DesktopOfficialRendererModContributions.map(({ modId }) => modId)
)
if (
  officialRendererModIds.size !== DesktopOfficialModIds.length ||
  DesktopOfficialModIds.some((id) => !officialRendererModIds.has(id))
)
  throw new AppError(
    'VALIDATION',
    'Desktop 官方 Mod 的环境中立 catalog 与 renderer contribution catalog 不同构。'
  )

const releaseConfiguredMods = desktopModReleaseProfile.mods as Readonly<
  Partial<Record<string, boolean>>
>

function isRendererContributionDelivered(contribution: DesktopRendererModContribution): boolean {
  const published = releaseConfiguredMods[contribution.modId]
  return published === undefined || import.meta.env.DEV || published
}

/** 当前构建实际携带的 renderer 贡献；可配置 Mod 与主进程共用 release-mods.json 裁剪。 */
export const DesktopRendererModContributions: readonly DesktopRendererModContribution[] =
  Object.freeze([
    ...DesktopOfficialRendererModContributions.filter(isRendererContributionDelivered),
    ...DesktopBuildTimeRendererContributions,
  ])

function assertUniqueIds(axis: string, entries: ReadonlyArray<{ readonly id: string }>): void {
  const seen = new Set<string>()
  for (const entry of entries) {
    if (seen.has(entry.id)) {
      throw new AppError('VALIDATION', `renderer Mod 贡献 ${axis} id 重复：${entry.id}`)
    }
    seen.add(entry.id)
  }
}

export const DesktopModPages = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, pages }) =>
    pages.map((page) => ({ ...page, ownerModId: modId }))
  )
)
export const DesktopModSettingsSections = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, settingsSections }) =>
    settingsSections.map((section) =>
      section.source === null ? { ...section, source: { modId, modName: modId } } : section
    )
  )
)
export const DesktopModToolRenderers = Object.freeze(
  DesktopRendererModContributions.flatMap(({ toolRenderers }) => toolRenderers ?? [])
)
const DesktopModSidebarSlots = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, sidebarSlots }) =>
    sidebarSlots.map((slot) => ({ ...slot, ownerModId: modId }))
  )
)
const DesktopModRuntimeProviderContributions = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, runtimeProviders }) =>
    runtimeProviders.map((provider) => ({ ...provider, ownerModId: modId }))
  )
)
const DesktopModSpecialWindows = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, specialWindows }) =>
    specialWindows.map((window) => ({ ...window, ownerModId: modId }))
  )
)
const DesktopModBrandContributions = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, brand }) =>
    brand.map((contribution) => ({ ...contribution, ownerModId: modId }))
  )
)
const DesktopModWorkspaceStages = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, workspaceStages }) =>
    workspaceStages.map((stage) => ({ ...stage, ownerModId: modId }))
  )
)
const DesktopModChatSessionBoundaryContributions = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, chatSessionBoundaries }) =>
    chatSessionBoundaries.map((boundary) => ({ ...boundary, ownerModId: modId }))
  )
)
const DesktopModTopBarStatusContributions = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, topBarStatus }) =>
    topBarStatus.map((status) => ({ ...status, ownerModId: modId }))
  )
)
const DesktopModWorkspaceCreationDialogs = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, workspaceCreationDialogs }) =>
    workspaceCreationDialogs.map((dialog) => ({ ...dialog, ownerModId: modId }))
  )
)
const DesktopModWorkspaceSetupPlaceholders = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, workspaceSetupPlaceholders }) =>
    workspaceSetupPlaceholders.map((placeholder) => ({ ...placeholder, ownerModId: modId }))
  )
)
const DesktopModBrowserWorkspaceSurfaces = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, browserWorkspaceSurfaces }) =>
    browserWorkspaceSurfaces.map((surface) => ({ ...surface, ownerModId: modId }))
  )
)
const DesktopModNavigationEffects = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, navigationEffects }) =>
    navigationEffects.map((effect) => ({ ...effect, ownerModId: modId }))
  )
)
const DesktopModCodeViewerPreviewRenderers = Object.freeze(
  DesktopRendererModContributions.flatMap(({ modId, codeViewerPreviewRenderers }) =>
    codeViewerPreviewRenderers.map((renderer) => ({
      id: renderer.id,
      ownerModId: modId,
      renderer: {
        ...renderer,
        isAvailable: () => isDesktopRendererModActive(modId),
      },
    }))
  )
)

function isDesktopRendererModActive(modId: string): boolean {
  return isAgentModActiveInOverview(readShellModOverviewSnapshot(), modId)
}

assertUniqueIds('page', DesktopModPages)
assertUniqueIds('settings', DesktopModSettingsSections)
assertUniqueIds('sidebar', DesktopModSidebarSlots)
assertUniqueIds('runtime-provider', DesktopModRuntimeProviderContributions)
assertUniqueIds('special-window', DesktopModSpecialWindows)
assertUniqueIds('brand', DesktopModBrandContributions)
assertUniqueIds('workspace-stage', DesktopModWorkspaceStages)
assertUniqueIds('chat-session-boundary', DesktopModChatSessionBoundaryContributions)
assertUniqueIds('top-bar-status', DesktopModTopBarStatusContributions)
assertUniqueIds('workspace-creation-dialog', DesktopModWorkspaceCreationDialogs)
assertUniqueIds('workspace-setup-placeholder', DesktopModWorkspaceSetupPlaceholders)
assertUniqueIds('browser-workspace-surface', DesktopModBrowserWorkspaceSurfaces)
assertUniqueIds('navigation-effect', DesktopModNavigationEffects)
assertUniqueIds('code-viewer-preview-renderer', DesktopModCodeViewerPreviewRenderers)

for (const { renderer } of DesktopModCodeViewerPreviewRenderers)
  CodeViewerPreviewRendererRegistry.register(renderer)

function collectDesktopModConversationRenderSlots(): Readonly<Partial<ConversationRenderSlots>> {
  const owners = new Map<string, string>()
  const slots: Record<string, unknown> = {}

  for (const contribution of DesktopRendererModContributions) {
    for (const [slot, renderer] of Object.entries(contribution.conversationRenderSlots)) {
      // 会话卡片按 typed content.kind 竞争多实现 resolver；其他具名槽只能有一个 owner。
      if (
        slot === 'conversationCardContent' ||
        slot === 'stickyDockItemContent' ||
        !renderer
      )
        continue
      const previousOwner = owners.get(slot)
      if (previousOwner) {
        throw new AppError(
          'VALIDATION',
          `renderer Mod 会话槽重复：${slot}（${previousOwner} / ${contribution.modId}）`
        )
      }
      owners.set(slot, contribution.modId)
      slots[slot] = (...args: unknown[]) =>
        isDesktopRendererModActive(contribution.modId)
          ? (renderer as (...rendererArgs: unknown[]) => unknown)(...args)
          : null
    }
  }

  return Object.freeze(slots) as Readonly<Partial<ConversationRenderSlots>>
}

export const DesktopModConversationRenderSlots = collectDesktopModConversationRenderSlots()

const DesktopModConversationCardRenderers = DesktopRendererModContributions.flatMap(
  ({ modId, conversationRenderSlots }) => {
    const render =
      conversationRenderSlots.conversationCardContent ??
      conversationRenderSlots.stickyDockItemContent
    return render ? [{ ownerModId: modId, render }] : []
  }
)

export function renderDesktopModConversationCard(
  content: ConversationStickyDockContent
): Nullable<ReactElement> {
  for (const { ownerModId, render } of DesktopModConversationCardRenderers) {
    if (!isDesktopRendererModActive(ownerModId)) continue
    const rendered = render(content)
    if (rendered) return rendered
  }
  return null
}

export function DesktopModRuntimeProviders({
  children,
}: {
  readonly children: ReactNode
}): ReactElement {
  const overview = useShellModOverview()
  let content = children
  const providers = DesktopModRuntimeProviderContributions.filter(({ ownerModId }) =>
    isAgentModActiveInOverview(overview, ownerModId)
  )
  for (const { Provider } of [...providers].reverse()) {
    content = <Provider>{content}</Provider>
  }
  return <>{content}</>
}

export interface DesktopResolvedModSpecialWindow {
  readonly id: string
  readonly locale: AppLocale
  readonly element: ReactElement
}

export function resolveDesktopModSpecialWindow(
  overview: LooseOptional<SystemModOverview>
): Nullable<DesktopResolvedModSpecialWindow> {
  const matches = DesktopModSpecialWindows.flatMap((contribution) => {
    if (!isAgentModActiveInOverview(overview, contribution.ownerModId)) return []
    const match = contribution.match(globalThis.location)
    return match ? [{ contribution, match }] : []
  })
  if (matches.length > 1) {
    throw new AppError(
      'VALIDATION',
      `多个 renderer Mod 同时接管窗口：${matches.map(({ contribution }) => contribution.id).join(', ')}`
    )
  }
  const resolved = matches[0]
  if (!resolved) return null

  const { Component } = resolved.contribution
  return {
    id: resolved.contribution.id,
    locale: resolved.match.locale,
    element: <Component />,
  }
}

export function DesktopModSidebarAccountFooterSlots(): ReactElement {
  const overview = useShellModOverview()
  const slots = DesktopModSidebarSlots.filter(
    (
      slot
    ): slot is Extract<DesktopRendererSidebarSlotContribution, { location: 'account-footer' }> & {
      readonly ownerModId: string
    } => slot.location === 'account-footer' && isAgentModActiveInOverview(overview, slot.ownerModId)
  )
  return (
    <>
      {slots.map(({ id, Component }) => (
        <Component key={id} />
      ))}
    </>
  )
}

export function DesktopModSidebarSessionListBeforeSlots({
  onNavigateChat,
}: {
  readonly onNavigateChat: () => void
}): ReactElement {
  const overview = useShellModOverview()
  const slots = DesktopModSidebarSlots.filter(
    (
      slot
    ): slot is Extract<
      DesktopRendererSidebarSlotContribution,
      { location: 'session-list-before' }
    > & { readonly ownerModId: string } =>
      slot.location === 'session-list-before' &&
      isAgentModActiveInOverview(overview, slot.ownerModId)
  )
  return (
    <>
      {slots.map(({ id, Component }) => (
        <Component key={id} onNavigateChat={onNavigateChat} />
      ))}
    </>
  )
}

export function renderDesktopModBrandIcon(
  request: DesktopRendererBrandIconRequest
): Nullable<ReactElement> {
  for (const contribution of DesktopModBrandContributions) {
    if (!isDesktopRendererModActive(contribution.ownerModId)) continue
    const icon = contribution.renderIcon(request)
    if (icon) return icon
  }
  return null
}

export function renderDesktopModWorkspaceStage(
  context: DesktopRendererWorkspaceStageRenderContext
): Nullable<ReactElement> {
  const stages = DesktopModWorkspaceStages.filter(
    ({ kind, ownerModId }) => kind === context.kind && isDesktopRendererModActive(ownerModId)
  )
  if (stages.length > 1) {
    throw new AppError(
      'VALIDATION',
      `多个 renderer Mod 同时接管 ${context.kind} workspace stage：${stages.map(({ id }) => id).join(', ')}`
    )
  }
  return stages[0]?.render(context) ?? null
}

export function DesktopModChatSessionBoundaries({
  children,
}: {
  readonly children: ReactNode
}): ReactElement {
  const overview = useShellModOverview()
  let content = children
  const boundaries = DesktopModChatSessionBoundaryContributions.filter(({ ownerModId }) =>
    isAgentModActiveInOverview(overview, ownerModId)
  )
  for (const { Boundary } of [...boundaries].reverse()) {
    content = <Boundary>{content}</Boundary>
  }
  return <>{content}</>
}

export function renderDesktopModTopBarStatus(context: {
  readonly sessionId: string
  readonly space: WorkspaceSpaceKind
}): Nullable<ReactElement> {
  const rendered = DesktopModTopBarStatusContributions.flatMap((contribution) => {
    if (!isDesktopRendererModActive(contribution.ownerModId)) return []
    const status = contribution.render(context)
    return status ? [status] : []
  })
  return rendered.length > 0 ? <>{rendered}</> : null
}

export function renderDesktopModWorkspaceCreationDialog(context: {
  readonly kind: 'agent-engine'
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onConfirm: (engineId: AgentEngineId, workspaceRoot: string) => Promise<void>
}): Nullable<ReactElement> {
  const dialogs = DesktopModWorkspaceCreationDialogs.filter(
    ({ kind, ownerModId }) => kind === context.kind && isDesktopRendererModActive(ownerModId)
  )
  if (dialogs.length > 1) {
    throw new AppError(
      'VALIDATION',
      `多个 renderer Mod 同时接管 ${context.kind} workspace creation dialog`
    )
  }
  return dialogs[0]?.render(context) ?? null
}

export function renderDesktopModWorkspaceSetupPlaceholder(context: {
  readonly kind: 'project'
  readonly onCreateFolder: (name: string) => Promise<void>
  readonly onOpenFolder: () => Promise<void>
}): Nullable<ReactElement> {
  const placeholders = DesktopModWorkspaceSetupPlaceholders.filter(
    ({ kind, ownerModId }) => kind === context.kind && isDesktopRendererModActive(ownerModId)
  )
  if (placeholders.length > 1) {
    throw new AppError(
      'VALIDATION',
      `多个 renderer Mod 同时接管 ${context.kind} workspace setup placeholder`
    )
  }
  return placeholders[0]?.render(context) ?? null
}

export function DesktopModBrowserWorkspaceSurface(
  props: ComponentProps<typeof ChatBrowserStageEntryPoint>
): Nullable<ReactElement> {
  const overview = useShellModOverview()
  const surfaces = DesktopModBrowserWorkspaceSurfaces.filter(
    ({ kind, ownerModId }) => kind === 'browser' && isAgentModActiveInOverview(overview, ownerModId)
  )
  if (surfaces.length > 1) {
    throw new AppError('VALIDATION', '多个 renderer Mod 同时接管 browser workspace surface')
  }
  const Surface = surfaces[0]?.Component
  return Surface ? <Surface {...props} /> : null
}

export function notifyDesktopModsLeavingCustomSession(): void {
  // 离开/停用时的清理钩必须即使 owner 刚被关闭也能收尾，它不是可见 UI 贡献。
  for (const effect of DesktopModNavigationEffects) effect.onLeaveCustomSession()
}
