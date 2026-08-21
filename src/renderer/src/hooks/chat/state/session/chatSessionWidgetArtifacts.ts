import type {
  ChatSessionWidgetArtifactRef,
  ChatSessionWidgetArtifactVersion,
  ToolCallBlock,
} from '@velaros-ai/agent/protocol'
import { isPlainObject, isString } from '@velaros-ai/core'
import { readRawStringScalar as readString } from '@velaros-ai/core/utils/unknownJsonRecord'
import { normalizeHtmlArtifactSource } from '@velaros-ai/html-artifacts/sandbox'
import { buildHtmlPreviewDocument } from '@velaros-ai/ui/conversation/html-preview/htmlPreviewDocument'

const WidgetArtifactVersionId = 'v1'
const WidgetArtifactTitleFallback = 'Widget'

function readWidgetTitle(args: Record<string, unknown>): string {
  const title = args.title
  if (isString(title)) return title.trim()
  if (isPlainObject(title)) return (
      readString(title['zh-CN'])?.trim() ||
      readString(title['en-US'])?.trim() ||
      readString(title.default)?.trim() ||
      ''
    )
  return ''
}

export function buildWidgetArtifactRef(toolCallId: string): ChatSessionWidgetArtifactRef {
  return {
    artifactId: `widget:${toolCallId}`,
    versionId: WidgetArtifactVersionId,
  }
}

export function buildWidgetArtifactKey(
  ref: Pick<ChatSessionWidgetArtifactRef, 'artifactId' | 'versionId'>
): string {
  return `${ref.artifactId}@${ref.versionId}`
}

/**
 * 从一次 `ui:show_widget` 工具结果里提炼可独立存档的制品版本。
 * **只认已成功收尾的调用**（无 error、非运行中）：运行中的 widget_code 是半截 HTML，
 * 存进制品库会得到一个永远打不开的版本。
 */
function createWidgetArtifactVersion(input: {
  sessionId: string
  messageId: string
  block: ToolCallBlock
  createdAt: number
}): Nullable<ChatSessionWidgetArtifactVersion> {
  const { block } = input
  if (block.toolName !== 'ui:show_widget' || block.error || block.isRunning) return null

  const htmlSource = normalizeHtmlArtifactSource(readString(block.args.widget_code) ?? '')
  if (!htmlSource.trim()) return null

  const ref = block.widgetArtifact ?? buildWidgetArtifactRef(block.toolCallId)
  return {
    ...ref,
    title: readWidgetTitle(block.args) || WidgetArtifactTitleFallback,
    htmlSource,
    compiledHtml: buildHtmlPreviewDocument(htmlSource),
    sessionId: input.sessionId,
    createdFromMessageId: input.messageId,
    createdFromToolCallId: block.toolCallId,
    createdAt: block.finishedAt ?? input.createdAt,
  }
}

export function attachWidgetArtifactSnapshot(
  input: Parameters<typeof createWidgetArtifactVersion>[0]
): ToolCallBlock {
  const artifact = input.block.widgetArtifactSnapshot ?? createWidgetArtifactVersion(input)
  if (!artifact) return input.block

  return {
    ...input.block,
    widgetArtifact: {
      artifactId: artifact.artifactId,
      versionId: artifact.versionId,
    },
    widgetArtifactSnapshot: artifact,
  }
}

export function hydrateWidgetArtifactSnapshot(
  block: ToolCallBlock,
  artifacts?: Record<string, ChatSessionWidgetArtifactVersion>
): ToolCallBlock {
  if (!block.widgetArtifact || block.widgetArtifactSnapshot) return block

  const artifact = artifacts?.[buildWidgetArtifactKey(block.widgetArtifact)]
  return artifact
    ? {
        ...block,
        widgetArtifactSnapshot: artifact,
      }
    : block
}
