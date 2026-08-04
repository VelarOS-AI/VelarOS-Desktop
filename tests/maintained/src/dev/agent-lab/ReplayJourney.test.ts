import assert from 'node:assert/strict'
import { test } from 'node:test'

import { replayJourney } from '../../../../../dev/agent-lab/ReplayJourney'
import { getDesktopRealTask } from '../../../../../dev/agent-lab/TaskCatalog'

void test('routes only vision-required real tasks to the AirJelly Pro tier', () => {
  const visionTask = getDesktopRealTask('browser-096-read-image-active-users')
  const textTask = getDesktopRealTask('browser-001-read-service-component')
  assert.ok(visionTask)
  assert.ok(textTask)

  assert.deepEqual(replayJourney(visionTask).legs[0]?.driverParameters, {
    config: { provider: 'airjelly', model: 'pro' },
  })
  assert.deepEqual(replayJourney(textTask).legs[0]?.driverParameters, {})
})
