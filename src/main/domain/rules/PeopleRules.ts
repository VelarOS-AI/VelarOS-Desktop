/** 通用身份模板、只读人员快照与持久化边界。 */
import type {
  PersonConfiguration,
  PersonTemplate,
  PersonTemplateCatalogResponse,
} from '@velaros/ipc'
import { z } from 'zod'

export const PeopleStorageLimits = Object.freeze({
  bytes: 16 * 1024 * 1024,
  people: 10_000,
})

const PersonTemplateIdSchema = z.string().uuid()

export const PersonCreateRequestSchema = z.strictObject({
  templateId: PersonTemplateIdSchema,
  name: z.string().trim().min(1).max(80),
  extraInstructions: z.string().trim().max(8000).optional(),
  responseStyle: z.enum(['concise', 'detailed']).optional(),
  capabilities: z.array(z.string().min(1).max(214)).max(128).optional(),
})

export const PersonIdSchema = z.string().uuid()

export const PersonConfigurationSchema = z.strictObject({
  instructions: z.string().min(1).max(32_000),
  preferences: z.strictObject({
    responseStyle: z.enum(['concise', 'detailed']),
    language: z.literal('auto'),
  }),
  capabilities: z.array(z.string().min(1).max(214)).max(128),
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

const PersonTemplateSchema = z.strictObject({
  id: PersonTemplateIdSchema,
  version: z.number().int().positive().safe(),
  origin: z.literal('server'),
  ...TemplateMetadataShape,
})

export const PersonTemplateCatalogResponseSchema = z.strictObject({
  schemaVersion: z.literal(1),
  templates: z
    .array(PersonTemplateSchema)
    .max(1000)
    .refine(
      (templates) => new Set(templates.map((template) => template.id)).size === templates.length
    ),
}) satisfies z.ZodType<PersonTemplateCatalogResponse>

export const PersonCloneRequestSchema = z.strictObject({
  sourcePersonId: PersonIdSchema,
  name: z.string().trim().min(1).max(80),
})

export const PersonSchema = z.strictObject({
  id: PersonIdSchema,
  specialty: z.string().min(1).max(80),
  description: z.string().max(2000),
  tags: z.array(z.string().min(1).max(80)).max(32),
  name: z
    .string()
    .min(1)
    .max(80)
    .refine((name) => name === name.trim()),
  templateId: z.string().min(1).max(128),
  templateVersion: z.number().int().positive(),
  createdAt: z.number().int().nonnegative(),
  configuration: PersonConfigurationSchema,
})

export const PeopleStateSchema = z.strictObject({
  version: z.literal(3),
  accountHash: z.string().regex(/^[a-f0-9]{64}$/u),
  people: z
    .array(PersonSchema)
    .max(PeopleStorageLimits.people)
    .refine((people) => new Set(people.map((person) => person.id)).size === people.length, {
      message: 'Person identities must be unique within an account',
    }),
})

/** 复制全部可变成员，模板与人员之间不共享可写配置。 */
export function createPersonTemplateSnapshot(template: PersonTemplate): PersonTemplate {
  return Object.freeze({
    ...template,
    categoryPath: Object.freeze([...template.categoryPath]),
    tags: Object.freeze([...template.tags]),
    configuration: createPersonConfigurationSnapshot(template.configuration),
  })
}

/** 创建时复制配置，后续服务器简历更新不会改动本地人员。 */
export function createPersonConfigurationSnapshot(
  configuration: PersonConfiguration
): PersonConfiguration {
  return Object.freeze({
    ...configuration,
    preferences: Object.freeze({ ...configuration.preferences }),
    capabilities: Object.freeze([...configuration.capabilities]),
  })
}
