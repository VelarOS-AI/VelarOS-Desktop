// 用途：检查 Host/官方 Mod migration 编号是否唯一且连续（sqlite DDL 与 settings.json 两条车道同一把尺子）。
// 检查 migration 文件版本号是否唯一且从 001 开始连续递增。
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const modsRoot = resolve(process.cwd(), 'src/mods')
const modStorageMigrationDirectories = existsSync(modsRoot)
  ? readdirSync(modsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join('src/mods', entry.name, 'main/storage'))
      .filter((directory) => existsSync(resolve(process.cwd(), directory)))
  : []

// 两条 migration 车道：介质不同（sqlite 表 vs settings.json），编号纪律完全一致。
// 配置车道见 src/main/config/migrations/MigrationTypes.ts（游标是 configSchemaVersion）。
const migrationLanes = [
  {
    label: 'storage',
    directories: ['src/main/storage/migrations', ...modStorageMigrationDirectories],
    prefix: 'Migration',
  },
  {
    label: 'config',
    directories: ['src/main/config/migrations'],
    prefix: 'ConfigMigration',
  },
]

let total = 0

for (const lane of migrationLanes) {
  const filePattern = new RegExp(`^${lane.prefix}\\d{3}[A-Za-z0-9_]*\\.ts$`)
  const migrationFiles = lane.directories
    .flatMap((directory) =>
      readdirSync(resolve(process.cwd(), directory))
        .filter((name) => filePattern.test(name))
        .map((name) => ({ directory, name }))
    )
    .sort((left, right) => left.name.localeCompare(right.name))

  const versions = migrationFiles.map(
    ({ name }) => +name.slice(lane.prefix.length, lane.prefix.length + 3)
  )
  const uniqueVersions = new Set(versions)

  if (versions.length !== uniqueVersions.size) {
    console.error(
      `Duplicate migration versions found in ${lane.label} lane: ${migrationFiles.map(({ directory, name }) => `${directory}/${name}`).join(', ')}`
    )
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
