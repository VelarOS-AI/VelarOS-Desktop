import { ActionCard, ActionCardCode, ActionCardText } from '@velaros-ai/ui/product/layout/ActionCard'
import {
  CardDisclosure,
  CardFooter,
  CardMeta,
  CardResultBlock,
  CardStatusPill,
  CardTextButton,
} from '@velaros-ai/ui/product/layout/CardKit'
import type { ReactElement, ReactNode } from 'react'

import type { ModT1Card, ModT1Node } from '@velaros/ipc'

import { useI18n } from '@/i18n'

import { toShellCommand } from './modShellContributionModel'
import {
  type ModT1BindingContext,
  modT1NodeKey,
  resolveModT1CardTone,
  resolveModT1Text,
} from './modT1CardBinding'
import { renderShellContributionIcon } from './shellContributionIcons'
import { executeShellCommand, type ShellIntentPorts } from './shellContributionIntents'

/**
 * T1 卡片 DSL 的渲染器 —— **纯映射，零逻辑**（蓝图 §十 10.2）。
 *
 * 一个词条对一个 CardKit 真组件，没有第二种可能：
 *
 * | DSL 词条 | 真组件 |
 * | --- | --- |
 * | 卡容器 | `ActionCard`（`tone` × `layout` × `density` 三轴 cva 封闭枚举） |
 * | `text` / `code` | `ActionCardText` / `ActionCardCode` |
 * | `statusPill` | `CardStatusPill` |
 * | `meta` | `CardMeta` |
 * | `resultBlock` | `CardResultBlock` |
 * | `disclosure` | `CardDisclosure` |
 * | `footer` | `CardFooter` |
 * | `textButton` | `CardTextButton` |
 * | `unsupported` | 灰度占位文本（词表不认识的子件，卡不碎） |
 *
 * **本文件不许长出逻辑**：没有条件渲染分支（除了词条分派）、没有本地状态、没有副作用——
 * 副作用只有一处，就是 `textButton` 把声明式意图交给唯一的执行器。这是 T1「mod 零渲染代码」
 * 的另一面：壳这边的渲染代码也必须薄到一眼能审完，否则「谁写渲染代码」这条分档判据就模糊了。
 *
 * 铁律（10.1 跨档共同铁律 ①）：**不得自带揭示层**。本文件零动画、零逐字——屏显节奏的唯一权威
 * 是 `ChatStreamPacer`。
 */

export interface T1CardRendererProps {
  card: ModT1Card
  /** 意图端口（`textButton` 的动作出口）。 */
  ports: ShellIntentPorts
  /** 谁贡献的（意图审计用）。 */
  origin: { contributionId: string; modId: Nullable<string> }
  /** 绑定上下文；面板档传 null（静态卡）。 */
  binding?: Nullable<ModT1BindingContext>
  className?: string
}

interface T1NodeProps {
  node: ModT1Node
  ports: ShellIntentPorts
  origin: { contributionId: string; modId: Nullable<string> }
  binding: Nullable<ModT1BindingContext>
  unsupportedLabel: (declaredKind: string) => string
}

function renderNodes(props: Omit<T1NodeProps, 'node'>, nodes: readonly ModT1Node[]): ReactNode[] {
  return nodes.map((node, index) => (
    <T1Node key={modT1NodeKey(node, index)} {...props} node={node} />
  ))
}

function T1Node({ node, ports, origin, binding, unsupportedLabel }: T1NodeProps): ReactElement {
  const childProps = { ports, origin, binding, unsupportedLabel }

  switch (node.kind) {
    case 'text':
      return <ActionCardText>{resolveModT1Text(node.text, binding)}</ActionCardText>
    case 'code':
      return <ActionCardCode>{resolveModT1Text(node.text, binding)}</ActionCardCode>
    case 'statusPill':
      return (
        <CardStatusPill tone={node.tone} size={node.size}>
          {resolveModT1Text(node.text, binding)}
        </CardStatusPill>
      )
    case 'meta':
      return (
        <CardMeta icon={node.iconId ? renderShellContributionIcon(node.iconId, 12) : undefined}>
          {resolveModT1Text(node.text, binding)}
        </CardMeta>
      )
    case 'resultBlock':
      return (
        <CardResultBlock tone={node.tone}>{resolveModT1Text(node.text, binding)}</CardResultBlock>
      )
    case 'disclosure':
      return (
        <CardDisclosure
          summary={resolveModT1Text(node.summary, binding)}
          defaultOpen={node.defaultOpen}
        >
          {renderNodes(childProps, node.children)}
        </CardDisclosure>
      )
    case 'footer':
      return <CardFooter align={node.align}>{renderNodes(childProps, node.children)}</CardFooter>
    case 'textButton':
      return (
        <CardTextButton
          tone={node.tone}
          icon={node.iconId ? renderShellContributionIcon(node.iconId, 12) : undefined}
          onClick={() => {
            executeShellCommand(toShellCommand(node.command), ports, origin)
          }}
        >
          {resolveModT1Text(node.text, binding)}
        </CardTextButton>
      )
    case 'unsupported':
      // 词表不认识 → 该词条降级为纯文本，卡不碎（10.1 的 T1 失败模式原句）。
      return <CardMeta>{unsupportedLabel(node.declaredKind)}</CardMeta>
  }
}

export function T1CardRenderer({
  card,
  ports,
  origin,
  binding = null,
  className,
}: T1CardRendererProps): ReactElement {
  const { t } = useI18n()
  const nodeProps = {
    ports,
    origin,
    binding,
    unsupportedLabel: (declaredKind: string): string =>
      t('shell.t1UnsupportedNode', { kind: declaredKind || '?' }),
  }
  const description = card.description === undefined
    ? undefined
    : resolveModT1Text(card.description, binding)

  return (
    <ActionCard
      className={className}
      tone={resolveModT1CardTone(card, binding)}
      layout={card.layout ?? 'stack'}
      density={card.density}
      icon={card.iconId ? renderShellContributionIcon(card.iconId, 16) : undefined}
      title={resolveModT1Text(card.title, binding)}
      description={description}
      actions={card.actions.length > 0 ? renderNodes(nodeProps, card.actions) : undefined}
    >
      {card.body.length > 0 ? renderNodes(nodeProps, card.body) : null}
    </ActionCard>
  )
}
