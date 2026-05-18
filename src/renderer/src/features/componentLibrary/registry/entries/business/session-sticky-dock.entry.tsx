import { businessComponentExamples } from '@/features/componentLibrary/examples/BusinessExamples'

import { componentLibraryRegistrySections } from '../../componentLibraryRegistrySections'
import { defineComponentLibraryEntry } from '../../componentLibraryRegistryTypes'

export default defineComponentLibraryEntry({
  ...componentLibraryRegistrySections.businessCandidates,
  entryOrder: 30,
  entry: {
    id: 'session-sticky-dock',
    name: 'Session Sticky Dock',
    layer: 'Business',
    status: 'ready',
    domain: 'Chat Conversation',
    source: '@components/business/session',
    origin: 'components/business/session',
    exampleMode: 'fixture',
    usage: '用于在对话顶部固定一组可插入的会话级业务卡片，并支持整体折叠。',
    avoid: '不要把 dock 绑定到某一种卡片；通过 item view model 传入可插入的卡片内容。',
    examples: businessComponentExamples['session-sticky-dock'] ?? [],
    api: [
      {
        name: 'SessionStickyDock.items',
        description: '渲染在 dock 内部的可插入会话级卡片项。',
        type: 'SessionStickyDockItem[]',
      },
      {
        name: 'SessionStickyDock.initialCollapsed',
        description: '初始是否收起；生产默认收起，fixture 可展示展开态。',
        type: 'boolean',
        defaultValue: 'true',
      },
      {
        name: 'SessionStickyDock.autoRevealKey',
        description: '变化时自动展开一次，可配合 spotlightItemIds 只露出当前更新的卡片。',
        type: 'string',
      },
      {
        name: 'SessionStickyDock.autoRevealDurationMs',
        description: '自动展开持续时间；计划更新场景使用 2000ms。',
        type: 'number',
        defaultValue: '4200',
      },
      {
        name: 'SessionStickyDock.spotlightItemIds',
        description: '自动展开期间只展示这些条目；用户手动展开时仍展示全部条目。',
        type: 'string[]',
      },
      {
        name: 'SessionStickyDock.variant',
        description: '匹配对话面板密度，用于抵消不同布局的顶部 padding。',
        type: "'default' | 'side'",
        defaultValue: "'default'",
      },
    ],
  },
})
