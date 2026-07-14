import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { DirectoryListing } from './DirectoryListing'
import { DirectoryEntries } from './FileEntries'
import { PathResolver } from './PathResolver'

void describe('DirectoryListing', () => {
  void test('keeps child detection lazy and rejects symlinks that leave the project', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'velaros-directory-listing-'))
    const outsideRoot = await mkdtemp(join(tmpdir(), 'velaros-directory-listing-outside-'))

    try {
      await mkdir(join(projectRoot, 'empty'))
      await mkdir(join(projectRoot, 'folder'))
      await writeFile(join(projectRoot, 'folder', 'child.ts'), 'export {}')
      await writeFile(join(projectRoot, 'index.ts'), 'export {}')
      await writeFile(join(outsideRoot, 'outside.ts'), 'export {}')
      await symlink(join(projectRoot, 'folder'), join(projectRoot, 'inside-link'))
      await symlink(outsideRoot, join(projectRoot, 'outside-link'))

      const paths = new PathResolver()
      const listing = new DirectoryListing(paths, new DirectoryEntries(paths))
      const result = await listing.listDirectory({
        projectRoot,
        path: '.',
        includeHidden: false,
      })

      assert.deepEqual(
        result.entries.map((entry) => entry.name),
        ['empty', 'folder', 'inside-link', 'index.ts']
      )
      assert.equal(result.entries.find((entry) => entry.name === 'empty')?.hasChildren, false)
      assert.equal(result.entries.find((entry) => entry.name === 'folder')?.hasChildren, true)
      assert.equal(result.entries.find((entry) => entry.name === 'inside-link')?.hasChildren, true)
    } finally {
      await Promise.all([
        rm(projectRoot, { recursive: true, force: true }),
        rm(outsideRoot, { recursive: true, force: true }),
      ])
    }
  })
})
