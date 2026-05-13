import React, { memo, Suspense } from 'react'
import type { ToolCallBlock as ToolCallBlockType } from '@shared/types'
import { ToolRenderRegistry } from '@utils/tool/ToolRenderRegistry'
import './command/CommandToolRender'
import './fileChange/BatchEditToolRender'
import './fileChange/FileChangeToolRender'
import './plan/PlanToolRender'
import './richOutput/RichOutputToolRender'
import './systemToolInstall/SystemToolInstallToolRender'
import './widget/WidgetToolRender'
import { DefaultToolRender } from './DefaultToolRender.section'

interface ToolCallBlockProps {
  block: ToolCallBlockType
  compact?: boolean
  sessionId?: string
  planUpdateIndex?: number
  formatPathForDisplay?: (path: string) => string
}

// 注册默认 fallback
ToolRenderRegistry.setFallback(DefaultToolRender)

/**
 * ToolCallBlock — 工具调用渲染入口
 *
 * 优先使用 ToolRenderRegistry 中注册的专属组件，
 * 未注册时回退到 DefaultToolRender（通用 JSON 展示）
 */
export const ToolCallBlock = memo(
  ({
    block,
    compact = false,
    sessionId,
    planUpdateIndex,
    formatPathForDisplay,
  }: ToolCallBlockProps): React.ReactElement => {
    const CustomRender = ToolRenderRegistry.get(block.toolName)
    if (CustomRender && CustomRender !== DefaultToolRender) {
      return (
        <Suspense
          fallback={
            <DefaultToolRender
              block={block}
              compact={compact}
              sessionId={sessionId}
              formatPathForDisplay={formatPathForDisplay}
            />
          }
        >
          <CustomRender
            block={block}
            compact={compact}
            sessionId={sessionId}
            planUpdateIndex={planUpdateIndex}
            formatPathForDisplay={formatPathForDisplay}
          />
        </Suspense>
      )
    }
    return (
      <DefaultToolRender
        block={block}
        compact={compact}
        sessionId={sessionId}
        formatPathForDisplay={formatPathForDisplay}
      />
    )
  }
)

ToolCallBlock.displayName = 'ToolCallBlock'
