import { basename, join } from 'node:path'

import BetterSqlite3 from 'better-sqlite3'
import { app } from 'electron'

import {
  builtinSkillDirectories,
  createNpmSkillInstaller,
  createSkillRegistry,
  type SkillRegistryApi,
} from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { nodeRuntimePackages } from '@velaros-ai/velaros/script'

import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import {
  resolveStandardNodeExecutable,
  resolveStandardNodeVersion,
  resolveStandardNpmCli,
} from '../../infrastructure/StandardNodeRuntime'

import { storagePathService } from './SharedResources'

/** Skill 安装与会话装配共享一个持久注册处，所有写入位于应用用户数据目录。 */
export function assembleSkills(shells: ShellHostRegistryApi): SkillRegistryApi {
  const directory = join(storagePathService.getDataRootDir(), 'skills')
  const runtimeDirectory = app.isPackaged ? join(process.resourcesPath, 'node-runtime') : undefined
  return createSkillRegistry({
    directory,
    nodeVersion: resolveStandardNodeVersion(),
    builtins: [
      ...builtinSkillDirectories(
        runtimeDirectory ? join(runtimeDirectory, 'skills') : undefined
      ).filter((directory) => basename(directory) === 'browser'),
      ...['project', 'office', 'computeruse', 'visualization'].map((name) =>
        join(
          app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'),
          'skills',
          name
        )
      ),
      join(
        app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'),
        'skills',
        'problem-feedback'
      ),
    ],
    packages: nodeRuntimePackages.defaults(runtimeDirectory),
    lock: createExclusiveSqliteLock(
      () => new BetterSqlite3(join(directory, 'lock.sqlite'), { timeout: 0 })
    ),
    installer: createNpmSkillInstaller({
      executable: resolveStandardNodeExecutable(),
      npmCli: resolveStandardNpmCli(runtimeDirectory),
      cacheDirectory: join(directory, 'npm-cache'),
      host: shells.host(directory),
    }),
  })
}
