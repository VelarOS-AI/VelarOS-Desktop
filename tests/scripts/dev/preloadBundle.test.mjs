import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

test('fast dev preload runs with only the Electron sandbox require', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-preload-bundle-'))
  try {
    execFileSync(
      process.execPath,
      ['scripts/dev/devFast.mjs', '--build-only', '--outDir', directory],
      {
        stdio: 'pipe',
        timeout: 30000,
      }
    )
    const source = await readFile(join(directory, 'preload/index.js'), 'utf8')
    const exposed = new Map()
    runInNewContext(source, {
      process: { platform: 'win32' },
      require(name) {
        assert.equal(name, 'electron', `sandbox cannot require ${name}`)
        return {
          contextBridge: { exposeInMainWorld: (key, value) => exposed.set(key, value) },
          ipcRenderer: {},
        }
      },
    })
    assert.ok(exposed.get('electron').ipcRenderer)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
