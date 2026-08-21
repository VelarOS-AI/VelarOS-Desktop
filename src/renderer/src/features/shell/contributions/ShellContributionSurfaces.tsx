import { Log } from '@velaros-ai/core'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import type { ReactElement, ReactNode } from 'react'

import { RenderErrorBoundary, renderErrorSelfHealPort } from '@components/shell/RenderErrorBoundary'
import { useI18n } from '@/i18n'

import { ModNativeContent } from './ModNativeContent'
import { ModSandboxFrame } from './ModSandboxFrame'
import type { ModT1BindingContext } from './modT1CardBinding'
import { renderShellContributionIcon } from './shellContributionIcons'
import {
  executeShellCommand,
  type ShellCommand,
  type ShellIntentPorts,
} from './shellContributionIntents'
import type {
  ShellActionContribution,
  ShellContribution,
  ShellDockContribution,
  ShellRendererDescriptor,
  ShellSidePanelContribution,
} from './shellContributionRegistry'
import { T1CardRenderer } from './T1CardRenderer'

/**
 * 三轴的渲染面 —— **注册表 → 屏幕**的唯一通道。
 *
 * 三条跨档铁律（蓝图 §10.1）在这里落地：
 *  ① 逐贡献错误边界：mod 崩溃是常态事件，一个坏贡献不许把头部 / 侧栏拖成白屏；
 *  ② 不得自带揭示层：本文件不含任何逐字动画（屏显节奏唯一权威是 `ChatStreamPacer`）；
 *  ③ 重件必 lazy：T2 沙箱经 `ModSandboxFrame`、T3 原生模块经 `ModNativeContent`，
 *     两者都动态 import 单独分 chunk。
 *
 * 「谁能进渲染树」由两道同源的门把守：注册表的节点位规则（`render` / `icon` 限壳自身或
 * T3 信任级）与主进程解析期的 T3 载荷门。本文件不自己判信任级——它只按已判定的描述符分派，
 * 判据留在两处会立刻变成两套。
 */

const log = Log.tag('shell-contributions')

function runShellCommand(
  command: ShellCommand,
  contribution: ShellContribution,
  ports: ShellIntentPorts
): void {
  const outcome = executeShellCommand(command, ports, {
    contributionId: contribution.id,
    modId: contribution.source?.modId ?? null,
  })
  if (outcome.status === 'executed') return

  // 没执行成的意图留可读日志：静默无响应是最难查的一类 mod 故障。
  log.warn('shell_contribution_command_skipped', {
    contributionId: contribution.id,
    kind: command.kind,
    status: outcome.status,
    reason: outcome.reason,
  })
}

interface ShellContributionBoundaryProps {
  contribution: ShellContribution
  children: ReactNode
}

/** 逐贡献错误边界：坏贡献降级为「什么都不渲染」，同轴其余贡献照常。 */
function ShellContributionBoundary({
  contribution,
  children,
}: ShellContributionBoundaryProps): ReactElement {
  return (
    <RenderErrorBoundary
      scope={`shell-contribution:${contribution.id}`}
      selfHeal={renderErrorSelfHealPort}
      resetKeys={[contribution]}
      fallback={() => null}
    >
      {children}
    </RenderErrorBoundary>
  )
}

interface ShellActionBarProps {
  contributions: readonly ShellActionContribution[]
  ports: ShellIntentPorts
  className?: string
  buttonClassName?: string
}

/**
 * 右侧按钮区 —— 注册表直渲。
 *
 * 取代了 `ChatWorkspaceStageChrome` 里那段手写的 `topBarControls` 内联 JSX 常量（4 个
 * `IconButton` + 内联合取的可见性）。样式类名由宿主传入：迁移要求**视觉零变化**，
 * 类名跟着原宿主的 CSS module 走，而不是在这里另起一套。
 */
export function ShellActionBar({
  contributions,
  ports,
  className,
  buttonClassName,
}: ShellActionBarProps): ReactElement {
  return (
    <div className={className}>
      {contributions.map((contribution) => (
        <ShellContributionBoundary key={contribution.id} contribution={contribution}>
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={buttonClassName}
            title={contribution.tooltip}
            label={contribution.tooltip}
            disabled={contribution.disabled}
            data-active={contribution.active}
            onClick={() => runShellCommand(contribution.command, contribution, ports)}
          >
            {renderShellContributionIcon(contribution.iconId)}
          </IconButton>
        </ShellContributionBoundary>
      ))}
    </div>
  )
}

interface ShellDockContributionCellProps {
  contribution: ShellDockContribution
  ports: ShellIntentPorts
  /** 声明式单元格的外壳类名（壳自身的注册项自带外壳，见 `render`）。 */
  cellClassName?: string
  buttonClassName?: string
  badgeClassName?: string
  glyphClassName?: string
  labelClassName?: string
}

/**
 * Dock 单元格 —— **应用头部 Dock**（不是会话内的 `SessionStickyDock`）。
 *
 * 壳自身的注册项带 `render`（空间切换器的级联菜单，T3 档），mod 贡献走下面的声明式默认渲染：
 * 图标 + 标签 + 可选徽标，点击派发意图。两条路径共用同一个错误边界与同一份排序。
 */
