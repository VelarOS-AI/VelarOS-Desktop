import { isString, toNullable } from '@velaros-ai/core'

import {
  buildWorkspaceSpaceRecord,
  type SpaceAvailability,
  type SpaceBinding,
  type SpaceDescriptor,
  spaceRegistry,
  type SpaceToolScope,
} from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { MessageKey } from '@/i18n'

/**
 * 工作区分类的前端视图描述符——从 core `SpaceDescriptor` 注册表**派生**（宪章 §2 空间可组装
 * 阶段②），不再平行手写文案表：labelKey/hintKey/startTitleKey 直接取自 core descriptor 的
 * `text` 三件套，能力位从 `binding` 语义派生。接入新工作区 = 在 core 注册一份 descriptor，
 * 本文件零改动（图标经 `WorkspaceSpaceIcon` 的 iconName 语义名映射）。
 */
export interface WorkspaceSpaceDescriptor {
  kind: WorkspaceSpaceKind
  /** 分类名（如「日常任务」）——切换器分段、下拉条目、会话来源标签共用。 */
  labelKey: MessageKey
  /** 定位说明（如「处理日常事务与轻量编码」）——悬浮提示等场景使用。 */
  hintKey: MessageKey
  /** 空会话落地页标题——明确当前工作区的任务边界。 */
  startTitleKey: MessageKey
  /** 成员绑定语义（root|site|none）——空间身份判定的查表出口。 */
  binding: SpaceBinding
  /** 产品入口暴露档——切换器据此区分常设空间与启用后才出现的空间。 */
  availability: SpaceAvailability
  /** 工具作用域——renderer 的产品语义分派不再反向依赖具体枚举值。 */
  toolScope: SpaceToolScope
  /**
   * 是否具备工作区文件级能力（文件变更汇总 / 回退选文件）——绑定项目根（binding=root）
   * 的空间为真。host 无关的会话壳按此能力位分派，不再散写项目枚举判等。
   */
  supportsWorkspaceFiles: boolean
  /**
   * 是否支持目标模式（goal mode）——无绑定实体的空间（binding=none，日常任务）强制关闭，
   * 会话创建时按此能力位归一化。
   */
  supportsGoalMode: boolean
}

/**
 * core 文案 key → renderer MessageKey 的信任边界：core descriptor 是文案 key 的单源
 * （阶段①已与 renderer 消息表逐字对齐）。未来 mod 注册空间携带未知 key 时由 i18n 读取端
 * 兜底，这里不做运行时校验。
 */
const toMessageKey = (key: string): MessageKey => key as MessageKey

function projectViewDescriptor(descriptor: SpaceDescriptor): WorkspaceSpaceDescriptor {
  return {
    kind: descriptor.id,
    labelKey: toMessageKey(descriptor.text.labelKey),
    hintKey: toMessageKey(descriptor.text.hintKey),
    startTitleKey: toMessageKey(descriptor.text.startTitleKey),
    binding: descriptor.binding,
    availability: descriptor.availability,
    toolScope: descriptor.toolScope,
    supportsWorkspaceFiles: descriptor.binding === 'root',
    supportsGoalMode: descriptor.binding !== 'none' && descriptor.toolScope !== 'engine',
  }
}

export const WORKSPACE_SPACE_DESCRIPTORS: Readonly<
  Record<WorkspaceSpaceKind, WorkspaceSpaceDescriptor>
> = buildWorkspaceSpaceRecord(projectViewDescriptor)

/**
 * 工作区分类在切换器与添加菜单里的固定展示顺序（跟随 core 注册表顺序）。
 *
 * 只列 `availability: 'default'` 的空间：受启用门控的空间默认不出现在任何
 * 「用户可新建」入口。查表用 {@link WORKSPACE_SPACE_DESCRIPTORS}（全集），本表只管展示。
 */
export const WORKSPACE_SPACE_ORDER: readonly WorkspaceSpaceKind[] = spaceRegistry
  .listDefaultAvailable()
  .map((descriptor) => descriptor.id)

export function getWorkspaceSpaceDescriptor(kind: WorkspaceSpaceKind): WorkspaceSpaceDescriptor {
  return WORKSPACE_SPACE_DESCRIPTORS[kind]
}

/** 该空间是否属于指定工具作用域；业务分派必须查描述符，不得反向依赖枚举值。 */
export function hasWorkspaceSpaceToolScope(
  kind: WorkspaceSpaceKind,
  toolScope: SpaceToolScope
): boolean {
  return getWorkspaceSpaceDescriptor(kind).toolScope === toolScope
}

/** 列出指定工具作用域内受启用门控制的空间，用于按能力开门而非硬编码枚举。 */
export function listGatedWorkspaceSpacesByToolScope(
  toolScope: SpaceToolScope
): readonly WorkspaceSpaceKind[] {
  return spaceRegistry
    .list()
    .filter(
      (descriptor) =>
        descriptor.availability === 'gated' && descriptor.toolScope === toolScope
    )
    .map((descriptor) => descriptor.id)
}

/** 空间绑定语义（root|site|none）——身份判定统一从这里查表。 */
export function getWorkspaceSpaceBinding(kind: WorkspaceSpaceKind): SpaceBinding {
  return WORKSPACE_SPACE_DESCRIPTORS[kind].binding
}

/** 该空间是否绑定站点（浏览器工作区语义）。取代散写的浏览器枚举判等。 */
export function isSiteBoundSpace(kind: WorkspaceSpaceKind): boolean {
  return getWorkspaceSpaceBinding(kind) === 'site'
}

/** 该空间是否绑定项目根（项目工作区语义）。取代散写的项目枚举判等。 */
export function isRootBoundSpace(kind: WorkspaceSpaceKind): boolean {
  return getWorkspaceSpaceBinding(kind) === 'root'
}

/** 该空间是否无绑定实体（日常任务工作区语义）。取代散写的系统枚举判等。 */
export function isUnboundSpace(kind: WorkspaceSpaceKind): boolean {
  return getWorkspaceSpaceBinding(kind) === 'none'
}

/**
 * 宽容解析边界数据（持久化/IPC/事件 detail）里的空间值：注册空间返回其 kind，否则 null。
 * 取代散写的枚举值三连判等守卫；新空间注册后自动合法。
 */
export function resolveWorkspaceSpaceKind(value: unknown): Nullable<WorkspaceSpaceKind> {
  if (!isString(value)) return null
  return toNullable(spaceRegistry.resolve(value)?.id)
}
