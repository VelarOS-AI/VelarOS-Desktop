/** 人员目录与创建流程，所有异步操作绑定准入时的账号和登录租约。 */
import type { PeopleCatalog, Person, PersonCreateRequest } from '@velaros/ipc'

import { userFacingError } from '@shared/UserFacingError'

import {
  InternalPersonTemplates,
  PersonCreateRequestSchema,
  PersonIdSchema,
} from '../../domain/rules/PeopleRules'
import type { PeopleStore } from '../../infrastructure/storage/PeopleStore'
import type { SessionAccessApi } from '../runtime/SessionAccess'

interface PeopleServiceOptions {
  store: Pick<PeopleStore, 'list' | 'create'>
  account(): Nullable<string>
  access: Pick<SessionAccessApi, 'createLease'>
}

export interface PeopleServiceApi {
  catalog(): Promise<PeopleCatalog>
  create(request: PersonCreateRequest): Promise<Person>
  get(personId: string): Promise<Person>
}

export class PeopleService implements PeopleServiceApi {
  public constructor(private readonly options: PeopleServiceOptions) {}

  public async catalog(): Promise<PeopleCatalog> {
    const authorization = this.authorize()
    const people = await this.options.store.list(authorization.account, authorization.assertCurrent)
    authorization.assertCurrent()
    return Object.freeze({ templates: InternalPersonTemplates, people })
  }

  public async create(request: PersonCreateRequest): Promise<Person> {
    const authorization = this.authorize()
    const parsed = PersonCreateRequestSchema.safeParse(request)
    if (!parsed.success)
      throw userFacingError(
        'VALIDATION',
        'Person creation accepts only an internal template and a nonempty name of at most 80 characters.',
        { key: 'errors.people.invalidRequest' },
        { cause: parsed.error }
      )
    const template = InternalPersonTemplates.find(
      (candidate) => candidate.id === parsed.data.templateId
    )!
    const person = await this.options.store.create(
      authorization.account,
      parsed.data.name,
      template,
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
