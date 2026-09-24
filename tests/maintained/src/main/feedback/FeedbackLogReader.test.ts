import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { FeedbackLogReader } from '../../../../../src/main/platform/application/services/FeedbackLogReader'

test('collects only the three newest ordinary logs with bounded tails and anonymous filenames', async () => {
  const root = await mkdtemp(join(tmpdir(), 'feedback-log-reader-'))
  try {
    const logs = join(root, 'logs')
    await mkdir(logs)
    for (let index = 0; index < 4; index += 1) {
      const path = join(logs, `application-${index}.log.1`)
      await writeFile(path, index === 3 ? 'x'.repeat(1_024 * 1_024 + 20) + 'tail' : `log-${index}`)
      await utimes(path, 1_000 + index, 1_000 + index)
    }
    await writeFile(join(logs, 'credentials.json'), 'outside diagnostic policy')
    await writeFile(join(root, 'private.txt'), 'must not include')
    await symlink(join(root, 'private.txt'), join(logs, 'linked.log'))
    await mkdir(join(logs, 'directory.log'))
    const entries = await new FeedbackLogReader(logs).readRecent()
    assert.deepEqual(
      entries.map((entry) => entry.path),
      ['logs/recent-1.log', 'logs/recent-2.log', 'logs/recent-3.log']
    )
    assert.equal(Buffer.byteLength(entries[0]!.content), 1_024 * 1_024)
    assert(entries[0]!.content.endsWith('tail'))
    assert.equal(entries[1]!.content, 'log-2')
    assert.equal(entries[2]!.content, 'log-1')
    assert.deepEqual(await new FeedbackLogReader(join(root, 'absent')).readRecent(), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
