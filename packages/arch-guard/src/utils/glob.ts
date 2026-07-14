/**
 * Glob 匹配。
 *
 * 历史实现是一个手写的极简 glob 编译器，只覆盖 `**` / `*` / `?` / `{}` / `[]` 子集，
 * 与 `packages/workspace/src/utils/glob.ts` 形成两套语义不一致的本地实现。
 *
 * 本版本通过 `picomatch`（peerDependency，由宿主项目提供）统一两套语义：
 *  - 默认开启 `dot: true`，与历史调用方期望（命中 `.cursor/` / `.velar/` 等隐藏目录）一致；
 *  - 保留模块级缓存，避免同一 pattern 在大规模扫描里重复编译；
 *  - 仍以 `compileGlob` / `matchesGlob` / `matchesAnyGlob` 的旧签名导出，所有 check 调用零改动。
 *
 * arch-guard 之前以"零依赖"自定位拒绝引入 picomatch；本次按项目决议把它降级为 peerDependency：
 * 即包不强行打包 picomatch，但运行时要求宿主提供同一版本，从而既消除双维护负担又不绑定上游版本。
 */

import picomatch from 'picomatch'

const compiledCache = new Map<string, RegExp>()
const matcherCache = new Map<string, (input: string) => boolean>()

function compileGlob(pattern: string): RegExp {
  const cached = compiledCache.get(pattern)
  if (cached) return cached

  // picomatch.makeRe 返回标准 RegExp；空 pattern 显式回退为永不命中，
  // 与历史行为（空 pattern 编译出 `/^$/` 这种几乎不可能匹配的正则）保持一致。
  if (!pattern) {
    const empty = /^$/
    compiledCache.set(pattern, empty)
    return empty
  }

  const regex = picomatch.makeRe(pattern, { dot: true })
  compiledCache.set(pattern, regex)
  return regex
}

function getMatcher(pattern: string): (input: string) => boolean {
  let matcher = matcherCache.get(pattern)
  if (!matcher) {
    matcher = picomatch(pattern, { dot: true })
    matcherCache.set(pattern, matcher)
  }
  return matcher
}

/** 判定相对路径是否匹配某个 glob 模式。 */
function matchesGlob(relativePath: string, pattern: string): boolean {
  if (!pattern) return false
  return getMatcher(pattern)(relativePath)
}

/** 是否匹配 patterns 中至少一个。 */
function matchesAnyGlob(relativePath: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => matchesGlob(relativePath, pattern))
}

export { compileGlob, matchesAnyGlob, matchesGlob }
