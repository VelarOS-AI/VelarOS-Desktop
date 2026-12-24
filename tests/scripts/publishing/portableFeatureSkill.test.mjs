import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

test('the portable author ZIP opens with native tools and runs its documented example', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'VelarOS 作者 '))
  t.after(() => rm(root, { recursive: true, force: true }))
  const archive = join(root, 'Feature 开发.zip')
  const packer = fileURLToPath(
    new URL('../../../scripts/build/packageFeatureDevelopmentSkill.mjs', import.meta.url)
  )
  execFileSync(process.execPath, [packer, archive], { cwd: root })
  if (process.platform === 'win32') {
    execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive], {
      cwd: root,
    })
  } else {
    execFileSync('unzip', ['-q', archive], { cwd: root })
  }

  const guide = join(root, 'velaros-feature-development')
  const text = await readFile(join(guide, 'SKILL.md'), 'utf8')
  assert.match(text, /^name: velaros-feature-development$/mu)
  for (const [, target] of text.matchAll(/\]\(([^)]+)\)/gu)) {
    assert.ok((await readFile(join(guide, target))).length, target)
  }
  const example = join(guide, 'assets', 'line-counter')
  const manifest = JSON.parse(await readFile(join(example, 'feature.json'), 'utf8'))
  const { module, operation } = manifest.contributes.actions[0].call
  const entry = manifest.runtime.modules.find((item) => item.module === module)
  assert.ok((await readFile(join(example, entry.contract))).length)
  const provider = await import(pathToFileURL(join(example, entry.entry)).href)
  assert.equal(provider[operation]({ text: '第一行\r\n \r\n第二行\n' }), 2)
})
