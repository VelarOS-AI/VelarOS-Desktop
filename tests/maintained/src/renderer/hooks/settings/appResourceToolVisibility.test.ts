import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { ProjectToolNames } from '@velaros-ai/project/contracts'

import {
  AllAppResourceToolNames,
  buildAppResourceHiddenToolNames,
} from '../../../../../../src/renderer/src/hooks/settings/appResourceToolVisibility'

void describe('app resource tool visibility', () => {
  void test('keeps Project code understanding visible without CodeGraph', () => {
    const hidden = buildAppResourceHiddenToolNames({
      generatedAt: 1,
      plugins: [
        {
          id: 'codegraph',
          category: 'development-code',
          status: 'fallback',
          installed: false,
          enabled: false,
          installSource: 'not-installed',
          canInstall: true,
          fallbackAvailable: true,
          fallbackReason: 'built-in-language-services',
          missingReason: 'codegraph-resource-missing',
          publisher: 'CodeGraph',
          capabilities: [{ id: 'language-service-fallback', status: 'fallback' }],
          systemPermissions: [],
        },
      ],
    })

    assert.equal(AllAppResourceToolNames.includes(ProjectToolNames.queryCode), false)
    assert.equal(hidden.has(ProjectToolNames.queryCode), false)
  })
})
