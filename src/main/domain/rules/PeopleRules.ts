/** 通用身份模板、只读人员快照与持久化边界。 */
import type {
  PersonConfiguration,
  PersonTemplate,
  PersonTemplateCatalogResponse,
  PersonTemplateImportRequest,
} from '@velaros/ipc'
import { z } from 'zod'

export const PeopleStorageLimits = Object.freeze({
  bytes: 16 * 1024 * 1024,
  people: 10_000,
})

const PersonTemplateIdSchema = z.string().uuid()

export const PersonTemplateImportLimits = Object.freeze({
  instructions: 32_000,
  cover: 512 * 1024,
  archiveBytes: 64 * 1024 * 1024,
  expandedBytes: 256 * 1024 * 1024,
  files: 25_000,
  metadataBytes: 1024 * 1024,
  portraitBytes: 64 * 1024,
})

export const PersonTemplateImportRequestSchema = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('github'), url: z.string().trim().min(1).max(2048) }),
  z.strictObject({ source: z.literal('local'), directory: z.string().min(1).max(4096) }),
  z.strictObject({
    source: z.literal('custom'),
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(2000),
    instructions: z.string().trim().min(1).max(PersonTemplateImportLimits.instructions),
    category: z.string().trim().min(1).max(80).optional(),
    tags: z.array(z.string().trim().min(1).max(80)).max(32).optional(),
  }),
]) satisfies z.ZodType<PersonTemplateImportRequest>

export const PersonCreateRequestSchema = z.strictObject({
  templateId: PersonTemplateIdSchema,
  name: z.string().trim().min(1).max(80),
  extraInstructions: z.string().trim().max(8000).optional(),
  responseStyle: z.enum(['concise', 'detailed']).optional(),
  capabilities: z.array(z.string().min(1).max(214)).max(128).optional(),
})

export const PersonIdSchema = z.string().uuid()

export const PersonConfigurationSchema = z.strictObject({
  instructions: z.string().min(1).max(PersonTemplateImportLimits.instructions),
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

const GitHubPortraitSchema = z
  .string()
  .max(4 * Math.ceil(PersonTemplateImportLimits.portraitBytes / 3) + 32)
  .regex(/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/u)
const PortraitSchema = z.number().int().min(1).max(16)

const PersonTemplateSchema = z.strictObject({
  id: PersonTemplateIdSchema,
  version: z.number().int().positive().safe(),
  ...TemplateMetadataShape,
})

const ServerPersonTemplateSchema = PersonTemplateSchema.extend({
  origin: z.literal('server'),
  suggestedName: TemplateMetadataShape.name,
  portrait: PortraitSchema,
})

export const ImportedPersonTemplateSchema = PersonTemplateSchema.extend({
  origin: z.enum(['github', 'local', 'custom']),
  cover: z.string().max(PersonTemplateImportLimits.cover).optional(),
  portrait: GitHubPortraitSchema.optional(),
  githubSource: z
    .strictObject({
      repository: z.string().max(2048),
      commit: z.string().regex(/^[0-9a-f]{40}$/u),
      path: z.string().max(2048),
    })
    .optional(),
  skillSummaries: z.array(z.string().max(320)).max(512).optional(),
})

export const PersonTemplateCatalogResponseSchema = z.strictObject({
  schemaVersion: z.literal(2),
  templates: z
    .array(ServerPersonTemplateSchema)
    .max(1000)
    .refine(
      (templates) => new Set(templates.map((template) => template.id)).size === templates.length
    ),
}) satisfies z.ZodType<PersonTemplateCatalogResponse>

export const PersonCloneRequestSchema = PersonCreateRequestSchema.omit({ templateId: true }).extend(
  {
    sourcePersonId: PersonIdSchema,
  }
)

export const PersonDeleteRequestSchema = z.strictObject({
  personId: PersonIdSchema,
  expectedRevision: z.number().int().nonnegative().safe(),
})

export const PersonUpdateRequestSchema = PersonDeleteRequestSchema.extend({
  name: PersonCreateRequestSchema.shape.name,
  instructions: PersonConfigurationSchema.shape.instructions.refine((text) => !!text.trim()),
  responseStyle: PersonConfigurationSchema.shape.preferences.shape.responseStyle,
  capabilities: PersonConfigurationSchema.shape.capabilities,
})

export const PersonSchema = z.strictObject({
  id: PersonIdSchema,
  revision: z.number().int().positive().safe().optional(),
  portrait: z.union([PortraitSchema, GitHubPortraitSchema]).optional(),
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
  version: z.literal(4),
  people: z
    .array(PersonSchema)
    .max(PeopleStorageLimits.people)
    .refine((people) => new Set(people.map((person) => person.id)).size === people.length, {
      message: 'Person identities must be unique within the local catalog',
    }),
})

/** 复制全部可变成员，模板与人员之间不共享可写配置。 */
export function createPersonTemplateSnapshot(template: PersonTemplate): PersonTemplate {
  return Object.freeze({
    ...template,
    ...(template.origin !== 'server' &&
      template.skillSummaries && { skillSummaries: Object.freeze([...template.skillSummaries]) }),
    ...(template.origin !== 'server' &&
      template.githubSource && { githubSource: Object.freeze({ ...template.githubSource }) }),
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
