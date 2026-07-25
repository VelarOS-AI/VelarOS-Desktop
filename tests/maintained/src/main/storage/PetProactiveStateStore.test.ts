import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { PetProactiveStateStore } from '../../../../../apps/desktop/src/main/storage/pet/PetProactiveStateStore'

void test('persists the proactive decision ledger atomically and tolerates corruption', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-pet-proactive-'))
  const filePath = join(directory, 'state.json')
  try {
    const store = new PetProactiveStateStore(filePath)
    store.write({
      lastDeliveredAt: 100,
      deliveryDay: '2026-7-18',
      deliveryCount: 2,
      topicDeliveredAt: { 'scheduled:task-1': 100 },
      decisions: [
        {
          at: 100,
          candidateId: 'candidate-1',
          topicKey: 'scheduled:task-1',
          kind: 'scheduled-task-completed',
          score: 0.86,
          outcome: 'delivered',
          reason: 'policy-passed',
        },
      ],
    })

    assert.match(await readFile(filePath, 'utf8'), /"candidate-1"/u)
    assert.equal(store.read().deliveryCount, 2)

    await writeFile(filePath, '{not-json', 'utf8')
    assert.deepEqual(store.read(), {
      lastDeliveredAt: 0,
      deliveryDay: '',
      deliveryCount: 0,
      topicDeliveredAt: {},
      decisions: [],
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
