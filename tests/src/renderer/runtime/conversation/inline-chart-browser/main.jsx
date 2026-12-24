// 用途：用真实会话 Markdown 和 Desktop 插槽验证正文图表。
import { createRoot } from 'react-dom/client'

import {
  ConversationBlockHooksProvider,
  ConversationLocalizationProvider,
  ConversationRenderSlotsProvider,
  emptyConversationBlockHooks,
  MessageBubble,
} from '@velaros-ai/ui/conversation'
import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { ConversationFeatureSlots } from '@/runtime/conversation/ConversationFeatureSlots'
import { desktopConversationRenderSlots } from '@/runtime/conversation/desktopConversationRenderSlots'

const localization = { locale: 'en-US', setLocale: async () => {}, t: (key) => key }
const block = (data) => ['```echarts', JSON.stringify(data), '```'].join('\n')
const bars = {
  type: 'bar',
  title: 'Monthly visits',
  categories: ['Jan', 'Feb'],
  series: [{ name: 'Visits', values: [4, 7] }],
}
const text = [
  'Monthly breakdown',
  '```mermaid\ngraph TD\nA-->B\n```',
  block(bars),
  block({ ...bars, type: 'line', title: 'Visits over time' }),
  block({
    type: 'pie',
    title: 'Share',
    slices: [
      { name: 'North', value: 7 },
      { name: 'South', value: 3 },
    ],
  }),
  block({
    type: 'scatter',
    title: 'Relationship',
    series: [
      {
        name: 'Sample',
        values: [
          [2, 4],
          [3, 8],
        ],
      },
    ],
  }),
  block({ ...bars, tooltip: { formatter: 'Unsupported option' } }),
  '```text\nRegular code remains visible\n```',
  'End of report',
].join('\n\n')

createRoot(document.getElementById('root')).render(
  <ConversationLocalizationProvider value={localization}>
    <ConversationBlockHooksProvider value={emptyConversationBlockHooks}>
      <ConversationRenderSlotsProvider slots={desktopConversationRenderSlots}>
        <ConversationFeatureSlots>
          <MessageBubble
            sessionId="inline-chart"
            message={{
              id: 'inline-chart-message',
              role: 'assistant',
              timestamp: 1,
              blocks: [{ type: 'text', text }],
            }}
          />
        </ConversationFeatureSlots>
      </ConversationRenderSlotsProvider>
    </ConversationBlockHooksProvider>
  </ConversationLocalizationProvider>
)
