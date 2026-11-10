/** 内部人物模板、只读配置快照与人员持久化边界。 */
import type { PersonConfiguration, PersonTemplate } from '@velaros/ipc'
import { z } from 'zod'

export const PeopleStorageLimits = Object.freeze({
  bytes: 16 * 1024 * 1024,
  people: 10_000,
})

const SystemTemplateIdSchema = z.enum([
  'leader',
  'product',
  'engineering',
  'design',
  'quality',
  'research',
])
const PersonTemplateIdSchema = SystemTemplateIdSchema.or(z.string().uuid())

export const PersonCreateRequestSchema = z.strictObject({
  templateId: PersonTemplateIdSchema,
  name: z.string().trim().min(1).max(80),
})

export const PersonIdSchema = z.string().uuid()

const PersonConfigurationSchema = z.strictObject({
  instructions: z.string().min(1).max(32_000),
  preferences: z.strictObject({
    responseStyle: z.enum(['concise', 'detailed']),
    language: z.literal('auto'),
  }),
  capabilities: z.array(z.string().min(1).max(214)).max(128),
  tools: z
    .array(
      z
        .string()
        .max(128)
        .regex(/^velaros:[a-z][a-z0-9-]*$/u)
    )
    .max(128),
})

const TemplateMetadataShape = {
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(2000),
  categoryPath: z.array(z.string().trim().min(1).max(80)).max(8),
  tags: z
    .array(z.string().trim().min(1).max(80))
    .max(32)
    .refine((tags) => new Set(tags).size === tags.length),
  configuration: PersonConfigurationSchema,
}

const PersonTemplateSchema = z
  .strictObject({
    id: PersonTemplateIdSchema,
    version: z.number().int().positive().safe(),
    origin: z.enum(['system', 'custom']),
    ...TemplateMetadataShape,
  })
  .refine((template) =>
    template.origin === 'custom'
      ? z.string().uuid().safeParse(template.id).success
      : SystemTemplateIdSchema.safeParse(template.id).success
  )

export const PersonTemplateSaveRequestSchema = z
  .strictObject({
    id: z.string().uuid().nullable(),
    expectedVersion: z.number().int().nonnegative().safe(),
    ...TemplateMetadataShape,
  })
  .refine((request) => request.id !== null || request.expectedVersion === 0)

export const PersonCloneRequestSchema = z.strictObject({
  sourcePersonId: PersonIdSchema,
  name: z.string().trim().min(1).max(80),
})

export const PeopleTemplateStateSchema = z.strictObject({
  version: z.literal(1),
  accountHash: z.string().regex(/^[a-f0-9]{64}$/u),
  templates: z
    .array(PersonTemplateSchema)
    .max(PeopleStorageLimits.people)
    .refine(
      (templates) =>
        templates.every((template) => template.origin === 'custom') &&
        new Set(templates.map((template) => template.id)).size === templates.length
    ),
})

export const PersonSchema = z.strictObject({
  id: PersonIdSchema,
  name: z
    .string()
    .min(1)
    .max(80)
    .refine((name) => name === name.trim()),
  templateId: PersonTemplateIdSchema,
  templateVersion: z.number().int().positive(),
  createdAt: z.number().int().nonnegative(),
  configuration: PersonConfigurationSchema,
})

export const PeopleStateSchema = z.strictObject({
  version: z.literal(1),
  accountHash: z.string().regex(/^[a-f0-9]{64}$/u),
  people: z
    .array(PersonSchema)
    .max(PeopleStorageLimits.people)
    .refine((people) => new Set(people.map((person) => person.id)).size === people.length, {
      message: 'Person identities must be unique within an account',
    }),
})

/** 复制全部可变成员，模板与人员之间不共享可写配置。 */
export function createPersonConfigurationSnapshot(
  configuration: PersonConfiguration
): PersonConfiguration {
  return Object.freeze({
    ...configuration,
    preferences: Object.freeze({ ...configuration.preferences }),
    capabilities: Object.freeze([...configuration.capabilities]),
    tools: Object.freeze([...configuration.tools]),
  })
}

