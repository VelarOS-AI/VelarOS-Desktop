import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  AllAppResourceToolNames,
  buildAppResourceHiddenToolNames,
} from '../../../../../../src/renderer/src/hooks/settings/appResourceToolVisibility'

/** 项目代码理解工具在持久会话里的名字。 */
const ProjectCodeToolName = 'project:code'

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

    assert.equal(AllAppResourceToolNames.includes(ProjectCodeToolName), false)
    assert.equal(hidden.has(ProjectCodeToolName), false)
  })
})
