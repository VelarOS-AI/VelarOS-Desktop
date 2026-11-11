import type { ContextRecord, ContextStorage } from '@velaros-ai/velaros/context'
import { createContextReference } from '@velaros-ai/velaros/context'

import { userFacingError } from '../../../shared/UserFacingError'

const OwnerRecordTitle = 'desktop:person-binding'

/** 人员绑定随子任务的 Platform 存储持久化；换人创建新子任务，不复用原内部上下文。 */
export async function bindContextPerson(
  storage: ContextStorage,
  sessionId: string,
  personId: Nullable<string>,
  assertCurrent: () => void
): Promise<void> {
  const body = JSON.stringify({ version: 1, personId })
  let objectId: Nullable<string> = null
  for (;;) {
    assertCurrent()
    const state = (await storage.load(sessionId)) ?? {
      version: 0,
      objectReferencesVersion: 1,
      records: [],
      workingSet: { revision: 0, cursor: 0, items: [] },
    }
    assertCurrent()
    const owners = state.records.filter((record) => record.title === OwnerRecordTitle)
    if (owners.length) {
      const existing = owners.length === 1 ? await storage.get(sessionId, owners[0].objectId) : null
      assertCurrent()
      if (existing === body) return
      throw userFacingError(
        'CONFLICT',
        'A child execution cannot change its persisted person identity.',
        {
          key: 'errors.people.taskPersonChanged',
        }
      )
    }
    objectId ??= await storage.put(sessionId, body)
    const record: ContextRecord = {
      ref: await createContextReference(storage, sessionId),
      sequence: state.records.length + 1,
      kind: 'audit',
      title: OwnerRecordTitle,
      objectId,
      chars: body.length,
      sources: [],
      createdAt: new Date().toISOString(),
    }
    assertCurrent()
    if (
      await storage.compareAndSwap(sessionId, state.version, {
        ...state,
        version: state.version + 1,
        records: [...state.records, record],
      })
    )
      return
  }
}
