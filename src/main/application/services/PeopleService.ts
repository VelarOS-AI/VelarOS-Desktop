/** 本机人员与简历通过招募生成独立配置快照，公开目录保留独立的请求生命周期。 */
import type {
  Person,
  PersonCloneRequest,
  PersonConfiguration,
  PersonCreateRequest,
  PersonDeleteRequest,
  PersonUpdateRequest,
  PersonTemplate,
  PersonTemplateImportRequest,
} from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { readUserFacingErrorMessage, userFacingError } from '@shared/UserFacingError'

import {
  PersonCloneRequestSchema,
  PersonConfigurationSchema,
  PersonCreateRequestSchema,
  PersonDeleteRequestSchema,
  PersonUpdateRequestSchema,
  PersonIdSchema,
  PersonTemplateImportRequestSchema,
} from '../../domain/rules/PeopleRules'
import type { PeopleStore } from '../../infrastructure/storage/PeopleStore'
import type { PersonTemplateStore } from '../../infrastructure/storage/PersonTemplateStore'

import { type ProductAnalyticsMetricsApi, productRecorder } from '../state/ProductAnalyticsMetrics'

interface PeopleServiceOptions {
  readonly analytics?: ProductAnalyticsMetricsApi
  activation?(): AbortSignal
  unbindPerson(personId: string): Promise<void>
  store: Pick<PeopleStore, 'list' | 'create' | 'update' | 'remove'>
  templates: { list(signal?: AbortSignal): Promise<readonly PersonTemplate[]> }
  imported: Pick<PersonTemplateStore, 'list' | 'get' | 'import' | 'skills'>
}

export interface PeopleServiceApi {
  list(): Promise<readonly Person[]>
  listTemplates(): Promise<readonly PersonTemplate[]>
  listImportedTemplates(): Promise<readonly PersonTemplate[]>
  importTemplate(request: PersonTemplateImportRequest): Promise<PersonTemplate>
  create(request: PersonCreateRequest): Promise<Person>
  update(request: PersonUpdateRequest): Promise<Person>
  remove(request: PersonDeleteRequest): Promise<void>
  get(personId: string): Promise<Person>
  skills(personId: string): Promise<readonly string[]>
  clone(request: PersonCloneRequest): Promise<Person>
}

export class PeopleService implements PeopleServiceApi {
  public constructor(private readonly options: PeopleServiceOptions) {}

  public list(): Promise<readonly Person[]> {
    return this.read(() => this.options.store.list())
  }

  public listTemplates(): Promise<readonly PersonTemplate[]> {
    return this.read((signal) => this.options.templates.list(signal))
  }

  public listImportedTemplates(): Promise<readonly PersonTemplate[]> {
    return this.read(() => this.options.imported.list())
  }

  public async importTemplate(request: PersonTemplateImportRequest): Promise<PersonTemplate> {
    const activation = this.requireAccess()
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
      const template = await this.options.imported.import(parsed.data)
      activation?.throwIfAborted()
      return template
    } catch (error) {
      activation?.throwIfAborted()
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
    const record = productRecorder(this.options.analytics)
    const activation = this.requireAccess()
    const parsed = PersonCreateRequestSchema.safeParse(request)
    if (!parsed.success)
      throw userFacingError(
        'VALIDATION',
        'Person creation requires a registered template and a nonempty name of at most 80 characters.',
        { key: 'errors.people.invalidRequest' },
        { cause: parsed.error }
      )
    const imported = await this.options.imported.get(parsed.data.templateId)
    activation?.throwIfAborted()
    const template =
      imported ??
      (await this.options.templates.list(activation)).find(
        (candidate) => candidate.id === parsed.data.templateId
      )
    activation?.throwIfAborted()
    if (!template)
      throw userFacingError('NOT_FOUND', 'Person template does not exist in the talent library.', {
        key: 'errors.people.templateNotFound',
      })
    const person = await this.options.store.create(parsed.data.name, {
      ...template,
      configuration: this.personalize(template.configuration, parsed.data),
    })
    activation?.throwIfAborted()

    record('people.created')
    return person
  }

