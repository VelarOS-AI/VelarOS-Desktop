/** 会话接缝显式使用内部模板快照与真实登录租约，持久绑定仍由产品存储执行。 */
import type { Person } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { createSessionAccess } from '../../src/main/application/runtime/SessionAccess'
import type { SessionAccessApi } from '../../src/main/application/runtime/SessionAccess'
import type { PeopleServiceApi } from '../../src/main/application/services/PeopleService'
import { InternalPersonTemplates } from '../../src/main/domain/rules/PeopleRules'

const template = InternalPersonTemplates.find((candidate) => candidate.id === 'engineering')!

export const ConversationFixturePerson: Person = Object.freeze({
  id: '82e3d588-2841-4a0a-873f-c54db4463936',
  name: '测试工程师',
  templateId: template.id,
  templateVersion: template.version,
  createdAt: 1,
  configuration: template.configuration,
})

interface ConversationFixtureIdentity {
  account(): string
  access: SessionAccessApi
  people: Pick<PeopleServiceApi, 'get'>
}

export function createConversationFixtureIdentity(): ConversationFixtureIdentity {
  const access = createSessionAccess()
  access.setAuthenticated(true)
  return {
    account: () => 'conversation-fixture-account',
    access,
    people: {
      get: async (personId) => {
        access.assertAuthenticated()
        if (personId !== ConversationFixturePerson.id)
          throw new AppError('NOT_FOUND', 'Person does not belong to the fixture account.')
        return ConversationFixturePerson
      },
    },
  }
}
