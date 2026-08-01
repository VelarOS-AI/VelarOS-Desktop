import { realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { getRelativePathInsideWorkspaceRoot as getRelativePathInsideRoot } from '@velaros-ai/workspace'

/**
 * 工作区包含判定的**归一对称**层。
 *
 * ## 修的是什么
 * `@velaros-ai/workspace` 的 `getRelativePathInsideWorkspaceRoot` 是纯词法的（`path.relative`
 * 之后看有没有 `..`），刻意不碰文件系统。问题不在它，在**两侧归一方式不一致**：登记的执行根
 * 走 `path.resolve`（词法），而不少上游端口会先 `realpath` 再把绝对路径递回来
 * （`GameProjectStore` 就是这样——它必须 realpath 才能判工程清单有没有经过软链接逃逸）。
 * macOS 上 `/tmp -> private/tmp`，于是「已解链的路径」对上「没解链的根」，
 * 一条真真正正在根内的路径被判成区外：真机上 `game_run` 报
 * `路径超出工作区范围：/private/tmp/velar-verify-game`，而会话登记的根是 `/tmp/velar-verify-game`。
 * 影响面远不止 `/tmp`：iCloud/Dropbox 同步目录、`/Volumes` 下的外置卷、home 被软链接的用户同理。
 *
 * ## 判据：两套归一各算一遍，任一为内即为内
 * 「在不在工作区内」这个问题，对**同一个工作区的任何一种命名**都该给同一个答案。所以两侧
 * 一起走词法归一算一次、两侧一起走真实路径归一再算一次，任一命中即在内。对称性由此恢复，
 * 而且是纯**放宽**——今天允许的路径一条都不会变成拒绝。
 *
 * ## 为什么**不**改成「只认两侧 realpath」（否决记录，别改回去）
 * 那个形态顺带会堵上反向漏洞（工作区内一个指向外部的软链接，词法检查会放行），代价却是
 * 本仓自己的功能当场坏掉：`RuntimeWorkspaceStore.ensureDependencyLink` **故意**在 worktree 里
 * 建 `<worktree>/node_modules -> <源根>/node_modules`，目标就在根外；bun/pnpm workspace 的包链、
 * 用户把素材目录软链到外置卷同理。严判会把这些全部变成 PERMISSION。
 * 而反向漏洞本来也不是这道门在守：能跑 shell 的 agent 直接 `cat /etc/passwd` 即可，
 * 内部软链接的**内容安全**由各存储端口自己的 lstat 门负责（`GameProjectStore` 就逐段 lstat
 * 拒绝软链接段）。要收紧就该在那一层收紧，不该拿一道会误伤自家功能的粗门换。
 */
function getRelativePathInsideRootCanonically(
  rootPath: string,
  candidatePath: string
): Nullable<string> {
  const lexicalRelativePath = getRelativePathInsideRoot(rootPath, candidatePath)
  if (lexicalRelativePath) return lexicalRelativePath

  // 慢路径只在词法判定已经说「区外」时才走，正常调用一次 realpath 都不多做。
  return getRelativePathInsideRoot(toCanonicalPath(rootPath), toCanonicalPath(candidatePath))
}

/**
 * 解析到「最长的已存在祖先的真实路径 + 其余词法段」。
 *
 * 不能直接 `realpathSync`：包含判定同样服务于**尚未创建**的路径（写新文件、建目录），
 * 对缺席路径 realpath 会 ENOENT。逐级回退到能解析的那一层，剩下的段原样拼回去——
 * 缺席段没有软链接可解，拼接与解析等价。
 */
function toCanonicalPath(path: string): string {
  const resolvedPath = resolve(path)
  const pendingSegments: string[] = []
  let currentPath = resolvedPath

  for (;;) {
    const realPath = toRealPathOrNull(currentPath)
    if (realPath) return join(realPath, ...pendingSegments.reverse())

    const parentPath = dirname(currentPath)
    // 到达卷根仍解不出：整条路径都不存在，词法形态就是它唯一的形态。
    if (parentPath === currentPath) return resolvedPath

    pendingSegments.push(basename(currentPath))
    currentPath = parentPath
  }
}

function toRealPathOrNull(path: string): Nullable<string> {
  try {
    return realpathSync.native(path)
  } catch {
    // arch-guard:silent-catch-ok 缺席/无权限一律按「这一层解不出」处理，由调用方继续往上退。
    return null
  }
}

export { getRelativePathInsideRootCanonically }
