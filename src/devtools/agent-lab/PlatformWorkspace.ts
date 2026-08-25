// 用途：从已安装的 Agent Lab 包或显式环境变量定位 Platform 工作区，不依赖相邻仓库名称。
import { existsSync, readdirSync } from 'node:fs'
import { dirname, parse, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PlatformRootEnvironmentKey = 'VELAROS_PLATFORM_ROOT'

function isPlatformWorkspaceRoot(candidate: string): boolean {
  return existsSync(resolve(candidate, 'packages/agent-lab/package.json'))
}

export function findPlatformWorkspaceRoot(anchor: string): string | null {
  let candidate = resolve(anchor)
  const filesystemRoot = parse(candidate).root
  const visited = new Set<string>()
  while (!visited.has(candidate)) {
    visited.add(candidate)
    if (isPlatformWorkspaceRoot(candidate)) return candidate

    // 支持独立 sibling 仓库和 `projects/*` 聚合目录，但不依赖某个固定父目录或仓库名。
    // 每层只检查直接子目录，命中必须具有 Platform 的 agent-lab workspace 结构。
    const childMatch = existsSync(candidate)
      ? readdirSync(candidate, { withFileTypes: true })
          .filter(
            (entry) =>
              entry.isDirectory() &&
              entry.name !== 'node_modules' &&
              !entry.name.startsWith('.')
          )
          .map((entry) => resolve(candidate, entry.name))
          .find(isPlatformWorkspaceRoot)
      : null
    if (childMatch) return childMatch

    if (candidate === filesystemRoot) break
    candidate = dirname(candidate)
  }
  return null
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

  const packageRoot = findPlatformWorkspaceRoot(
    dirname(fileURLToPath(import.meta.resolve('@velaros-ai/agent-lab/protocol')))
  )
  if (packageRoot) return packageRoot

  const currentWorkspaceRoot = findPlatformWorkspaceRoot(process.cwd())
  if (currentWorkspaceRoot) return currentWorkspaceRoot

  throw new Error(
    `Cannot locate the Platform workspace from @velaros-ai/agent-lab; set ${PlatformRootEnvironmentKey}.`
  )
}
