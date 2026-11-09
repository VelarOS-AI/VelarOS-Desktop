/** 内部人物模板、只读配置快照与人员持久化边界。 */
import type { PersonConfiguration, PersonTemplate } from '@velaros/ipc'
import { z } from 'zod'

export const PeopleStorageLimits = Object.freeze({
  bytes: 16 * 1024 * 1024,
  people: 10_000,
})

const PersonTemplateIdSchema = z.enum(['product', 'engineering', 'design', 'quality', 'research'])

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
    id: 'product',
    version: 1,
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
    configuration: {
      instructions:
        '负责资料检索、数据采集与研究整理。先明确问题、范围和来源要求，优先使用可追溯的一手资料，保留来源与采集时间。区分原始事实、计算结果和推断，核对冲突信息，说明数据缺口与结论适用范围。',
      preferences: { responseStyle: 'detailed', language: 'auto' },
      capabilities: [],
      tools: ['velaros:web', 'velaros:browser'],
    },
  },
] satisfies PersonTemplate[]

/** 模板只由内部版本维护；既有人员始终使用创建时保存的配置。 */
export const InternalPersonTemplates: readonly PersonTemplate[] = Object.freeze(
  TemplateDefinitions.map((template) =>
    Object.freeze({
      ...template,
      configuration: createPersonConfigurationSnapshot(template.configuration),
    })
  )
)
