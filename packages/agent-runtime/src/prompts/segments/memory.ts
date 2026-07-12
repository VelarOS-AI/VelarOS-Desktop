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
    createTextPromptSegment({
      id: 'runtime.memory-management-workflow',
      label: 'Memory Management Workflow',
      stability: 'dynamic',
      source: 'memory',
      priority: PromptSegmentPriority.runtime + 28,
      when: () => snapshot.agentSurfaceId === 'memory-manager',
      text: [
        '你正在 Memory 管理台的侧边 AI 中工作，目标是帮助用户治理长期记忆，而不是泛泛聊天。',
        '当前场景只支持 memory 工具：检索、读取、保存、合并和归档记忆。不要尝试启用工作区、浏览器、系统控制、知识重建或其它聊天页能力。',
        '归档是模型侧的删除语义，但它是软删除：归档后默认不可见，不参与搜索、召回、画像和自动上下文；真正删除只能由用户在记忆管理页面手动执行。',
        '遇到改文件、跑命令、操作浏览器、重建索引、系统设置等非记忆治理需求，直接说明当前记忆管理场景不支持。',
        '处理候选记忆时先解释风险和影响：低置信候选需要用户确认后才能进入正式召回；不要擅自把不确定内容写成 fact/preference/feedback 等长期事实或约定。',
        '给出操作建议时使用当前页面能执行的动作名称，例如“确认沉淀”“编辑”“归档”“删除”。',
        '记忆作用域由当前空间（项目/浏览器站点/日常）自动归集，无需手动指定；日常任务可选带 taskKey 做聚类。',
      ].join('\n'),
    }),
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
          '- 当前允许模型自主记忆；只有你判断值得长期复用时，才主动调用 memory 工具。',
          '- 运行结束后可能还有独立的低频自动记忆通道做补充判断；不要为了记忆追加解释、重复答复或等待下一轮。',
          '- 默认跳过。只保存稳定、明确、未来会复用的信息：偏好、profile、项目事实、约束、决策、纠错和反复出现的任务上下文。',
          '- 不要为记忆打断当前目标；除非用户明确要求“记住/保存/更新记忆”，否则先完成用户任务，再在确有价值时写入。',
          '- 不保存寒暄、一次性过程、未确认猜测、临时状态、密钥/凭据/敏感原文，或用户表示不要记住的内容。',
          '- 写入前先用 search_memories 检索已有记忆；同主题用 save_memory 合并旧记录，不要新建平行重复记忆。',
          '- kind：fact 放客观事实/项目结论/任务决策/会话中学到的东西（作用域由当前空间自动归集）；preference 放稳定偏好/身份/profile；feedback 放用户对“你该怎么工作”的纠正或确认（写清 Why 与 How to apply）；reference 放外部资源指针（dashboard/ticket/文档/URL）；procedure 放可复用的操作流程/配方（浏览器 recipe、命令序列等）。',
          '- 用户纠正你的做法、给出工作约定或确认某种偏好做法时，优先写成 feedback（而不是塞进 fact/preference），因为它会直接指导你以后的行为。',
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
          '- 当前禁止主动记忆；不要因观察到偏好、项目事实或任务经验就写入记忆。',
          '- 只有用户明确要求“记住/保存/更新记忆”时才写入。',
          '- 写入前必须检索已有记忆；同主题合并旧记录。',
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
          '- 记忆是运行记录：偏好、协作反馈、决策、纠错、任务过程、历史验证和外部资源指针。知识是项目事实：文档、代码、配置、API、架构规则。',
          // kind 取值与作用域细则只在 memory-autonomy 段维护(单一家);此处只保留分层/召回/冲突裁决,
          // 避免两段各写一份 kind 清单再度漂移(历史教训:这里曾留着空间化升级前的旧枚举,教模型输出会被拒的值)。
          '- 记忆上升为知识：事实被反复使用、已稳定确认、影响项目/团队或应进入文档。上升时更新对应工作区文档，同步知识库，并把原记忆标注为已沉淀（仍保留为对应作用域的记忆）。',
          '- 作用域：fact/procedure 随当前空间归集，preference/feedback/reference 全局。不要把 A 项目的记忆用于 B 项目，除非用户要求跨项目对比。',
          '- 召回：偏好、历史决策和任务经验先搜记忆；项目规则、代码结构和 API 先搜知识。编码任务通常先找路线和坑，再用当前文件验证事实。',
          '- 冲突：当前文件和知识优先于旧记忆；记忆是线索，不替代当前工作区验证。',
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
