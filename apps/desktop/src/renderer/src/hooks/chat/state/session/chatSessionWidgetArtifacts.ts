import { buildHtmlPreviewDocument } from '@velaros-ai/conversation-ui/html-preview/htmlPreviewDocument'
import { isObject,isString } from '@velaros-ai/core'
import type {
  ChatSessionWidgetArtifactRef,
  ChatSessionWidgetArtifactVersion,
  ToolCallBlock,
} from '@velaros-ai/core/types'
import { normalizeHtmlArtifactSource } from '@velaros-ai/html-artifacts/sandbox'

const WidgetArtifactVersionId = 'v1'
const WidgetArtifactTitleFallback = 'Widget'

function readString(value: unknown): string {
  return isString(value) ? value : ''
}

function readWidgetTitle(args: Record<string, unknown>): string {
  const title = args.title
  if (isString(title)) return title.trim()
  if (isObject(title)) {
    const record = title as Record<string, unknown>
    return (
      readString(record['zh-CN']).trim() ||
      readString(record['en-US']).trim() ||
      readString(record.default).trim()
    )
  }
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

export function createWidgetArtifactVersion(input: {
  sessionId: string
  messageId: string
  block: ToolCallBlock
  createdAt: number
}): Nullable<ChatSessionWidgetArtifactVersion> {
  const { block } = input
  if (block.toolName !== 'show_widget' || block.error || block.isRunning) return null

  const htmlSource = normalizeHtmlArtifactSource(readString(block.args.widget_code))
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

export function stripWidgetArtifactSnapshot(block: ToolCallBlock): ToolCallBlock {
  if (!block.widgetArtifactSnapshot) return block

  const { widgetArtifactSnapshot: _widgetArtifactSnapshot, ...rest } = block
  return rest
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
