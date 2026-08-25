import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { findPlatformWorkspaceRoot } from '../../../../src/devtools/agent-lab/PlatformWorkspace'

void test('locates Platform beside Desktop inside an arbitrary projects directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-platform-workspace-'))
  try {
    const desktop = join(root, 'workspace', 'projects', 'desktop-current')
    const platform = join(root, 'workspace', 'projects', 'platform-current')
    await Promise.all([
      mkdir(desktop, { recursive: true }),
      mkdir(join(platform, 'packages', 'agent-lab'), { recursive: true }),
    ])
    await writeFile(join(platform, 'packages', 'agent-lab', 'package.json'), '{}\n', 'utf8')

    assert.equal(findPlatformWorkspaceRoot(desktop), platform)
    assert.equal(findPlatformWorkspaceRoot(join(desktop, 'node_modules', 'installed-package')), platform)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
