import type { AgentSkillDefinition } from '@velaros-ai/agent'
import type { ToolCategoryDefinition } from '@velaros-ai/agent/protocol'

import { createVideoGenerationTools } from './main/tools'
import { VideoGenerationModId, VideoGenerationModVersion } from './identity'

export { VideoGenerationModId, VideoGenerationModVersion } from './identity'

const VideoGenerationToolCategory = Object.freeze<ToolCategoryDefinition>({
  id: 'video-generation',
  label: '视频生成',
  description: '通过用户配置的服务生成并保存短视频。',
  toolOs: { domain: 'network', defaultState: 'resident' },
})

const VideoGenerationTools = Object.freeze(createVideoGenerationTools())

const VideoGenerationSkill = Object.freeze<AgentSkillDefinition>({
  id: 'video-generation-brief',
  label: '视频生成需求澄清',
  description: '在目标含糊时用现有 Ask/Form 工具补齐会改变镜头方向的关键信息。',
  sourceKind: 'plugin',
  sourceId: VideoGenerationModId,
  roleIds: ['chat', 'operator', 'architect', 'coder'],
  priority: 72,
  markdown: [
    '# 视频生成需求澄清',
    '',
    '- 用户已明确主体、动作、场景和镜头方向时，直接调用 `media:generate_video`，不要为了走流程而提问。',
    '- 缺失的信息会显著改变镜头时才提问；一次只问真正影响方向的最少项。',
    '- 一个决策点用 `interaction:ask_user`；需要同时收集主体动作、镜头运动、风格等多项时，用 `interaction:show_action_cards` 的表单。',
    '- 默认把任务收敛成一段短镜头，不自行扩展成多镜头脚本、自动发布或连续生成多版。',
    '- 用户回答后整理成单段完整 prompt，再调用工具；不要暴露内部厂商轮询或文件路径细节。',
    '- 不生成违法、欺骗性冒充或明显侵害他人权益的内容；真人与敏感事件请求要保守处理。',
  ].join('\n'),
  enabled: true,
  userVisible: true,
  skillKind: 'capability',
  capabilityScopes: ['system', 'project'],
})

const VideoGenerationAgentModManifest = Object.freeze({
  id: VideoGenerationModId,
  version: VideoGenerationModVersion,
  publisher: 'VelarOS',
  displayName: '视频生成',
  description: '连接主流视频生成服务，在聊天中展示进度并提供系统播放入口。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: ['network'],
  requiredAxes: ['tools', 'toolCategories', 'skills'],
  contributes: {
    toolCategories: [
      {
        id: VideoGenerationToolCategory.id,
        label: VideoGenerationToolCategory.label,
        description: VideoGenerationToolCategory.description,
        order: 25,
      },
    ],
    tools: Object.keys(VideoGenerationTools).map((name) => ({
      name,
      categoryId: VideoGenerationToolCategory.id,
      availableInSpaces: ['system', 'project'],
      residentInSpaces: ['system', 'project'],
    })),
    skills: [
      {
        id: VideoGenerationSkill.id,
        name: VideoGenerationSkill.label,
        description: VideoGenerationSkill.description,
        skillKind: 'capability',
        spaces: ['system', 'project'],
        priority: VideoGenerationSkill.priority,
      },
    ],
  },
})

export function createVideoGenerationBundledModDefinition() {
  return Object.freeze({
    id: VideoGenerationModId,
    specifier: `bundled:${VideoGenerationModId}`,
    defaultEnabled: true,
    permissions: VideoGenerationAgentModManifest.permissions,
    manifest: VideoGenerationAgentModManifest,
    bindings: Object.freeze({
      tools: VideoGenerationTools,
      toolCategories: Object.freeze({
        [VideoGenerationToolCategory.id]: VideoGenerationToolCategory,
      }),
      skills: Object.freeze({ [VideoGenerationSkill.id]: VideoGenerationSkill }),
    }),
  })
}

export {
  VideoGenerationAgentModManifest,
  VideoGenerationSkill,
  VideoGenerationToolCategory,
  VideoGenerationTools,
}
