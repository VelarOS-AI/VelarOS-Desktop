/** 人员目录与创建流程，所有异步操作绑定准入时的账号和登录租约。 */
import type {
  PeopleCatalog,
  Person,
  PersonCloneRequest,
  PersonCreateRequest,
  PersonTemplate,
  PersonTemplateSaveRequest,
} from '@velaros/ipc'

import { userFacingError } from '@shared/UserFacingError'

import {
  PersonCloneRequestSchema,
  PersonConfigurationSchema,
  PersonCreateRequestSchema,
  PersonIdSchema,
  PersonTemplateSaveRequestSchema,
} from '../../domain/rules/PeopleRules'
import type { PeopleStore } from '../../infrastructure/storage/PeopleStore'
import type { SystemPersonTemplateCatalog } from '../../infrastructure/storage/SystemPersonTemplateCatalog'
import type { SessionAccessApi } from '../runtime/SessionAccess'

interface PeopleServiceOptions {
  store: Pick<PeopleStore, 'list' | 'create' | 'listTemplates' | 'saveTemplate'>
  templates: Pick<SystemPersonTemplateCatalog, 'list'>
  account(): Nullable<string>
  access: Pick<SessionAccessApi, 'createLease'>
}

export interface PeopleServiceApi {
  list(): Promise<readonly Person[]>
  catalog(): Promise<PeopleCatalog>
  create(request: PersonCreateRequest): Promise<Person>
  get(personId: string): Promise<Person>
  saveTemplate(request: PersonTemplateSaveRequest): Promise<PersonTemplate>
  clone(request: PersonCloneRequest): Promise<Person>
}

export class PeopleService implements PeopleServiceApi {
  public constructor(private readonly options: PeopleServiceOptions) {}

  public async list(): Promise<readonly Person[]> {
    const authorization = this.authorize()
    const people = await this.options.store.list(authorization.account, authorization.assertCurrent)
    authorization.assertCurrent()
    return people
  }

  public async catalog(): Promise<PeopleCatalog> {
    const authorization = this.authorize()
    const [people, templates] = await Promise.all([
      this.options.store.list(authorization.account, authorization.assertCurrent),
      this.readTemplates(authorization.account, authorization.assertCurrent),
    ])
    authorization.assertCurrent()
    return Object.freeze({
      templates,
      people,
    })
  }

  public async create(request: PersonCreateRequest): Promise<Person> {
    const authorization = this.authorize()
    const parsed = PersonCreateRequestSchema.safeParse(request)
    if (!parsed.success)
      throw userFacingError(
        'VALIDATION',
        'Person creation requires a registered template and a nonempty name of at most 80 characters.',
        { key: 'errors.people.invalidRequest' },
        { cause: parsed.error }
      )
    const template = (
      await this.readTemplates(authorization.account, authorization.assertCurrent)
    ).find((candidate) => candidate.id === parsed.data.templateId)
    authorization.assertCurrent()
    if (!template)
      throw userFacingError(
        'NOT_FOUND',
        'Person template does not exist in the authenticated account.',
        {
          key: 'errors.people.templateNotFound',
        }
      )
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
    const person = await this.options.store.create(
      authorization.account,
      parsed.data.name,
      { ...template, configuration: configuration.data },
      authorization.assertCurrent
    )
    authorization.assertCurrent()
    return person
  }

  public async saveTemplate(request: PersonTemplateSaveRequest): Promise<PersonTemplate> {
    const authorization = this.authorize()
    const parsed = PersonTemplateSaveRequestSchema.safeParse(request)
    if (!parsed.success)
      throw userFacingError(
        'VALIDATION',
        'Person template does not match the current metadata contract.',
        {
          key: 'errors.people.invalidTemplate',
        },
        { cause: parsed.error }
      )
    const template = await this.options.store.saveTemplate(
      authorization.account,
      parsed.data,
      authorization.assertCurrent
    )
    authorization.assertCurrent()
    return template
  }

  public async clone(request: PersonCloneRequest): Promise<Person> {
    const authorization = this.authorize()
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
    authorization.assertCurrent()
    // 新 UUID 即新的记忆主体；只复制创建配置，不调用记忆提供方复制经验。
    const person = await this.options.store.create(
      authorization.account,
      parsed.data.name,
      {
        id: source.templateId,
        version: source.templateVersion,
        name: source.specialty,
        description: source.description,
        tags: source.tags,
        configuration: source.configuration,
      },
      authorization.assertCurrent
    )
    authorization.assertCurrent()
    return person
  }

  public async get(personId: string): Promise<Person> {
    const authorization = this.authorize()
    if (!PersonIdSchema.safeParse(personId).success)
      throw userFacingError('VALIDATION', 'Person identity must be a UUID.', {
        key: 'errors.people.invalidPersonId',
      })
    const people = await this.options.store.list(authorization.account, authorization.assertCurrent)
    authorization.assertCurrent()
    const person = people.find((candidate) => candidate.id === personId)
    if (!person)
      throw userFacingError('NOT_FOUND', 'Person does not exist in the authenticated account.', {
        key: 'errors.people.personNotFound',
      })
    return person
  }

  private async readTemplates(
    account: string,
    assertCurrent: () => void
  ): Promise<readonly PersonTemplate[]> {
    const [system, custom] = await Promise.all([
      this.options.templates.list(),
      this.options.store.listTemplates(account, assertCurrent),
    ])
    assertCurrent()
    return Object.freeze([...system, ...custom])
  }

  private authorize(): { account: string; assertCurrent(): void } {
    const lease = this.options.access.createLease()
    const account = this.options.account()
    if (!account)
      throw userFacingError(
        'AUTH',
        'People operations require an authenticated account identity.',
        {
          key: 'errors.people.accountRequired',
        }
      )
    const assertCurrent = (): void => {
      lease.assertCurrent()
      if (this.options.account() !== account)
        throw userFacingError('AUTH', 'Account identity changed during a People operation.', {
          key: 'errors.people.accountChanged',
        })
    }
    assertCurrent()
    return { account, assertCurrent }
  }
}
