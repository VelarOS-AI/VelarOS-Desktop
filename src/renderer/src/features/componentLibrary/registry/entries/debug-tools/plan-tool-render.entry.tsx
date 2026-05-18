import { PlanToolRenderExample } from '@/features/componentLibrary/examples/DebugExamples'

import { componentLibraryRegistrySections } from '../../componentLibraryRegistrySections'
import { defineComponentLibraryEntry } from '../../componentLibraryRegistryTypes'

export default defineComponentLibraryEntry({
  ...componentLibraryRegistrySections.debugTools,
  entryOrder: 11,
  entry: {
    id: 'plan-tool-render',
    name: '计划工具渲染器',
    layer: 'Feature',
    status: 'ready',
    domain: 'Debug / Tool output',
    source: '@components/debug/toolRenders/plan/PlanToolRender',
    origin: 'components/debug/toolRenders/plan',
    exampleMode: 'fixture',
    usage: '用于渲染 update_plan 等计划工具输出，展示当前步骤、说明和状态。',
    avoid: '不要为计划更新新建一次性卡片；通过 ToolCallBlock 复用该渲染器。',
    examples: [
      {
        id: 'plan-tool-render-fixture',
        label: 'Fixture: update_plan 计划卡片',
        node: <PlanToolRenderExample />,
      },
    ],
    api: [
      {
        name: 'ToolCallBlock.block',
        description: '传入 toolName 为 update_plan 的 ToolCallBlock，由注册表分发到 PlanToolRender。',
        type: 'ToolCallBlock',
      },
      {
        name: 'ToolCallBlock.compact',
        description: '在对话顶部 dock 或窄面板中使用紧凑模式。',
        type: 'boolean',
        defaultValue: 'false',
      },
    ],
  },
})
