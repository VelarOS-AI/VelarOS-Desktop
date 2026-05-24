import type { UserActionForm } from '@shared/types'

const UserActionFormPresetIds = [
  'general_requirements',
  'office_word_brief',
  'office_presentation_brief',
  'implementation_brief',
] as const

type UserActionFormPresetId = (typeof UserActionFormPresetIds)[number]

const UserActionFormPresets = {
  general_requirements: {
    layout: 'stack',
    submitLabel: '提交需求',
    fields: [
      {
        id: 'goal',
        type: 'textarea',
        label: '你想完成什么？',
        required: true,
        placeholder: '描述目标、期望结果或遇到的问题。',
        maxLength: 1200,
      },
      {
        id: 'deliverable',
        type: 'text',
        label: '希望交付什么？',
        placeholder: '例如代码改动、文档、PPT、分析结论等。',
        maxLength: 200,
      },
      {
        id: 'constraints',
        type: 'textarea',
        label: '限制或偏好',
        placeholder: '例如风格、时间、技术栈、不能做什么。',
        maxLength: 800,
      },
    ],
  },
  office_word_brief: {
    layout: 'grid',
    submitLabel: '提交写作需求',
    fields: [
      {
        id: 'title',
        type: 'text',
        label: '题目',
        required: true,
        placeholder: '文档或论文题目',
        maxLength: 160,
      },
      {
        id: 'author',
        type: 'text',
        label: '作者/署名',
        placeholder: '姓名、团队或留空',
        maxLength: 120,
      },
      {
        id: 'profile',
        type: 'select',
        label: '类型',
        required: true,
        options: [
          { value: 'report', label: '报告' },
          { value: 'academic-paper', label: '课程论文' },
          { value: 'thesis', label: '论文/开题' },
          { value: 'proposal', label: '方案/提案' },
        ],
      },
      {
        id: 'language',
        type: 'select',
        label: '语言',
        defaultValue: 'zh-CN',
        options: [
          { value: 'zh-CN', label: '中文' },
          { value: 'en-US', label: '英文' },
        ],
      },
      {
        id: 'length',
        type: 'text',
        label: '篇幅',
        placeholder: '例如 3000 字、8 页、简短版',
        maxLength: 80,
      },
      {
        id: 'metadata',
        type: 'textarea',
        label: '学校/课程/导师/用途',
        placeholder: '用于封面、摘要、格式和语气判断。',
        maxLength: 800,
      },
      {
        id: 'outline',
        type: 'textarea',
        label: '提纲或必须包含的内容',
        placeholder: '可以粘贴已有提纲、素材或关键词。',
        maxLength: 1600,
      },
    ],
  },
  office_presentation_brief: {
    layout: 'grid',
    submitLabel: '提交 PPT 需求',
    fields: [
      {
        id: 'topic',
        type: 'text',
        label: '主题',
        required: true,
        placeholder: 'PPT 主题或标题',
        maxLength: 160,
      },
      {
        id: 'audience',
        type: 'text',
        label: '听众',
        placeholder: '例如客户、老师、同事、管理层',
        maxLength: 120,
      },
      {
        id: 'objective',
        type: 'textarea',
        label: '目标',
        required: true,
        placeholder: '这份 PPT 要说服、汇报、教学还是展示？',
        maxLength: 800,
      },
      {
        id: 'slideCount',
        type: 'number',
        label: '页数',
        defaultValue: 8,
        min: 3,
        max: 40,
        step: 1,
      },
      {
        id: 'template',
        type: 'select',
        label: '风格',
        defaultValue: 'modern',
        options: [
          { value: 'modern', label: '现代商务' },
          { value: 'consulting', label: '咨询风' },
          { value: 'academic', label: '学术' },
          { value: 'minimal', label: '极简' },
        ],
      },
      {
        id: 'speakerNotes',
        type: 'checkbox',
        label: '需要演讲备注',
      },
      {
        id: 'materials',
        type: 'textarea',
        label: '素材/数据/图片',
        placeholder: '说明已有素材、数据来源，或希望模型自行组织。',
        maxLength: 1200,
      },
    ],
  },
  implementation_brief: {
    layout: 'stack',
    submitLabel: '提交实现偏好',
    fields: [
      {
        id: 'desiredOutcome',
        type: 'textarea',
        label: '最终想要的效果',
        required: true,
        placeholder: '描述功能、界面、行为或验收标准。',
        maxLength: 1200,
      },
      {
        id: 'scope',
        type: 'radio',
        label: '改动范围',
        defaultValue: 'minimal',
        options: [
          { value: 'minimal', label: '尽量小改' },
          { value: 'complete', label: '完整实现' },
          { value: 'exploratory', label: '先探索再定' },
        ],
      },
      {
        id: 'mustKeep',
        type: 'textarea',
        label: '必须保留或避免的点',
        placeholder: '例如不要改某些模块、必须兼容某个流程。',
        maxLength: 800,
      },
    ],
  },
} satisfies Record<UserActionFormPresetId, UserActionForm>

function getUserActionFormPreset(id: string): Nullable<UserActionForm> {
  return toNullable((UserActionFormPresets as Partial<Record<string, UserActionForm>>)[id])
}

export { getUserActionFormPreset, UserActionFormPresetIds }
export type { UserActionFormPresetId }
