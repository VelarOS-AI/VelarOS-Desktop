import type { ModelMessage } from 'ai'
import type { ChatPromptFeatureId } from '@velaros/core/types'
import { extractLatestUserText } from './browser-intent'

const ChatPromptFeatureOrder: ChatPromptFeatureId[] = [
  'plan',
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
  'browser',
  'widget',
]

const VisualWidgetIntentPattern =
  /(可视化|图表|图形|流程图|架构图|时序图|关系图|脑图|甘特图|仪表盘|交互组件|小组件|画一?个|绘制|生成.*图|widget|visuali[sz]e|diagram|flowchart|chart|dashboard|canvas|svg|draw|plot)/i
const VisualWidgetNegationPattern =
  /(不要|不用|无需|别).{0,12}(图|图表|可视化|widget|组件)|\b(no|without|skip|avoid)\b.{0,24}\b(widget|diagram|chart|visual)/i

function normalizePromptFeatures(
  features: ChatPromptFeatureId[] | undefined
): ChatPromptFeatureId[] {
  const selected = new Set<ChatPromptFeatureId>(features ?? [])

  return ChatPromptFeatureOrder.filter((feature) => selected.has(feature))
}

function detectWidgetRequest(messages: ModelMessage[]): boolean {
  const latestUserText = extractLatestUserText(messages)
  if (!latestUserText) {
    return false
  }

  return (
    VisualWidgetIntentPattern.test(latestUserText) &&
    !VisualWidgetNegationPattern.test(latestUserText)
  )
}

export { detectWidgetRequest, normalizePromptFeatures }
export { detectWidgetRequest as detectWidgetRequestFromMessages }
