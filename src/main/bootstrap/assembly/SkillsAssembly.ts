import { join } from 'node:path'

import BetterSqlite3 from 'better-sqlite3'

import {
  createNpmSkillInstaller,
  createSkillRegistry,
  type SkillRegistryApi,
} from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { nodeRuntimePackages } from '@velaros-ai/velaros/script'

import builtinSkillDirectories from '../../../../resources/skills/builtin-directories.json'
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { StandardNodeRuntime } from '../../infrastructure/StandardNodeRuntime'
import type { featureStoragePaths } from '../../infrastructure/storage/FeatureStoragePaths'

/** Skill 安装与会话装配共享一个持久注册处，所有写入位于应用用户数据目录。 */
export function assembleSkills(
  shells: ShellHostRegistryApi,
  runtime: StandardNodeRuntime,
  storage: ReturnType<typeof featureStoragePaths>,
  resources: string
): SkillRegistryApi {
  return createSkillRegistry({
    directory: storage.root,
    nodeVersion: runtime.version,
    builtins: builtinSkillDirectories.map((name) => join(resources, 'skills', name)),
    packages: runtime.ready ? nodeRuntimePackages.defaults(runtime.packagesDirectory) : [],
    lock: createExclusiveSqliteLock(
      () => new BetterSqlite3(join(storage.root, 'lock.sqlite'), { timeout: 0 })
    ),
    installer: createNpmSkillInstaller({
      executable: runtime.executable,
      npmCli: runtime.npmCli,
      cacheDirectory: storage.npmCache,
      host: shells.host(storage.root),
    }),
  })
}
