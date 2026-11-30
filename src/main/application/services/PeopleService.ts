/** 本机人员与简历通过招募生成独立配置快照，公开目录保留独立的请求生命周期。 */
import type {
  Person,
  PersonCloneRequest,
  PersonCreateRequest,
  PersonTemplate,
  PersonTemplateImportRequest,
} from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { readUserFacingErrorMessage, userFacingError } from '@shared/UserFacingError'

import {
  PersonCloneRequestSchema,
  PersonConfigurationSchema,
  PersonCreateRequestSchema,
  PersonIdSchema,
  PersonTemplateImportRequestSchema,
} from '../../domain/rules/PeopleRules'
import type { PeopleStore } from '../../infrastructure/storage/PeopleStore'
import type { PersonTemplateStore } from '../../infrastructure/storage/PersonTemplateStore'

interface PeopleServiceOptions {
  store: Pick<PeopleStore, 'list' | 'create'>
  templates: { list(): Promise<readonly PersonTemplate[]> }
  imported: Pick<PersonTemplateStore, 'list' | 'get' | 'import'>
}

export interface PeopleServiceApi {
  list(): Promise<readonly Person[]>
  listTemplates(): Promise<readonly PersonTemplate[]>
  listImportedTemplates(): Promise<readonly PersonTemplate[]>
  importTemplate(request: PersonTemplateImportRequest): Promise<PersonTemplate>
  create(request: PersonCreateRequest): Promise<Person>
  get(personId: string): Promise<Person>
  clone(request: PersonCloneRequest): Promise<Person>
}

export class PeopleService implements PeopleServiceApi {
  public constructor(private readonly options: PeopleServiceOptions) {}

  public list(): Promise<readonly Person[]> {
    return this.options.store.list()
  }

  public listTemplates(): Promise<readonly PersonTemplate[]> {
    return this.options.templates.list()
  }

  public listImportedTemplates(): Promise<readonly PersonTemplate[]> {
    return this.options.imported.list()
  }

  public async importTemplate(request: PersonTemplateImportRequest): Promise<PersonTemplate> {
    const parsed = PersonTemplateImportRequestSchema.safeParse(request)
    if (!parsed.success)
      throw userFacingError(
        'VALIDATION',
        'Invalid résumé creation request.',
        {
          key: 'errors.people.invalidTemplate',
        },
        { cause: parsed.error }
      )
    try {
      return await this.options.imported.import(parsed.data)
    } catch (error) {
      if (readUserFacingErrorMessage(error)) throw error
      const failure = AppError.from(error, request.source === 'github' ? 'NETWORK' : 'VALIDATION')
      const key =
        failure.code === 'LIMIT'
          ? 'errors.people.templateLimit'
          : request.source === 'github'
            ? 'errors.people.githubDownload'
            : 'errors.people.templateImport'
      throw userFacingError(failure.code, failure.message, { key }, { cause: error })
    }
  }

  public async create(request: PersonCreateRequest): Promise<Person> {
    const parsed = PersonCreateRequestSchema.safeParse(request)
    if (!parsed.success)
      throw userFacingError(
        'VALIDATION',
        'Person creation requires a registered template and a nonempty name of at most 80 characters.',
        { key: 'errors.people.invalidRequest' },
        { cause: parsed.error }
      )
    const template =
      (await this.options.imported.get(parsed.data.templateId)) ??
      (await this.options.templates.list()).find(
        (candidate) => candidate.id === parsed.data.templateId
      )
    if (!template)
      throw userFacingError('NOT_FOUND', 'Person template does not exist in the talent library.', {
        key: 'errors.people.templateNotFound',
      })
    const configuration = PersonConfigurationSchema.safeParse({
      ...template.configuration,
      instructions: [template.configuration.instructions, parsed.data.extraInstructions]
        .filter(Boolean)
        .join('\n\n'),
      preferences: {
        ...template.configuration.preferences,
        responseStyle:
          parsed.data.responseStyle ?? template.configuration.preferences.responseStyle,
      },
      capabilities: [...new Set(parsed.data.capabilities ?? template.configuration.capabilities)],
    })
    if (!configuration.success)
      throw userFacingError(
        'VALIDATION',
        'Person configuration exceeds the creation contract.',
        {
          key: 'errors.people.invalidRequest',
        },
        { cause: configuration.error }
      )
    const person = await this.options.store.create(parsed.data.name, {
      ...template,
      configuration: configuration.data,
    })
    return person
  }

  public async clone(request: PersonCloneRequest): Promise<Person> {
    const parsed = PersonCloneRequestSchema.safeParse(request)
    if (!parsed.success)
      throw userFacingError(
        'VALIDATION',
        'Person configuration copy requires source identity and name.',
        {
          key: 'errors.people.invalidRequest',
        },
        { cause: parsed.error }
      )
    const source = await this.get(parsed.data.sourcePersonId)
    // 新 UUID 即新的记忆主体；只复制创建配置，不调用记忆提供方复制经验。
    const person = await this.options.store.create(parsed.data.name, {
      id: source.templateId,
      version: source.templateVersion,
      name: source.specialty,
      description: source.description,
      tags: source.tags,
      configuration: source.configuration,
    })
    return person
  }

  public async get(personId: string): Promise<Person> {
    if (!PersonIdSchema.safeParse(personId).success)
      throw userFacingError('VALIDATION', 'Person identity must be a UUID.', {
        key: 'errors.people.invalidPersonId',
      })
    const people = await this.options.store.list()
    const person = people.find((candidate) => candidate.id === personId)
    if (!person)
      throw userFacingError('NOT_FOUND', 'Person does not exist in the local catalog.', {
        key: 'errors.people.personNotFound',
      })
    return person
  }
}
