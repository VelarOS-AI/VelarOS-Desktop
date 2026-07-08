import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

import { DirectoryEntries } from '../../../src/main/workspace/workbench/FileEntries'
import { PathResolver } from '../../../src/main/workspace/workbench/PathResolver'
import { SearchIndex } from '../../../src/main/workspace/workbench/SearchIndex'

function createSearchIndex(): SearchIndex {
  const pathResolver = new PathResolver()
  return new SearchIndex(pathResolver, new DirectoryEntries(pathResolver))
}

test('project indexing keeps root profile files and source roots when candidate traversal is capped', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-workbench-index-'))

  try {
    for (let index = 0; index < 810; index += 1) {
      const directory = join(root, `aaa-${String(index).padStart(3, '0')}`)
      await mkdir(directory)
      await writeFile(join(directory, 'fixture.ts'), `export const value${index} = ${index}\n`)
    }

    await mkdir(join(root, 'docs'))
    for (let index = 0; index < 160; index += 1) {
      await writeFile(join(root, 'docs', `guide-${String(index).padStart(3, '0')}.md`), '# Guide\n')
    }

    await mkdir(join(root, 'src'))
    await writeFile(join(root, 'src', 'index.ts'), 'export const app = true\n')
    await writeFile(join(root, 'package.json'), '{"name":"large-project","scripts":{"dev":"vite"}}\n')
    await writeFile(join(root, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}\n')

    const result = await createSearchIndex().indexProject({
      projectRoot: root,
      maxDepth: 2,
      maxFiles: 120,
    })

    expect(result.truncated).toBe(true)
    expect(result.files.some((file) => file.path === 'package.json')).toBe(true)
    expect(result.files.some((file) => file.path === 'tsconfig.json')).toBe(true)
    expect(result.files.some((file) => file.path === 'src/index.ts')).toBe(true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
