import { type CSSProperties, type ReactElement, useEffect } from 'react'
import {
  CameraIcon,
  CursorClickIcon,
  MagnifyingGlassIcon,
  NotePencilIcon,
  PlayIcon,
  StopIcon,
} from '@phosphor-icons/react'
import { isNotNull, isNull } from '@velaros-ai/core'
import {
  ToolCallBlock,
  ToolRendererRegistry,
  ToolRenderRegistry,
} from '@velaros-ai/ui/conversation'
import type { ToolCallBlock as ConversationToolCallBlock } from '@velaros-ai/ui/conversation/contracts'
import { ActionCard, ActionCardText } from '@velaros-ai/ui/product/layout/ActionCard'
import {
  CardDisclosure,
  CardMeta,
  CardResultBlock,
  CardStatusPill,
} from '@velaros-ai/ui/product/layout/CardKit'

import type { SystemModOverview } from '@velaros/ipc'

import { RenderErrorBoundary, renderErrorSelfHealPort } from '@components/shell'

import { isGameModActive } from './gameModActivation'

export const GameToolNames = [
  'game_scene_edit',
  'game_run',
  'game_stop',
  'game_screenshot',
  'game_query_state',
  'game_input',
] as const

type GameToolName = (typeof GameToolNames)[number]
type ToolTone = 'neutral' | 'info' | 'success' | 'warning' | 'error'

