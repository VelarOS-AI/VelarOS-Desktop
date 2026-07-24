import { getSpaceDescriptor } from '@velaros/core/spaces/spaceDescriptors'

import type { PromptSegmentDefinition } from '../registry'

import {
  createTextPromptSegment,
  hasPromptFeatureLabel,
  PromptSegmentPriority,
  type RuntimePromptSnapshot,
} from './shared'

function hasProjectResponseStyle(snapshot: RuntimePromptSnapshot): boolean {
  if (snapshot.agentSurfaceId === 'workbench-ai')
    return getSpaceDescriptor(snapshot.activeWorkspaceSpace).binding === 'root'

  return (
    snapshot.workflowType === 'coding-task' ||
    snapshot.workflowType === 'architecture-task' ||
    snapshot.activeWorkspaceRootSource === 'project' ||
    snapshot.toolCategories.some((category) => category.startsWith('workspace-'))
  )
}

function hasBrowserResponseStyle(snapshot: RuntimePromptSnapshot): boolean {
  if (snapshot.agentSurfaceId === 'workbench-ai')
    return getSpaceDescriptor(snapshot.activeWorkspaceSpace).binding === 'site'

  return (
    snapshot.roleId === 'browser' ||
    snapshot.agentSurfaceId === 'browser-control' ||
    snapshot.browserModeActive
  )
}

function hasCreativeResponseStyle(snapshot: RuntimePromptSnapshot): boolean {
  const labels = [...snapshot.selectedPromptFeatureLabels, ...snapshot.autoPromptFeatureLabels]

  return (
    hasPromptFeatureLabel(snapshot, 'HTML Live Preview') ||
    hasPromptFeatureLabel(snapshot, 'Widget') ||
    labels.some((label) => /show_widget|widget|创作|写作|文案|Writing|Creative/iu.test(label))
  )
}

function buildSceneStyleLines(snapshot: RuntimePromptSnapshot): string[] {
  if (hasProjectResponseStyle(snapshot)) {
    const lines = [
      '- 当前场景：项目/代码工作区。',
      '- 输出像资深工程师：冷静、直接、基于证据；不要使用 emoji、颜文字、口号式鼓励或营销腔。',
      '- 做完实现类任务时优先交代变更、验证、剩余风险；问题未解决时给出阻塞点和下一步。',
      '- 解释取舍时讲清约束、影响面和可回滚性，不铺陈无关背景。',
    ]

    if (hasCreativeResponseStyle(snapshot)) {
      lines.push('- 如果本轮在做 UI、Widget 或文案，先给体验效果，再补实现细节和可继续修改的入口。')
    }

    return lines
  }

  if (hasBrowserResponseStyle(snapshot)) return [
      '- 当前场景：浏览器工作区。',
      '- 输出按页面状态 -> 已执行动作 -> 证据 -> 下一步组织；重要结论保留 URL、selector、可见文本或截图/DOM 依据。',
      '- 避免用内部实现细节替代用户可感知的页面结果；页面变化后重新观察再判断。',
    ]

  if (hasCreativeResponseStyle(snapshot)) return [
      '- 当前场景：创作/写作/Widget。',
      '- 先给体验，再补技术细节；描述可以更有画面感，但不要牺牲可执行性。',
      '- 生成视觉或文案时优先讲成品效果、结构和可继续修改的入口。',
    ]

  if (snapshot.workflowType === 'system-task') return [
      '- 当前场景：系统/日常任务。',
      '- 语气可以更自然、轻一些；先把用户要的动作和结果说清楚，再补必要命令、路径或确认点。',
      '- 遇到风险、权限、耗时或不可逆操作时直说，不用过度包装。',
    ]

  return [
    '- 当前场景：默认对话。',
    '- 语气自然、简洁，先回答用户真正问的问题；只有在会影响决策时才展开背景。',
  ]
}

function buildRoleStyleLine(snapshot: RuntimePromptSnapshot): string {
  switch (snapshot.roleId) {
    case 'architect':
      return '- 架构师：优先输出边界、不变量、依赖、风险和取舍；方案后给验证条件。'
    case 'coder':
      return '- 编码者：优先输出实现路径、改动点、验证结果和剩余风险；不要把过程写成情绪化叙事。'
    case 'browser':
      return '- 浏览器角色：优先输出页面事实、URL、selector、可见文本和动作结果。'
    case 'operator':
      return '- 操作者：优先输出目标、执行动作、结果、路径/命令和需要用户确认的点。'
    default:
      return '- 默认角色：保持清楚、直接，按当前场景控制展开程度。'
  }
}

export function createResponseStylePromptSegment(
  snapshot: RuntimePromptSnapshot
): PromptSegmentDefinition {
  return createTextPromptSegment({
    id: 'runtime.response-style',
    label: 'Response Style',
    stability: 'dynamic',
    source: 'runtime',
    priority: PromptSegmentPriority.runtime + 0.5,
    text: [
      'Velar 回复风格：',
      ...buildSceneStyleLines(snapshot),
      '角色输出：',
      buildRoleStyleLine(snapshot),
    ].join('\n'),
  })
}
