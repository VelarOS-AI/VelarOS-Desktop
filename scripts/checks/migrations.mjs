// 用途：检查当前宿主登记的迁移与文件一致，版本单调且不复用。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = 'src/main/platform/infrastructure/storage/Migrations.ts'
const assembly = readFileSync(join(root, 'index.ts'), 'utf8')
const registered = [...assembly.matchAll(/from '\.\/(Migration\d{3}[A-Za-z0-9_]+)'/gu)].map(
  (match) => `${match[1]}.ts`
)
const files = readdirSync(root)
  .filter((name) => /^Migration\d{3}.*\.ts$/u.test(name))
  .sort()
assert.deepEqual(registered, files, '宿主迁移文件必须全部按顺序登记')
assert.ok(files.length > 0, '宿主至少登记初始存储基线')
let previous = 0
for (const file of files) {
  const version = Number(file.slice('Migration'.length, 'Migration'.length + 3))
  const source = readFileSync(join(root, file), 'utf8')
  assert.ok(version > previous, '迁移版本必须递增，不能复用已分配版本')
  assert.match(source, new RegExp(`version: ${version}\\b`), '文件编号与迁移版本必须一致')
  previous = version
}
console.log(`Host migration registration verified: ${files.length} migrations`)