const EmptyToolRendererRegistry = new ToolRendererRegistry()
const GameCardStyle = {
  '--action-card-accent': 'var(--game-card-accent)',
  '--action-card-accent-soft': 'var(--game-card-accent-soft)',
} as CSSProperties

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readText(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function readNumber(record: Record<string, unknown>, key: string): number | null {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readCount(record: Record<string, unknown>, key: string): number {
  const value = record[key]
  return Array.isArray(value) ? value.length : 0
}

function toJsonPreview(value: unknown): string {
  try {
    const text = JSON.stringify(value, null, 2)
    return text.length > 1_600 ? `${text.slice(0, 1_600)}\n…` : text
  } catch {
    return String(value)
  }
}

interface GameToolPresentation {
  title: string
  description: string
  icon: ReactElement
  meta: string
  result: string
  tone: ToolTone
}

function gameToolPresentation(
  toolName: GameToolName,
  block: ConversationToolCallBlock
): GameToolPresentation {
  const result = isRecord(block.result) ? block.result : {}
  const args = isRecord(block.args) ? block.args : {}
  const running = block.isRunning === true
  const failed = !running && !!block.error
  const tone: ToolTone = running ? 'info' : failed ? 'error' : 'success'
  const errorResult = block.error?.trim() || '执行失败'

  switch (toolName) {
    case 'game_scene_edit': {
      const changedFiles = readCount(result, 'changedFiles')
      const operations = readNumber(result, 'operationsApplied') ?? readCount(args, 'operations')
      const dryRun = result.dryRun === true || args.dryRun === true
      return {
        title: dryRun ? '预览游戏清单修改' : '修改游戏清单',
        description: readText(args, 'target') ?? '当前游戏工程',
        icon: <NotePencilIcon size={17} />,
        meta: `${operations} 项操作 · ${changedFiles} 个文件`,
        result: failed
          ? errorResult
          : running
            ? '正在验证并应用语义修改…'
            : dryRun
              ? '预览完成，尚未写盘'
              : '清单已通过校验并写入',
        tone,
      }
    }
    case 'game_run': {
      const scene = readText(result, 'scene') ?? readText(args, 'scene') ?? '入口场景'
      const port = readNumber(result, 'port')
      const readyMs = readNumber(result, 'readyMs')
      // 首帧可见性：「跑起来了但画面是空的」在卡片上也要看得见，别只有模型读得到。
      const firstFrame = isRecord(result.firstFrame) ? result.firstFrame : null
      const rendered = isNull(firstFrame) ? null : readNumber(firstFrame, 'renderedEntities')
      const entities = isNull(firstFrame) ? null : readNumber(firstFrame, 'entityCount')
      const blind = rendered === 0 && isNotNull(entities) && entities > 0
      return {
        title: result.restarted === true ? '游戏已重启' : '运行游戏',
        description: scene,
        icon: <PlayIcon size={17} />,
        meta:
          [
            port === null ? null : `端口 ${port}`,
            readyMs === null ? null : `${readyMs} ms`,
            isNull(rendered) || isNull(entities) ? null : `可见 ${rendered}/${entities}`,
          ]
            .filter(Boolean)
            .join(' · ') || '共享运行页',
        result: failed
          ? errorResult
          : running
            ? '正在等待游戏可交互…'
            : blind
              ? '运行页已就绪，但一个实体都没画出来（画面上只有调试叠加层）'
              : '运行页已就绪',
        tone: blind && !failed && !running ? 'warning' : tone,
      }
    }
    case 'game_stop':
      return {
        title: '停止游戏',
        description: args.force === true ? '强制停止运行进程' : '优雅停止运行进程',
        icon: <StopIcon size={17} />,
        meta: result.wasRunning === false ? '原本未运行' : '当前会话',
        result: failed ? errorResult : running ? '正在停止…' : '游戏运行页已关闭',
        tone,
      }
    case 'game_screenshot': {
      const width = readNumber(result, 'width')
      const height = readNumber(result, 'height')
      const path = readText(result, 'path')
      return {
        title: '截取游戏画面',
        description: readText(args, 'label') ?? '当前运行帧',
        icon: <CameraIcon size={17} />,
        meta: width !== null && height !== null ? `${width} × ${height}` : '工作区产物',
        result: failed ? errorResult : running ? '正在等待目标帧…' : (path ?? '截图已保存'),
        tone,
      }
    }
    case 'game_query_state': {
      const selection = readText(result, 'select') ?? readText(args, 'select') ?? 'scene'
      const total = readNumber(result, 'total')
      const sceneRendered = selection === 'scene' ? readNumber(result, 'renderedEntities') : null
      const sceneEntities = selection === 'scene' ? readNumber(result, 'entityCount') : null
      return {
        title: '查询游戏状态',
        description: selection,
        icon: <MagnifyingGlassIcon size={17} />,
        meta:
          isNotNull(sceneRendered) && isNotNull(sceneEntities)
            ? `可见 ${sceneRendered}/${sceneEntities}`
            : total === null
              ? '同一运行帧'
              : `${total} 条结果`,
        result: failed
          ? errorResult
          : running
            ? '正在读取运行态…'
            : selection === 'entity' && isRecord(result.entity)
              ? `实体 ${readText(result.entity, 'id') ?? '已读取'}`
              : '状态读取完成',
        tone,
      }
    }
    case 'game_input': {
      const applied = readNumber(result, 'appliedSteps') ?? 0
      const dropped = readCount(result, 'droppedSteps')
      return {
        title: '注入游戏输入',
        description: `${readCount(args, 'steps')} 个请求步骤`,
        icon: <CursorClickIcon size={17} />,
        meta: `${applied} 已应用${dropped > 0 ? ` · ${dropped} 已丢弃` : ''}`,
        result: failed ? errorResult : running ? '正在派发输入并等待稳定帧…' : '输入闭环已完成',
        tone: failed ? 'error' : dropped > 0 ? 'warning' : tone,
      }
    }
  }
}

interface GameToolCardRenderProps {
  block: ConversationToolCallBlock
  compact?: boolean
  sessionId?: string
  formatPathForDisplay?: (path: string) => string
}

function DefaultGameToolCallBlock({
  block,
  compact,
  sessionId,
  formatPathForDisplay,
}: GameToolCardRenderProps): ReactElement {
  return (
    <ToolCallBlock
      block={block}
      compact={compact}
      sessionId={sessionId}
      formatPathForDisplay={formatPathForDisplay}
      registry={EmptyToolRendererRegistry}
    />
  )
}

function GameToolCardContent({
  block,
  compact,
}: Pick<GameToolCardRenderProps, 'block' | 'compact'>): ReactElement {
  const presentation = gameToolPresentation(block.toolName as GameToolName, block)
  const status = block.isRunning ? '运行中' : block.error ? '失败' : '完成'
  return (
    <ActionCard
      layout="stack"
      density={compact ? 'compact' : 'default'}
      tone={presentation.tone}
      icon={presentation.icon}
      title={presentation.title}
      description={presentation.description}
      style={GameCardStyle}
    >
      <CardMeta>{presentation.meta}</CardMeta>
      <CardResultBlock tone={presentation.tone}>{presentation.result}</CardResultBlock>
      <CardDisclosure summary="查看结构化详情">
        <ActionCardText>{toJsonPreview(block.result ?? block.args)}</ActionCardText>
      </CardDisclosure>
      <CardStatusPill tone={presentation.tone} size="mini">
        {status}
      </CardStatusPill>
    </ActionCard>
  )
}

function GameToolCardRender(props: GameToolCardRenderProps): ReactElement {
  if (!(GameToolNames as readonly string[]).includes(props.block.toolName)) return <DefaultGameToolCallBlock {...props} />

  return (
    <RenderErrorBoundary
      scope={`game-tool-card:${props.block.toolName}`}
      selfHeal={renderErrorSelfHealPort}
      resetKeys={[props.block]}
      fallback={() => <DefaultGameToolCallBlock {...props} />}
    >
      <GameToolCardContent block={props.block} compact={props.compact} />
    </RenderErrorBoundary>
  )
}

export function syncGameToolCardRegistrations(active: boolean): void {
  for (const toolName of GameToolNames) {
    if (active) ToolRenderRegistry.register(toolName, GameToolCardRender)
    else ToolRenderRegistry.unregister(toolName, GameToolCardRender)
  }
}

/** Register all six cards only for the lifetime of an active bundled game mod. */
export function useGameToolCardRegistrations(overview: SystemModOverview | null | undefined): void {
  const active = isGameModActive(overview)
  useEffect(() => {
    if (!active) return
    syncGameToolCardRegistrations(true)
    return () => {
      syncGameToolCardRegistrations(false)
    }
  }, [active])
}
