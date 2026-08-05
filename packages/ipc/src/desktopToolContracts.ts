/** Desktop 壳在协议工具概览之上补的常驻视图（设置页工具目录消费）。 */

import type { ToolOverview } from '@velaros-ai/agent/protocol'

import type { DesktopCapabilityScope } from './desktopCapabilityContracts'

/**
 * 单个工具的常驻归属。
 *
 * 常驻 = 每轮都带真实 schema 进模型请求；没有标注的工具由模型从 `tooling:map` 按名换入。
 * `global` 与 `spaces` 是两档不同来源（Desktop 自持的控制面 / 跨空间常用名单 vs 各能力包
 * 声明的 `residentInSpaces`），刻意分开而不是压成一个空间全集：前者不随空间变，后者会。
 */
export interface DesktopToolResidencyMark {
  /** 全空间常驻。 */
  global: boolean
  /** 仅在这些空间常驻；`global` 为真时无意义。 */
  spaces: readonly DesktopCapabilityScope[]
}

/**
 * 工具概览 + 常驻标注。
 *
 * 常驻名单一半住 Desktop shared、一半住各能力包的空间配方，协议层的 `ToolOverview` 两头都
 * 不认识；壳这一层负责把它们摊平成一张表交给 renderer，避免设置页自己猜一份。
 */
export interface DesktopToolOverview extends ToolOverview {
  /** 工具名 → 常驻标注；按需换入的工具不在表里。 */
  residencyByToolName: Readonly<Record<string, DesktopToolResidencyMark>>
}
