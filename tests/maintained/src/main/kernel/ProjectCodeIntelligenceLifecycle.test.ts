import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { ProjectCodeIndexLifecycle } from '../../../../../src/mods/project/main/code/indexing/ProjectCodeIndexLifecycle'

const projectContributionSource = readFileSync(
  new URL('../../../../../src/mods/project/main/contribution.ts', import.meta.url),
  'utf8'
)

void describe('Project code-intelligence lifecycle', () => {
  void test('fails closed before indexing and closes CodeGraph resources on deactivation', async () => {
    let active = false
    let closeCount = 0
    const codeIntelligence = {
      closeAll: async () => {
        closeCount += 1
      },
    }
    const lifecycle = new ProjectCodeIndexLifecycle(codeIntelligence as never, {
      codeGraphSyncDebounceMs: 0,
      isEnabled: () => active,
    })

    await assert.rejects(() => lifecycle.beginProjectIndex('/tmp/inactive-project-mod'), {
      message: /Project Mod 未启用/u,
    })
    await lifecycle.syncProjectCodeGraph('/tmp/inactive-project-mod')
    lifecycle.scheduleProjectCodeGraphSync('/tmp/inactive-project-mod')
    await lifecycle.deactivate()
    assert.equal(closeCount, 1)

    active = true
    assert.match(projectContributionSource, /id:\s*'project\.code-intelligence'/u)
  })
})