  private personalize(
    base: PersonConfiguration,
    options: PersonCreateRequest | PersonCloneRequest
  ): PersonConfiguration {
    const configuration = PersonConfigurationSchema.safeParse({
      ...base,
      instructions: [base.instructions, options.extraInstructions].filter(Boolean).join('\n\n'),
      preferences: {
        ...base.preferences,
        responseStyle: options.responseStyle ?? base.preferences.responseStyle,
      },
      capabilities: [...new Set(options.capabilities ?? base.capabilities)],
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
    return configuration.data
  }

  /** 只向成员档案交付该简历的技能摘要，不传正文与宿主文件路径。 */
  public async skills(personId: string): Promise<readonly string[]> {
    const activation = this.requireAccess()
    const person = await this.get(personId)
    const skills = await this.options.imported.skills(
      person.templateId,
      activation ?? new AbortController().signal
    )
    activation?.throwIfAborted()
    return skills.map((item) => item.summary)
  }

  public async clone(request: PersonCloneRequest): Promise<Person> {
    const record = productRecorder(this.options.analytics)
    const activation = this.requireAccess()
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
    activation?.throwIfAborted()
    // 新 UUID 即新的记忆主体；只复制当前配置，不调用记忆提供方复制经验。
    const person = await this.options.store.create(parsed.data.name, {
      id: source.templateId,
      version: source.templateVersion,
      name: source.specialty,
      portrait: source.portrait,
      description: source.description,
      tags: source.tags,
      configuration: this.personalize(source.configuration, parsed.data),
    })
    activation?.throwIfAborted()

    record('people.cloned')
    return person
  }

  public async update(request: PersonUpdateRequest): Promise<Person> {
    const activation = this.requireAccess()
    const parsed = PersonUpdateRequestSchema.safeParse(request)
    if (!parsed.success)
      throw userFacingError(
        'VALIDATION',
        'Invalid person update request.',
        { key: 'errors.people.invalidEdit' },
        { cause: parsed.error }
      )
    const person = await this.options.store.update(parsed.data)
    activation?.throwIfAborted()
    return person
  }

  public async remove(request: PersonDeleteRequest): Promise<void> {
    const record = productRecorder(this.options.analytics)
    const activation = this.requireAccess()
    const parsed = PersonDeleteRequestSchema.safeParse(request)
    if (!parsed.success)
      throw userFacingError(
        'VALIDATION',
        'Invalid person removal request.',
        { key: 'errors.people.invalidPersonId' },
        { cause: parsed.error }
      )
    await this.options.store.remove(parsed.data)
    record('people.removed')

    // 成员删除已提交。历史目录暂不可写时仍通知所有窗口，启动恢复也会核对目录。
    try {
      await this.options.unbindPerson(parsed.data.personId)
    } catch (error) {
      Log.tag('PeopleService').warn('删除成员后未能完成会话解绑', { error })
    }
    activation?.throwIfAborted()
  }

  public async get(personId: string): Promise<Person> {
    if (!PersonIdSchema.safeParse(personId).success)
      throw userFacingError('VALIDATION', 'Person identity must be a UUID.', {
        key: 'errors.people.invalidPersonId',
      })
    const people = await this.list()
    const person = people.find((candidate) => candidate.id === personId)
    if (!person)
      throw userFacingError('NOT_FOUND', 'Person does not exist in the local catalog.', {
        key: 'errors.people.personNotFound',
      })
    return person
  }

  private requireAccess(): AbortSignal | undefined {
    const signal = this.options.activation?.()
    signal?.throwIfAborted()
    return signal
  }

  private async read<T>(operation: (signal?: AbortSignal) => Promise<T>): Promise<T> {
    const signal = this.requireAccess()
    const result = await operation(signal)
    signal?.throwIfAborted()
    return result
  }
}
