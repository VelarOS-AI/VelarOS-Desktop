import { readFile } from 'node:fs/promises'

import {
  messagePayloadReferences,
  parseMessagePayloadBlob,
  payloadReadError,
} from '../../domain/rules/HistoryPayloads'
import type { SessionSavePlan, StoredMessageEnvelope } from '../../domain/types/HistoryTypes'
import type { SnapshotWriteBatchApi } from '../../infrastructure/storage/SnapshotWriteBatch'
import { getMessagePayloadPath } from '../../utils/history'

/** 中立字符串对象只负责不可变 IO；没有独立保存快照、队列或清理权。 */
export class MessagePayloadFiles {
  public async prepare(
    dir: string,
    plan: SessionSavePlan,
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    await batch.prepareAll(
      [...plan.payloads].map(([hash, blob]) =>
        batch.stageImmutable(getMessagePayloadPath(dir, hash), blob)
      )
    )
  }

  public prepareSync(dir: string, plan: SessionSavePlan, batch: SnapshotWriteBatchApi): void {
    for (const [hash, blob] of plan.payloads)
      batch.stageImmutableSync(getMessagePayloadPath(dir, hash), blob)
  }

  public async load(
    dir: string,
    messages: readonly StoredMessageEnvelope[]
  ): Promise<Record<string, string>> {
    const references = messagePayloadReferences(messages)
    const bytes = new Map<string, Promise<string>>()
    for (const hash of references.values())
      if (!bytes.has(hash)) {
        const path = getMessagePayloadPath(dir, hash)
        bytes.set(
          hash,
          readFile(path)
            .then((raw) => parseMessagePayloadBlob(raw, hash))
            .catch((error: unknown) => {
              throw payloadReadError(path, error)
            })
        )
      }
    const results = await Promise.allSettled(
      [...references].map(async ([id, hash]) => [id, await bytes.get(hash)!] as const)
    )
    const entries: Array<readonly [string, string]> = []
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason
      entries.push(result.value)
    }
    return Object.fromEntries(entries)
  }
}
