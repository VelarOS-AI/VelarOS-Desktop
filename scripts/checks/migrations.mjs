// 用途：检查主进程数据库 migration 编号是否唯一且连续。
// 检查 migration 文件版本号是否唯一且从 001 开始连续递增。
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const migrationsDir = resolve(process.cwd(), 'apps/desktop/src/main/storage/migrations')
const migrationFiles = readdirSync(migrationsDir)
  .filter((name) => /^Migration\d{3}[A-Za-z0-9_]*\.ts$/.test(name))
  .sort()

const versions = migrationFiles.map(
  (fileName) => +fileName.slice('Migration'.length, 'Migration'.length + 3)
)
const uniqueVersions = new Set(versions)

if (versions.length !== uniqueVersions.size) {
  console.error('Duplicate migration versions found.')
  process.exit(1)
}

for (let index = 0; index < versions.length; index++) {
  const expectedVersion = index + 1
  if (versions[index] !== expectedVersion) {
    console.error(
      `Migration versions must be contiguous from 001. Expected ${expectedVersion.toString().padStart(3, '0')}, got ${versions[index].toString().padStart(3, '0')}.`
    )
    process.exit(1)
  }
}

console.log(`Migration files look good. Count: ${migrationFiles.length}`)