export function ShellDockContributionCell({
  contribution,
  ports,
  cellClassName,
  buttonClassName,
  badgeClassName,
  glyphClassName,
  labelClassName,
}: ShellDockContributionCellProps): ReactElement {
  return (
    <ShellContributionBoundary contribution={contribution}>
      {contribution.render ? (
        contribution.render()
      ) : (
        <div className={cellClassName} data-menu-kind={contribution.id}>
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={buttonClassName}
            title={contribution.tooltip ?? contribution.label}
            label={contribution.label}
            disabled={contribution.disabled}
            data-active={contribution.active}
            onClick={() => runShellCommand(contribution.command, contribution, ports)}
          >
            <span className={glyphClassName} aria-hidden="true">
              {renderShellContributionIcon(contribution.iconId, 13)}
            </span>
            <span className={labelClassName}>{contribution.label}</span>
            {!!contribution.badge && <span className={badgeClassName}>{contribution.badge}</span>}
          </IconButton>
        </div>
      )}
    </ShellContributionBoundary>
  )
}

/** 渲染档内容的来源标注（意图审计 + T3 装载身份 + 不可用时的可读提示）。 */
interface ShellRendererOrigin {
  contributionId: string
  /** 归属 mod；`null` = 壳自身（壳的件走 `render` 节点位，不走渲染档描述符）。 */
  modId: Nullable<string>
}

interface ShellRendererTierContentProps {
  renderer: Nullable<ShellRendererDescriptor>
  origin: ShellRendererOrigin
  /** 沙箱 iframe 的无障碍标题。 */
  title: string
  ports: ShellIntentPorts
  /** T1 绑定上下文；面板档没有数据上下文，传 null。 */
  binding?: Nullable<ModT1BindingContext>
  /** T2 沙箱铺满宿主（面板档 true，工具卡档 false 走内容高度）。 */
  fillSandbox?: boolean
}

/**
 * 渲染档分派 —— **三档梯的唯一落点**（10.1）。
 *
 * 面板与工具卡共用这一个分派：两个落点各自造一份分派 = 两套档位语义，迟早漂移
 * （§8.4 收敛铁律）。三档全部实装：
 *  - T1 壳渲染（mod 零渲染代码）；
 *  - T2 iframe 沙箱（机制性隔离，任何信任级）；
 *  - T3 原生模块（信任级门在主进程解析期判完，这里只负责装载 + 错误边界降级）。
 *
 * T3 的边界降级目标是**空**：面板 / 工具卡里的原生件崩了就不显示，宿主表面照常
 * （槽位档不同——那边降级回落官方实现，见 `ShellSlotOutlet`）。
 */
export function ShellRendererTierContent({
  renderer,
  origin,
  title,
  ports,
  binding = null,
  fillSandbox = false,
}: ShellRendererTierContentProps): Nullable<ReactElement> {
  const { t } = useI18n()

  if (!renderer) return null
  if (renderer.tier === 't1')
    return (
      <T1CardRenderer
        card={renderer.card}
        ports={ports}
        origin={{ contributionId: origin.contributionId, modId: origin.modId }}
        binding={binding}
      />
    )
  if (renderer.tier === 't2')
    return <ModSandboxFrame html={renderer.html} title={title} fillHost={fillSandbox} />
  // 没有 modId 的 T3 是装配错误（壳自身的件走 `render` 节点位，不走描述符）：不猜一个身份
  // 去装载——装载缓存键与审计都以 modId 为准，猜一个就等于让两个 mod 共用一份缓存。
  if (origin.modId === null)
    return (
      <div role="note">
        {t('shell.contributionRendererUnavailable', {
          source: origin.contributionId,
          tier: renderer.tier,
        })}
      </div>
    )

  return <ModNativeContent module={renderer.module} modId={origin.modId} />
}

interface ShellSidePanelContentProps {
  contribution: ShellSidePanelContribution
  ports: ShellIntentPorts
}

/**
 * 右侧栏面板内容。
 *
 * 壳自身的面板直接渲染（worker 线程 / 技能预览，T3 档的 bundled-official 形态）；mod 面板走
 * 渲染档分派。面板档**没有绑定上下文**：它是常驻表面，不属于某一次工具调用——想读会话数据的
 * 面板走 T2，别指望声明式模板去读运行时。
 */
export function ShellSidePanelContent({
  contribution,
  ports,
}: ShellSidePanelContentProps): ReactElement {
  return (
    <ShellContributionBoundary contribution={contribution}>
      {contribution.render ? (
        contribution.render()
      ) : (
        <ShellRendererTierContent
          renderer={contribution.renderer}
          origin={{ contributionId: contribution.id, modId: contribution.source?.modId ?? null }}
          title={contribution.title}
          ports={ports}
          fillSandbox
        />
      )}
    </ShellContributionBoundary>
  )
}
