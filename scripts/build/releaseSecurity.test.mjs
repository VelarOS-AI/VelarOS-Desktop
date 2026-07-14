// 用途：锁定正式构建门禁会拒绝源码、source map 文件和内嵌 sourceMappingURL。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'

import { assertSafeFileTree } from './releaseSecurity.mjs'

const cleanupRoots = []

afterEach(async () => {
  await Promise.all(cleanupRoots.splice(0).map((root) => rm(root, { force: true, recursive: true })))
})

async function fixture(files) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-release-security-'))
  cleanupRoots.push(root)
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, content)
  }
  return root
}

test('accepts minified bundles without source map metadata', async () => {
  const root = await fixture({
    'main/index.js': 'const value=1;export{value};',
    'renderer/index.css': '.app{display:block}',
  })
  const files = await assertSafeFileTree(root, 'fixture')
  assert.equal(files.length, 2)
})

test('rejects source map and TypeScript files', async () => {
  const root = await fixture({ 'main/index.js.map': '{}', 'preload/index.ts': 'export {}' })
  await assert.rejects(assertSafeFileTree(root, 'fixture'), /源码或 source map/u)
})

test('rejects hidden sourceMappingURL directives inside bundles', async () => {
  const root = await fixture({ 'main/index.js': '(()=>{})();\n//# sourceMappingURL=index.js.map\n' })
  await assert.rejects(assertSafeFileTree(root, 'fixture'), /sourceMappingURL/u)
})

test('does not confuse compiler sourceMappingURL templates with bundle metadata', async () => {
  const root = await fixture({
    'main/index.js': 'const compilerTemplate=`//# sourceMappingURL=${url}`;export{compilerTemplate};',
  })
  await assert.doesNotReject(assertSafeFileTree(root, 'fixture'))
})
