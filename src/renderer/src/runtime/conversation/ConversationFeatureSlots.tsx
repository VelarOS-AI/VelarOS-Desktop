import { type ReactElement, type ReactNode, useMemo } from 'react'

import {
  ConversationRenderSlotsProvider,
  type ConversationRenderSlots,
  useConversationRenderSlots,
} from '@velaros-ai/ui/conversation'

import { DesktopFeatureIds, hasEnabledFeature } from '@/features/features/featureAvailability'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'

/** 所有工作台和任务记录继承同一套插槽。关闭图表时仍能阅读原始围栏正文。 */
export function ConversationFeatureSlots({ children }: { children: ReactNode }): ReactElement {
  const slots = useConversationRenderSlots()
  const { features } = useFeatureCatalog()
  const charts = hasEnabledFeature(features, DesktopFeatureIds.visualization)
  const projects = hasEnabledFeature(features, DesktopFeatureIds.project)
  const current = useMemo<ConversationRenderSlots>(
    () => ({
      ...slots,
      messageCodeBlock: charts
        ? slots.messageCodeBlock
        : (props) =>
            props.language === 'mermaid' || props.language === 'echarts' ? (
              <pre>
                <code>{props.code}</code>
              </pre>
            ) : (
              (slots.messageCodeBlock?.(props) ?? null)
            ),
      messageFileChangeSummary: projects ? slots.messageFileChangeSummary : () => null,
    }),
    [slots, charts, projects]
  )
  return (
    <ConversationRenderSlotsProvider slots={current}>{children}</ConversationRenderSlotsProvider>
  )
}
