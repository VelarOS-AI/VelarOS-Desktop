import { type ReactElement, Suspense, useEffect } from 'react'
import { DesktopModToolRenderers } from '@mods/rendererCatalog'
import { Log } from '@velaros-ai/core'
import type { ToolCallBlock as ConversationToolCallBlock } from '@velaros-ai/ui/conversation/contracts'
import {
  LazyToolCallBlock,
  ToolRendererRegistry,
  ToolRenderRegistry,
} from '@velaros-ai/ui/conversation/tool-render'

import type { SystemModOverview } from '@velaros/ipc'

import { RenderErrorBoundary, renderErrorSelfHealPort } from '@components/shell/RenderErrorBoundary'

import {
  materializeModToolCardContributions,
  type ModToolCardContribution,
} from './modShellContributionModel'
import type { ModT1BindingContext } from './modT1CardBinding'
import { ShellRendererTierContent } from './ShellContributionSurfaces'
import { useShellIntentPorts } from './useShellContributions'

/**
 * mod 自定义工具结果卡 —— **10.7 那条缝的渲染那一半**。
 *
 * 缝在哪写死（蓝图 10.7）：
 *  - **数据形状** → mod 的工具产出什么，走 Agent protocol 的开放数据面（`agent` 节的 tools），
 *    本文件一个字都不管；
 *  - **渲染** → 走 10.1 的三档梯（`ui` 节的 `toolCards`），复用面板档同一个分派
 *    {@link ShellRendererTierContent}——**不长出第四种渲染机制**。
 *
 * 落点选择（为什么是 `ToolRenderRegistry` 而不是新 slot）：`ToolRenderRegistry` 是仓里**已经在跑
 * 的注册表**（10.5 列的先例之一），语义正好是「工具名 → 渲染组件，未注册回落 `ToolCallBlock`」。
 * `ConversationRenderSlots` 是**封闭具名集合**（§12.9），往里加洞等于把会话渲染面对外开放，
 * 那是另一场判决。
 *
 * 三条不变式：
 *  ① **单工具单 owner**：mod 不得覆盖壳内置工具的渲染器（那是 10.5 明令禁止的 monkey-patch），
 *     也不得两个 mod 抢同一个工具名 —— 冲突拒载 + 可读日志，不静默后者胜；
 *  ② **停用即回落**：mod 停用后模板从表里摘掉，卡当场回落 `ToolCallBlock` 的原语义
 *     （注册表本身没有反注册出口，因此回落由本文件的调度组件承担，而不是靠清表——清表会连
 *     内置工具的注册一起抹掉）；
 *  ③ **逐贡献错误边界**：一张坏卡不许把整条会话变白屏。
 */

const log = Log.tag('mod-tool-cards')

/**
 * 已下发的模板表（工具名 → 模板）。
 *
 * 与注册表分开的原因见不变式②：`ToolRendererRegistry` 只增不删，模板表可增可删；调度组件读
 * 模板表，读不到就回落——「注册过」与「现在还有模板」因此是两件事，停用不需要撤注册。
 */
const modToolCardTemplates = new Map<string, ModToolCardContribution>()

/** 本模块登记过的工具名（用于判定「这个名字是不是我们占的」）。 */
const registeredModToolNames = new Set<string>()
let bundledToolRenderersRegistered = false

/**
 * 编译期官方 Mod 的富媒体卡只登记一次。停用 Mod 会立刻移除工具本身，但历史消息必须继续可读，
 * 因此这里不随启停撤掉 renderer；这与可再次执行能力是两条不同的生命周期。
 */
function registerBundledModToolRenderers(): void {
  if (bundledToolRenderersRegistered) return
  bundledToolRenderersRegistered = true
  for (const registration of DesktopModToolRenderers) {
    const conflicts = registration.toolNames.filter((toolName) => ToolRenderRegistry.has(toolName))
    if (conflicts.length > 0) {
      log.warn('bundled_mod_tool_renderer_conflict', { toolNames: conflicts })
      continue
    }
    ToolRenderRegistry.registerRegistration(registration)
  }
}

/**
 * 空注册表：调度组件回落时用它去驱动 `ToolCallBlock`。
 *
 * `ToolCallBlock` 对**未注册**的工具渲染 `DefaultToolRender`（包内私有，宿主拿不到）。给它一个
 * 空注册表就等价于「这个工具没注册过」，于是拿到的正是回落语义本身——而不是我们照着抄一份。
 */
