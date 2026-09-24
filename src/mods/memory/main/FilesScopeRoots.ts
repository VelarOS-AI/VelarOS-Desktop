import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
import { join } from 'node:path'

import {
  buildProjectMemoryScope,
  buildSiteMemoryScope,
  SYSTEM_MEMORY_SCOPE,
} from '@velaros-ai/memory'
import type { MemoryFilesScopeRoot } from '@velaros-ai/memory/files'

/** 项目面记忆的仓内落点：跟着 git 走是**特性**（§九 9.5），因此不补 .gitignore。 */
const ProjectMemoryDirectorySegments = ['.velaros', 'memory'] as const

/** 本模块只够着「当前活动根 / 当前站点」两个读数，不持有整个工作区服务。 */
type MemoryScopeRootSource = Pick<
  WorkspaceRootServiceApi,
  'getActiveRootPath' | 'getBrowserSiteContext'
>

/**
 * 宿主目录端口。
 *
 * 记忆包对 userData 与仓根零假设，路径全由宿主注入；这条规矩在宿主内部再走一级——本模块
 * 只做「作用域 → 根」的对应关系，不认识 Electron 的目录布局。于是这份对应关系可以被构造级
 * 探针整条验完（`check:kernel-assembly` ⑧ 组），而它正是最需要机械把守的一格：少一条根不会
 * 报错，只会让那个空间的记忆静默流进别的池子。
 */
interface MemoryFilesScopeDirectories {
  /** 全局（共享）面目录。 */
  global: () => string
  /** 站点面目录（每个 origin 一格）。 */
  site: (origin: string) => string
}

function safeOrigin(url: LooseOptional<string>): string {
  const raw = url?.trim()
  if (!raw) return ''
  try {
    return new URL(raw).origin
  } catch {
    // arch-guard:silent-catch-ok 站点 URL 解析不动 = 这一轮没有站点面根，与「不在浏览器空间」等价。
    return ''
  }
}

/**
 * `memory-files` 的作用域根解析（§九 9.5 作用域双轨的 Desktop 落点）。
 *
 * 返回的是**函数**而不是数组：项目根随会话切换、站点根随导航变化，后端每次读写都重新求值，
 * 宿主因此不必在用户换项目时重建后端（`MemoryFilesBackendOptions.roots` 就是为此收函数的）。
 *
 * 三条根与 `resolveDesktopMemoryScope` 产出的三种 scopeId 一一对应——**必须一一对应**：
 * 文件后端按 `scopeId` 找根，找不到就回落到第一个可写根。少给一条根不会报错，只会让那个
 * 空间的记忆**静默流进别的池子**，然后在它自己的空间里再也召回不到。
 *
 * - `system`（共享池）→ `<userData>/storage/memory`
 * - `project:<root>` → `<root>/.velaros/memory`（随仓库走）
 * - `site:<origin>` → `<userData>/storage/memory/sites/<origin>`
 *
 * 全局面刻意标 `scopeType: 'system'` 而不是 `'global'`：文件后端把 `global` 型根当作
 * **每次召回都并入**的池子，而树后端的共享池（`system`）只在 system 作用域可见。标 `global`
 * 会让「系统空间的记忆」突然在每个项目里冒出来——那不是本批要做的产品变更。
 */
export function createDesktopMemoryFilesScopeRoots(
  source: MemoryScopeRootSource,
  directories: MemoryFilesScopeDirectories
): () => readonly MemoryFilesScopeRoot[] {
  return () => {
    const roots: MemoryFilesScopeRoot[] = [
      {
        scopeType: 'system',
        scopeId: SYSTEM_MEMORY_SCOPE,
        directory: directories.global(),
      },
    ]

    // 无 sessionId = 读 AsyncLocalStorage 里的当前会话（run 内）；run 外返回 detached 空状态，
    // 于是只剩全局面根——这与「没有活动项目时记忆落共享池」是同一条规则。
    const projectRoot = source.getActiveRootPath()?.trim()
    if (projectRoot) {
      roots.push({
        scopeType: 'workspace',
        scopeId: buildProjectMemoryScope(projectRoot),
        directory: join(projectRoot, ...ProjectMemoryDirectorySegments),
      })
    }

    const origin = safeOrigin(source.getBrowserSiteContext()?.url)
    if (origin) {
      roots.push({
        scopeType: 'site',
        scopeId: buildSiteMemoryScope(origin),
        directory: directories.site(origin),
      })
    }

    return roots
  }
}
