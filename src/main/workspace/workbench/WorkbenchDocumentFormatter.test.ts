import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import {
  clearWorkbenchProjectPrettierCache,
  formatWorkbenchDocumentWithProjectPrettier,
} from './WorkbenchDocumentFormatter'

void describe('WorkbenchDocumentFormatter project environment', () => {
  void test('resolves Prettier from the nearest monorepo package', async () => {
    const projectRoot = await realpath(await mkdtemp(join(tmpdir(), 'velaros-prettier-project-')))
    const packageRoot = join(projectRoot, 'apps', 'web')
    const prettierRoot = join(packageRoot, 'node_modules', 'prettier')
    const targetPath = join(packageRoot, 'src', 'app.js')

    try {
      await mkdir(join(packageRoot, 'src'), { recursive: true })
      await mkdir(prettierRoot, { recursive: true })
      await writeFile(join(projectRoot, 'package.json'), '{"private":true}\n')
      await writeFile(join(packageRoot, 'package.json'), '{"name":"@example/web"}\n')
      await writeFile(
        join(prettierRoot, 'package.json'),
        '{"name":"prettier","version":"1.0.0","main":"index.cjs"}\n'
      )
      await writeFile(
        join(prettierRoot, 'index.cjs'),
        [
          "exports.getFileInfo = async () => ({ ignored: false, inferredParser: 'babel' })",
          'exports.resolveConfig = async () => ({ semi: false })',
          'exports.format = async (source, options) => `nested:${source}:${String(options.semi)}`',
          '',
        ].join('\n')
      )
      await writeFile(targetPath, 'const answer = 42')

      const formatted = await formatWorkbenchDocumentWithProjectPrettier({
        projectRoot,
        absolutePath: targetPath,
        content: 'const answer = 42',
      })

      assert.equal(formatted, 'nested:const answer = 42:false')
    } finally {
      clearWorkbenchProjectPrettierCache(projectRoot)
      await rm(projectRoot, { recursive: true, force: true })
    }
  })
})
