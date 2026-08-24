import type { AgentSkillDefinition } from '@velaros-ai/agent'
import type { ToolCategoryDefinition } from '@velaros-ai/agent/protocol'

import { createImageGenerationTools } from './main/tools'
import { ImageGenerationModId, ImageGenerationModVersion } from './identity'

export { ImageGenerationModId, ImageGenerationModVersion } from './identity'

const ImageGenerationToolCategory = Object.freeze<ToolCategoryDefinition>({
  id: 'image-generation',
  label: '图片生成',
  description: '通过用户配置的服务生成并保存图片。',
  toolOs: { domain: 'network', defaultState: 'resident' },
})

const ImageGenerationTools = Object.freeze(createImageGenerationTools())

const ImageGenerationSkill = Object.freeze<AgentSkillDefinition>({
  id: 'image-generation-brief',
  label: '图片生成需求澄清',
  description: '在目标含糊时用现有 Ask/Form 工具补齐会改变成片方向的关键信息。',
  sourceKind: 'plugin',
  sourceId: ImageGenerationModId,
  roleIds: ['chat', 'operator', 'architect', 'coder'],
  priority: 72,
  markdown: [
    '# 图片生成需求澄清',
    '',
    '- 用户明确提出主体、用途和视觉方向时，直接调用 `media:generate_image`，不要为了走流程而提问。',
    '- 主体、用途、风格或构图存在真正分叉且会显著改变成片时，生成前只澄清缺失项。',
    '- 只有一个决策点时用 `interaction:ask_user`；需要一次收集多项简短信息时，用 `interaction:show_action_cards` 的表单。',
    '- 选项必须具体且互斥，推荐项放第一位；不要提供“随便”“你决定”一类无约束选项。',
    '- 用户回答后把选择融合成完整 prompt；不要把表单字段或内部服务参数原样倾倒给用户。',
    '- 不生成违法或明显侵害他人权益的内容；遇到边界问题，先缩小目标或拒绝该部分。',
  ].join('\n'),
  enabled: true,
  userVisible: true,
  skillKind: 'capability',
  capabilityScopes: ['system', 'project'],
})

const ImageGenerationAgentModManifest = Object.freeze({
  id: ImageGenerationModId,
  version: ImageGenerationModVersion,
  publisher: 'VelarOS',
  displayName: '图片生成',
  description: '连接主流图片生成服务，在聊天中展示进度并插入成片。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: ['network'],
  requiredAxes: ['tools', 'toolCategories', 'skills'],
  contributes: {
    toolCategories: [
      {
        id: ImageGenerationToolCategory.id,
        label: ImageGenerationToolCategory.label,
        description: ImageGenerationToolCategory.description,
        order: 24,
      },
    ],
    tools: Object.keys(ImageGenerationTools).map((name) => ({
      name,
      categoryId: ImageGenerationToolCategory.id,
      availableInSpaces: ['system', 'project'],
      residentInSpaces: ['system', 'project'],
    })),
    skills: [
      {
        id: ImageGenerationSkill.id,
        name: ImageGenerationSkill.label,
        description: ImageGenerationSkill.description,
        skillKind: 'capability',
        spaces: ['system', 'project'],
        priority: ImageGenerationSkill.priority,
      },
    ],
  },
})

export function createImageGenerationBundledModDefinition() {
  return Object.freeze({
    id: ImageGenerationModId,
    specifier: `bundled:${ImageGenerationModId}`,
    defaultEnabled: true,
    permissions: ImageGenerationAgentModManifest.permissions,
    manifest: ImageGenerationAgentModManifest,
    bindings: Object.freeze({
      tools: ImageGenerationTools,
      toolCategories: Object.freeze({
        [ImageGenerationToolCategory.id]: ImageGenerationToolCategory,
      }),
      skills: Object.freeze({ [ImageGenerationSkill.id]: ImageGenerationSkill }),
    }),
  })
}

export {
  ImageGenerationAgentModManifest,
  ImageGenerationSkill,
  ImageGenerationToolCategory,
  ImageGenerationTools,
}
