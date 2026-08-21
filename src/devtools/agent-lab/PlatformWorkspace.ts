// 用途：从已安装的 Agent Lab 包或显式环境变量定位 Platform 工作区，不依赖相邻仓库名称。
import { existsSync } from 'node:fs'
import { dirname, parse, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PlatformRootEnvironmentKey = 'VELAROS_PLATFORM_ROOT'

function isPlatformWorkspaceRoot(candidate: string): boolean {
  return existsSync(resolve(candidate, 'packages/agent-lab/package.json'))
}

export function resolvePlatformWorkspaceRoot(): string {
  const explicitRoot = process.env[PlatformRootEnvironmentKey]?.trim()
  if (explicitRoot) {
    const resolvedRoot = resolve(explicitRoot)
    if (!isPlatformWorkspaceRoot(resolvedRoot)) {
      throw new Error(
        `${PlatformRootEnvironmentKey} must point to a Platform workspace containing packages/agent-lab.`
      )
    }
    return resolvedRoot
  }

  let candidate = dirname(fileURLToPath(import.meta.resolve('@velaros-ai/agent-lab/protocol')))
  const filesystemRoot = parse(candidate).root
  while (candidate !== filesystemRoot) {
    if (isPlatformWorkspaceRoot(candidate)) return candidate
    candidate = dirname(candidate)
  }

  throw new Error(
    `Cannot locate the Platform workspace from @velaros-ai/agent-lab; set ${PlatformRootEnvironmentKey}.`
  )
}