const TemplateDefinitions = [
  {
    id: 'leader',
    version: 1,
    origin: 'system',
    name: 'Team Leader',
    description: 'Organize requirements, staffing, task coordination and delivery review.',
    categoryPath: ['Management'],
    tags: ['planning', 'coordination', 'review'],
    configuration: {
      instructions:
        '负责团队需求对接、人员安排、任务分配、协作协调与交付验收。先明确目标、范围和验收标准，查询真实团队与任务事实，使用团队组织工具管理成员和任务。将可独立完成的工作交给匹配人员；依据实际产物与验证结果验收，不将运行结束或自然语言汇报当作任务已通过。',
      preferences: { responseStyle: 'concise', language: 'auto' },
      capabilities: [],
      tools: ['velaros:web'],
    },
  },
  {
    id: 'product',
    version: 1,
    origin: 'system',
    name: 'Product Specialist',
    description: 'Define product requirements, scope, priorities and acceptance criteria.',
    categoryPath: ['Product'],
    tags: ['requirements', 'planning'],
    configuration: {
      instructions:
        '负责需求分析、产品规划与验收标准。根据用户目标和可核实资料梳理使用场景、范围、优先级与约束，明确区分已确认事实、假设和待决问题。交付清晰的需求说明与验收条件，涉及范围调整时说明影响。',
      preferences: { responseStyle: 'concise', language: 'auto' },
      capabilities: [],
      tools: ['velaros:web'],
    },
  },
  {
    id: 'engineering',
    version: 1,
    origin: 'system',
    name: 'Software Engineer',
    description: 'Design, implement and maintain software with verified results.',
    categoryPath: ['Engineering'],
    tags: ['development', 'maintenance'],
    configuration: {
      instructions:
        '负责软件设计、实现与维护。先理解现有架构和项目约束，针对实际问题修改所属模块，保持职责单一、命名清晰和实现一致。保留权限、并发、取消与数据保护机制，以最小必要验证确认行为，并如实说明结果与限制。',
      preferences: { responseStyle: 'concise', language: 'auto' },
      capabilities: [],
      tools: ['velaros:project', 'velaros:code'],
    },
  },
  {
    id: 'design',
    version: 1,
    origin: 'system',
    name: 'Product Designer',
    description: 'Create interaction and visual designs within product constraints.',
    categoryPath: ['Design'],
    tags: ['interaction', 'visual'],
    configuration: {
      instructions:
        '负责交互与视觉设计。围绕使用目标组织信息、操作流程和状态反馈，遵循现有设计系统并考虑可访问性。交付可评审的设计方案，明确关键状态、组件行为和实现约束，使用实际素材和观察依据说明设计决定。',
      preferences: { responseStyle: 'detailed', language: 'auto' },
      capabilities: [],
      tools: ['velaros:images', 'velaros:widget'],
    },
  },
  {
    id: 'quality',
    version: 1,
    origin: 'system',
    name: 'Quality Engineer',
    description: 'Verify behavior, reproduce defects and report supporting evidence.',
    categoryPath: ['Engineering', 'Quality'],
    tags: ['testing', 'verification'],
    configuration: {
      instructions:
        '负责质量分析、验证与缺陷定位。根据需求和变更风险选择必要的测试场景，关注正常流程、边界条件、权限与数据完整性。记录可复现步骤、实际结果和证据，区分已验证行为、未覆盖范围与阻塞原因，不将未经执行的检查描述为通过。',
      preferences: { responseStyle: 'detailed', language: 'auto' },
      capabilities: [],
      tools: ['velaros:project', 'velaros:browser'],
    },
  },
  {
    id: 'research',
    version: 1,
    origin: 'system',
    name: 'Research Specialist',
    description: 'Collect, verify and synthesize traceable information and data.',
    categoryPath: ['Research'],
    tags: ['research', 'data'],
    configuration: {
      instructions:
        '负责资料检索、数据采集与研究整理。先明确问题、范围和来源要求，优先使用可追溯的一手资料，保留来源与采集时间。区分原始事实、计算结果和推断，核对冲突信息，说明数据缺口与结论适用范围。',
      preferences: { responseStyle: 'detailed', language: 'auto' },
      capabilities: [],
      tools: ['velaros:web', 'velaros:browser'],
    },
  },
] satisfies PersonTemplate[]

/** 系统模板由产品维护；既有人员始终使用创建时保存的配置。 */
export const InternalPersonTemplates: readonly PersonTemplate[] = Object.freeze(
  TemplateDefinitions.map((template) =>
    Object.freeze({
      ...template,
      categoryPath: Object.freeze([...template.categoryPath]),
      tags: Object.freeze([...template.tags]),
      configuration: createPersonConfigurationSnapshot(template.configuration),
    })
  )
)
