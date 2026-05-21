import picomatch from "picomatch";

import { normalizeRel } from "./path.js";

/**
 * 复用编译过的 picomatch 匹配器；workspace 内对同一份 pattern 会被反复用在 include/exclude/deny 列表里。
 */
const matcherCache = new Map<string, (input: string) => boolean>();

function getMatcher(pattern: string): (input: string) => boolean {
  let matcher = matcherCache.get(pattern);
  if (!matcher) {
    matcher = picomatch(pattern, { dot: true, nocase: false });
    matcherCache.set(pattern, matcher);
  }
  return matcher;
}

function hasGlobMagic(pattern: string): boolean {
  return /[*?[\]{}!()]/.test(pattern);
}

function directoryGlobBase(pattern: string): string | null {
  if (!pattern.endsWith("/**")) return null;
  const base = pattern.slice(0, -3);
  return hasGlobMagic(base) ? null : base;
}

/**
 * 把 glob pattern 编译为正则，**仅**用于历史调用方需要直接拿 RegExp 的场景。
 *
 * 新代码请优先使用 `matchesAny`，它复用 picomatch 编译并保留目录前缀语义。
 */
export function globToRegExp(pattern: string): RegExp {
  const normalized = normalizeRel(pattern);
  if (!normalized) {
    return /^$/;
  }
  return picomatch.makeRe(normalized, { dot: true });
}

/**
 * 判断路径是否命中任一 pattern，保留 workspace 一贯的 "directory-prefix + equality + glob" 语义：
 *
 *  1. `pattern` 以 `/` 结尾 → 按目录前缀匹配（startsWith）；
 *  2. `pattern` 不含 glob 特殊字符 → 精确相等或被视为目录前缀（path === pattern || path.startsWith(pattern + '/')）；
 *  3. 其它（含 *、?、[ ]、{ }、! 等）→ 走 picomatch 全功能匹配。
 *
 * 升级到 picomatch 后，第 3 类 pattern 现在支持否定（`!pattern`）、字符类、`{a,b}` 分组、`extglob` 等更丰富语法。
 */
export function matchesAny(path: string, patterns: string[] = []): boolean {
  const target = normalizeRel(path);
  return patterns.some((pattern) => {
    const normalized = normalizeRel(pattern);
    if (normalized.endsWith("/")) {
      return target.startsWith(normalized);
    }
    const directoryBase = directoryGlobBase(normalized);
    if (directoryBase) {
      return target === directoryBase || target.startsWith(`${directoryBase}/`);
    }
    if (!hasGlobMagic(normalized)) {
      return target === normalized || target.startsWith(`${normalized}/`);
    }
    return getMatcher(normalized)(target);
  });
}
