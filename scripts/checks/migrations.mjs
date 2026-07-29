// 用途：检查 migration 编号是否唯一且连续（sqlite DDL 与 settings.json 两条车道同一把尺子）。
// 检查 migration 文件版本号是否唯一且从 001 开始连续递增。
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'

// 两条 migration 车道：介质不同（sqlite 表 vs settings.json），编号纪律完全一致。
// 配置车道见 apps/desktop/src/main/config/migrations/MigrationTypes.ts（游标是 configSchemaVersion）。
const migrationLanes = [
  { label: 'storage', directory: 'apps/desktop/src/main/storage/migrations', prefix: 'Migration' },
  { label: 'config', directory: 'apps/desktop/src/main/config/migrations', prefix: 'ConfigMigration' },
]

let total = 0

for (const lane of migrationLanes) {
  const migrationsDir = resolve(process.cwd(), lane.directory)
  const filePattern = new RegExp(`^${lane.prefix}\\d{3}[A-Za-z0-9_]*\\.ts$`)
  const migrationFiles = readdirSync(migrationsDir)
    .filter((name) => filePattern.test(name))
    .sort()

  const versions = migrationFiles.map(
    (fileName) => +fileName.slice(lane.prefix.length, lane.prefix.length + 3)
  )
  const uniqueVersions = new Set(versions)

  if (versions.length !== uniqueVersions.size) {
    console.error(`Duplicate migration versions found in ${lane.label} lane.`)
    process.exit(1)
  }

  for (let index = 0; index < versions.length; index++) {
    const expectedVersion = index + 1
    if (versions[index] !== expectedVersion) {
      console.error(
        `[${lane.label}] Migration versions must be contiguous from 001. Expected ${expectedVersion.toString().padStart(3, '0')}, got ${versions[index].toString().padStart(3, '0')}.`
      )
      process.exit(1)
    }
  }

  if (migrationFiles.length === 0) {
    console.error(`[${lane.label}] No migration files found; the lane must keep at least 001.`)
    process.exit(1)
  }

  total += migrationFiles.length
  console.log(`[${lane.label}] Migration files look good. Count: ${migrationFiles.length}`)
}

console.log(`Migration files look good. Total: ${total}`)
