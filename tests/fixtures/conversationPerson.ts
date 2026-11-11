/** 会话接缝显式提供最小人员快照与真实登录租约，持久绑定由产品存储执行。 */
import type { Person } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import type { SessionAccessApi } from '../../src/main/application/runtime/SessionAccess'
import { createSessionAccess } from '../../src/main/application/runtime/SessionAccess'
import type { PeopleServiceApi } from '../../src/main/application/services/PeopleService'

import { createPersonTemplateFixture } from './personTemplate'

export const ConversationFixturePerson: Person = Object.freeze({
  id: '82e3d588-2841-4a0a-873f-c54db4463936',
  name: '测试人员',
  specialty: '测试专业',
  description: '执行接缝验证。',
  tags: [],
  templateId: '494303d3-69de-46e6-a8cb-989375d91f29',
  templateVersion: 1,
  createdAt: 1,
  configuration: createPersonTemplateFixture().configuration,
})

interface ConversationFixtureIdentity {
  handoff(): Promise<null>
  account(): string
  access: SessionAccessApi
  people: Pick<PeopleServiceApi, 'get' | 'list'>
}

export function createConversationFixtureIdentity(): ConversationFixtureIdentity {
  const access = createSessionAccess()
  access.setAuthenticated(true)
  return {
    handoff: async () => null,
    account: () => 'conversation-fixture-account',
    access,
    people: {
      list: async () => {
        access.assertAuthenticated()
        return [ConversationFixturePerson]
      },
      get: async (personId) => {
        access.assertAuthenticated()
        if (personId !== ConversationFixturePerson.id)
          throw new AppError('NOT_FOUND', 'Person does not belong to the fixture account.')
        return ConversationFixturePerson
      },
    },
  }
}
