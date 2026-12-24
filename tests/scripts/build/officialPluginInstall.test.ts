/// <reference types="bun-types/sqlite" />
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Script } from 'node:vm'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'

import { createSkillRegistry } from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { FeatureImport } from '@main/infrastructure/storage/FeatureImport'
import { featureStoragePaths } from '@main/infrastructure/storage/FeatureStoragePaths'
import { PluginStore } from '@main/infrastructure/storage/PluginStore'

// 使用真实 Pro 安装介质中的索引和离线响应。验证前释放导入暂存与原归档展开目录。
const resources = process.env.VELAROS_TEST_PLUGIN_RESOURCES
const target = `${process.platform}-${process.arch}`
const windows = process.platform === 'win32'
for (const id of ['python', 'computeruse', 'office', 'markitdown', 'browser']) {
  test.skipIf(!resources)(
    `Pro installs the offline ${id} archive into the SkillRegistry`,
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'velaros-official-install-'))
      try {
        const storage = featureStoragePaths(root)
        const archives = new PluginStore(storage.downloads, join(resources!, 'features', 'plugins'))
        const manifest = archives.catalog().find((item) => item.id === id)!
        const entry = archives.seeds()[id]!
        expect(entry.version).toBe(manifest.version)
        const record = entry.platforms[target]!
        const signal = new AbortController().signal
        const staged = await archives.prepare(
          manifest,
          archives.seedResponse(record.file),
          record,
          signal
        )
        const imported = await new FeatureImport(storage.imports).prepare(staged.directory, signal)
        const registry = createSkillRegistry({
          directory: storage.root,
          nodeVersion: process.versions.node,
          lock: createExclusiveSqliteLock(() => new Database(join(root, 'lock.db'))),
          installer: {
            async install() {
              throw new Error('An offline skill attempted npm install')
            },
          },
        })
        const installed = await registry.install({ directory: imported.directory }, signal)
        await imported.release()
        await archives.discard(staged.generation)
        expect(installed.manifest.name).toBe(`@velaros-ai/skill-${id}`)
        expect(installed.manifest.version).toBe(entry.version)
        const runtime = join(installed.directory, 'resources', id, `${id}-${target}`)
        if (id === 'python' || id === 'markitdown') {
          const python = join(runtime, 'python', windows ? 'python.exe' : 'bin/python3')
          const probe =
            id === 'python'
              ? 'import numpy, pandas, docx; print(6 * 7)'
              : 'from io import BytesIO; from markitdown import MarkItDown; print(MarkItDown().convert_stream(BytesIO(b"42"), file_extension=".txt").text_content)'
          expect(
            execFileSync(python, ['-IB', '-c', probe], { encoding: 'utf8', timeout: 60000 }).trim()
          ).toBe('42')
        } else if (id === 'computeruse') {
          const driver = join(runtime, windows ? 'cua-driver.exe' : 'cua-driver')
          expect(
            execFileSync(driver, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim()
          ).toBeTruthy()
        } else if (id === 'office') {
          const directory = join(installed.directory, 'resources/office/preview')
          expect(await readFile(join(directory, 'index.html'), 'utf8')).toContain('./preview.js')
          const bundle = await readFile(join(directory, 'preview.js'), 'utf8')
          expect(new Script(bundle)).toBeInstanceOf(Script)
        } else {
          expect(
            (await stat(join(installed.directory, manifest.skills[0]!, 'SKILL.md'))).size
          ).toBeGreaterThan(0)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    },
    180000
  )
}
