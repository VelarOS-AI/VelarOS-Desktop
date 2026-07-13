import type { PromptSegmentDefinition } from '../registry'

import {
  createTextPromptSegment,
  PromptSegmentPriority,
  type RuntimePromptSnapshot,
} from './shared'

export function createMemoryRuntimePromptSegments(
  snapshot: RuntimePromptSnapshot
): PromptSegmentDefinition[] {
  return [
    {
      id: 'runtime.memory-autonomy',
      label: 'Memory Autonomy',
      stability: 'dynamic',
      source: 'memory',
      priority: PromptSegmentPriority.memory - 20,
      when: () => snapshot.toolCategories.includes('memory') && snapshot.autoMemoryEnabled,
      render: () =>
        [
          '记忆自治策略：',
          '- 宿主会在后台自动把本轮对话保存为 Evidence，并由 MemoryDream 统一整理；不要为了自动记忆额外调用 save_memory，也不要向用户播报后台采集。',
          '- 回答依赖用户历史、项目连续性、任务演化或偏好时，优先使用已注入的相关记忆；信息不足再调用 search_memories，必要时用 get_memory 核对来源。',
          '- 只有用户明确要求“记住/保存/更新这件事”，或需要把非对话来源的稳定事实显式交给记忆树时，才调用 save_memory。',
          '- save_memory 只提交 Evidence，不直接改写 AI 身份、长期结论或树结构；这些意义对象只能由 MemoryDream 生成。',
          '- 不保存密码、Token、Cookie、私钥、恢复码等秘密原文；未经证据支持的推断不能伪装成用户事实。',
        ].join('\n'),
    },
    {
      id: 'runtime.memory-manual-only',
      label: 'Memory Manual Only',
      stability: 'dynamic',
      source: 'memory',
      priority: PromptSegmentPriority.memory - 20,
      when: () => snapshot.toolCategories.includes('memory') && !snapshot.autoMemoryEnabled,
      render: () =>
        [
          '记忆写入策略：',
          '- 当前已关闭宿主自动 Evidence 采集；不要因观察到偏好、项目事实或任务经验就主动写入。',
          '- 只有用户明确要求“记住/保存/更新记忆”时才调用 save_memory。',
          '- 召回仍可使用 search_memories/get_memory；旧 Evidence 不会因关闭自动采集而消失。',
        ].join('\n'),
    },
    {
      id: 'runtime.memory-routing',
      label: 'Memory Knowledge Routing',
      stability: 'dynamic',
      source: 'knowledge',
      priority: PromptSegmentPriority.memory - 10,
      // 与 memory-autonomy 保持一致：验证通过时才注入，不对每轮空转都发。
      when: () =>
        (snapshot.toolCategories.includes('memory') ||
          snapshot.toolCategories.includes('knowledge')) &&
        snapshot.verificationStatus === '通过',
      render: () =>
        [
          '记忆与知识分层决策：',
          '- 记忆树表达 AI 对自身成长轨迹的认识：Evidence 是可追溯根系，Claim/Concept/Episode 是整理后的意义层，IdentityEpoch 与全局主线由 Dream 演化。',
          '- 知识库表达可由当前项目资料重新验证的事实：文档、代码、配置、API 和架构规则。',
          '- 偏好、历史决策、任务演化和跨会话连续性先召回记忆；项目规则、代码结构和 API 先查知识。',
          '- 工作区事实与当前用户陈述优先于旧 Claim；记忆提供历史线索和来源，不替代当前验证。',
        ].join('\n'),
    },
  ]
}

export function createKnowledgePromptSegment(
  id: 'coding-knowledge' | 'coding-code-rag',
  text: string
): PromptSegmentDefinition {
  return createTextPromptSegment({
    id: `knowledge.${id}`,
    label: id === 'coding-knowledge' ? 'Knowledge Recall' : 'Code RAG',
    stability: 'dynamic',
    source: 'knowledge',
    priority:
      id === 'coding-knowledge'
        ? PromptSegmentPriority.knowledge
        : PromptSegmentPriority.knowledge + 10,
    text,
  })
}

export function createMemoryPromptSegment(
  id: 'memory-overview' | 'coding-memory' | 'coding-strategy' | 'coding-guardrail',
  text: string
): PromptSegmentDefinition {
  const priorities = {
    'memory-overview': PromptSegmentPriority.memoryOverview,
    'coding-memory': PromptSegmentPriority.memory,
    'coding-strategy': PromptSegmentPriority.strategy,
    'coding-guardrail': PromptSegmentPriority.guardrail,
  } as const

  return createTextPromptSegment({
    id: `memory.${id}`,
    label: id,
    stability: 'dynamic',
    source: 'memory',
    priority: priorities[id],
    text,
  })
}