const EmptyToolRendererRegistry = new ToolRendererRegistry()

function readModToolCardTemplate(toolName: string): Nullable<ModToolCardContribution> {
  return modToolCardTemplates.get(toolName) ?? null
}

/**
 * 快照 → 模板表 + 注册表登记。
 *
 * 幂等：同一份快照重复调用不产生额外注册（注册只做一次，之后靠模板表增删）。
 * mod 之间的同名冲突已在物化层按「先到先得」判掉；这里只判**壳内置工具**的占用。
 */
function syncModToolCardRegistrations(overview: Nullable<SystemModOverview>): void {
  const next = new Map<string, ModToolCardContribution>()
  for (const card of materializeModToolCardContributions(overview)) {
    if (!registeredModToolNames.has(card.toolName) && ToolRenderRegistry.has(card.toolName)) {
      // 壳内置工具已有专属渲染器：mod 想换掉它属「替换内置件」，只能走具名槽位（10.5，W3）。
      log.warn('mod_tool_card_builtin_conflict', {
        toolName: card.toolName,
        modId: card.source.modId,
      })
      continue
    }
    next.set(card.toolName, card)
  }

  modToolCardTemplates.clear()
  for (const [toolName, card] of next) {
    modToolCardTemplates.set(toolName, card)
    if (registeredModToolNames.has(toolName)) continue
    registeredModToolNames.add(toolName)
    ToolRenderRegistry.register(toolName, ModToolCardRender)
  }
}

/** 免重启：mod 启停 / 安装刷新快照，工具卡模板随之增删。 */
export function useModToolCardRegistrations(overview: Nullable<SystemModOverview>): void {
  registerBundledModToolRenderers()
  useEffect(() => {
    syncModToolCardRegistrations(overview)
  }, [overview])
}

/** 工具调用块 → T1 绑定上下文（绑定根位闭集的唯一构造点）。 */
function buildModToolCardBindingContext(block: ConversationToolCallBlock): ModT1BindingContext {
  const hasError = !block.isRunning && !!block.error
  return {
    toolName: block.toolName,
    status: block.isRunning ? 'running' : hasError ? 'error' : 'success',
    result: block.result,
    args: block.args,
    error: block.error ?? '',
    progress: block.progress ?? '',
  }
}

interface ModToolCardRenderProps {
  block: ConversationToolCallBlock
  compact?: boolean
  sessionId?: string
  formatPathForDisplay?: (path: string) => string
}

/**
 * 调度组件 —— 注册表里占着 mod 工具名的那一个。
 *
 * 模板缺席（mod 停用 / 被卸载）时回落 `ToolCallBlock` 的原语义，**不是**空白，也不是我们自己
 * 抄的一份默认卡。
 */
function ModToolCardRender({
  block,
  compact,
  sessionId,
  formatPathForDisplay,
}: ModToolCardRenderProps): ReactElement {
  const ports = useShellIntentPorts()
  const template = readModToolCardTemplate(block.toolName)

  if (!template)
    return (
      <Suspense fallback={null}>
        <LazyToolCallBlock
          block={block}
          compact={compact}
          sessionId={sessionId}
          formatPathForDisplay={formatPathForDisplay}
          registry={EmptyToolRendererRegistry}
        />
      </Suspense>
    )

  const contributionId = `mod.${template.source.modId}.toolCard.${block.toolName}`
  return (
    <RenderErrorBoundary
      scope={`mod-tool-card:${contributionId}`}
      selfHeal={renderErrorSelfHealPort}
      resetKeys={[block]}
      fallback={() => (
        <Suspense fallback={null}>
          <LazyToolCallBlock
            block={block}
            compact={compact}
            sessionId={sessionId}
            formatPathForDisplay={formatPathForDisplay}
            registry={EmptyToolRendererRegistry}
          />
        </Suspense>
      )}
    >
      <ShellRendererTierContent
        renderer={template.renderer}
        origin={{ contributionId, modId: template.source.modId }}
        title={block.title ?? block.toolName}
        ports={ports}
        binding={buildModToolCardBindingContext(block)}
      />
    </RenderErrorBoundary>
  )
}
