"""
修复三个 bug：
  1. edit.ts — ReplaceTextOperation / InsertTextOperation / DeleteTextOperation 补 path 字段
  2. WorkspaceKernelTools.ts — prepareEdit 使用 runWithDirectory 包裹，让 cwd 真正切换内核根目录
  3. CommandParsingHelper.ts — tokenizeShellCommand 识别 << heredoc，截断后停止解析 body
     CommandExecutionPolicyHelper.ts — hasStandaloneBackgroundOperator 被替换为 hasStandaloneHeredocFreeBackgroundOperator
"""
import pathlib, re, sys

ROOT = pathlib.Path('/Users/mac/WebstormProjects/VelarOS-Desktop')

errors = []

# ============================================================
# Fix 1: packages/workspace/src/types/edit.ts
# ============================================================
p = ROOT / 'packages/workspace/src/types/edit.ts'
src = p.read_text()

OLD1 = 'export interface ReplaceTextOperation {\n  type: "replace_text";\n  oldText?: string;'
NEW1 = 'export interface ReplaceTextOperation {\n  type: "replace_text";\n  /** Target file path; required when no targetId is provided. */\n  path?: string;\n  oldText?: string;'

OLD2 = 'export interface InsertTextOperation {\n  type: "insert_text";\n  position: "before" | "after";'
NEW2 = 'export interface InsertTextOperation {\n  type: "insert_text";\n  /** Target file path; required when no targetId is provided. */\n  path?: string;\n  position: "before" | "after";'

OLD3 = 'export interface DeleteTextOperation {\n  type: "delete_text";\n  oldText?: string;'
NEW3 = 'export interface DeleteTextOperation {\n  type: "delete_text";\n  /** Target file path; required when no targetId is provided. */\n  path?: string;\n  oldText?: string;'

for old, new_ in [(OLD1, NEW1), (OLD2, NEW2), (OLD3, NEW3)]:
    if old not in src:
        errors.append(f'edit.ts: pattern not found: {old[:60]!r}')
    else:
        src = src.replace(old, new_, 1)

p.write_text(src)
print(f'edit.ts: {p.stat().st_size} chars written')

# ============================================================
# Fix 2: src/main/tools/collections/workspace/WorkspaceKernelTools.ts
# prepareEdit execute 中加入 runWithDirectory 包裹，让 cwd 真正切换内核根目录
# ============================================================
p2 = ROOT / 'src/main/tools/collections/workspace/WorkspaceKernelTools.ts'
src2 = p2.read_text()

# 现有实现：
OLD_EXECUTE = '''  execute: async ({ cwd, ...input }, ctx) => {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd,
      operation: 'prepare edit transaction',
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const kernel = await requireKernel(ctx)
    return kernel.prepareEdit(input as any)
  },'''

# 修复：通过 runWithDirectory 切换内核读取根
NEW_EXECUTE = '''  execute: async ({ cwd, ...input }, ctx) => {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd,
      operation: 'prepare edit transaction',
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    return runWithDirectory(ctx, cwd, async () => {
      const kernel = await requireKernel(ctx)
      return kernel.prepareEdit(input as any)
    })
  },'''

if OLD_EXECUTE not in src2:
    errors.append('WorkspaceKernelTools.ts: prepareEdit execute block not found')
else:
    src2 = src2.replace(OLD_EXECUTE, NEW_EXECUTE, 1)

# 确保 runWithDirectory 已被引入（原来只从 coding/CodingToolHelpers 导入了 buildWorkspaceMutationSkippedResult 和 prepareWorkspaceMutation）
OLD_IMPORT = "import { buildWorkspaceMutationSkippedResult, prepareWorkspaceMutation } from '../coding/CodingToolHelpers'"
NEW_IMPORT = "import { buildWorkspaceMutationSkippedResult, prepareWorkspaceMutation, runWithDirectory } from '../coding/CodingToolHelpers'"

if OLD_IMPORT not in src2:
    errors.append('WorkspaceKernelTools.ts: import line not found')
else:
    src2 = src2.replace(OLD_IMPORT, NEW_IMPORT, 1)

p2.write_text(src2)
print(f'WorkspaceKernelTools.ts: {p2.stat().st_size} chars written')

# ============================================================
# Fix 3a: src/shared/utils/CommandParsingHelper.ts
# tokenizeShellCommand 识别 << heredoc，截断后跳过 heredoc body
# ============================================================
p3 = ROOT / 'src/shared/utils/CommandParsingHelper.ts'
src3 = p3.read_text()

# 在 isOperatorStart 中 '<' 已经返回 true，所以 << 会被 tokenize 成两个 '<'。
# 我们在主循环 isOperatorStart 分支处理 << 后，立刻截断 token 流（不解析 heredoc body）。
OLD_HEREDOC_SECTION = '''      if ((char === '&' || char === '|' || char === '>') && nextChar === char) {
        tokens.push(`${char}${char}`)
        index += 1
        continue
      }'''

NEW_HEREDOC_SECTION = '''      if ((char === '&' || char === '|' || char === '>') && nextChar === char) {
        tokens.push(`${char}${char}`)
        index += 1
        continue
      }

      // Heredoc: << DELIMITER — skip everything after the first newline that
      // matches the delimiter so the body is never tokenised (and its content
      // cannot trigger false-positive background-operator detection).
      if (char === '<' && nextChar === '<') {
        tokens.push('<<')
        index += 1 // consume second '<'
        // skip whitespace after <<
        while (index + 1 < command.length && command[index + 1] === ' ') index += 1
        // collect the delimiter (stops at newline or end)
        let delimiter = ''
        let di = index + 1
        while (di < command.length && command[di] !== '\\n' && command[di] !== ';') {
          delimiter += command[di]
          di += 1
        }
        delimiter = delimiter.replace(/['"]/g, '').trim()
        tokens.push(delimiter)
        // skip past the matching closing delimiter line
        const bodyStart = command.indexOf('\\n', di)
        if (bodyStart !== -1 && delimiter) {
          const closingRe = new RegExp(`(?:^|\\n)${delimiter.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}(?:\\n|$)`)
          const closingMatch = closingRe.exec(command.slice(bodyStart + 1))
          if (closingMatch) {
            index = bodyStart + 1 + closingMatch.index + closingMatch[0].length - 1
          } else {
            index = command.length // no closing found, skip the rest
          }
        } else {
          index = command.length
        }
        return tokens // nothing meaningful after heredoc
      }'''

if OLD_HEREDOC_SECTION not in src3:
    errors.append('CommandParsingHelper.ts: heredoc insertion point not found')
else:
    src3 = src3.replace(OLD_HEREDOC_SECTION, NEW_HEREDOC_SECTION, 1)

p3.write_text(src3)
print(f'CommandParsingHelper.ts: {p3.stat().st_size} chars written')

# ============================================================
# Fix 3b: src/shared/utils/CommandParsingHelper.ts (already updated above)
# hasStandaloneBackgroundOperator — 同时排除紧跟 << 操作符前后的 &
# （TypeScript A & B 泛型交叉在 heredoc body 被截断后不再出现，此处额外加一道防线）
# ============================================================
OLD_STANDALONE = '''function hasStandaloneBackgroundOperator(tokens: string[]): boolean {
  return tokens.some((token, index) => {
    if (token !== '&') {
      return false
    }

    const previousToken = tokens[index - 1]
    const nextToken = tokens[index + 1]
    if (previousToken === '>' || previousToken === '<') {
      return false
    }
    if (nextToken === '>' || nextToken === '>>') {
      return false
    }

    return true
  })
}'''

NEW_STANDALONE = '''function hasStandaloneBackgroundOperator(tokens: string[]): boolean {
  // Stop scanning at the first heredoc operator — everything after << is body content
  // and must not be treated as shell operators.
  const heredocIndex = tokens.indexOf('<<')
  const effectiveTokens = heredocIndex >= 0 ? tokens.slice(0, heredocIndex) : tokens

  return effectiveTokens.some((token, index) => {
    if (token !== '&') {
      return false
    }

    const previousToken = effectiveTokens[index - 1]
    const nextToken = effectiveTokens[index + 1]
    // &> and >& are redirect operators, not background.
    if (previousToken === '>' || previousToken === '<') {
      return false
    }
    if (nextToken === '>' || nextToken === '>>') {
      return false
    }
    // && is a logical-AND operator, not background.
    if (previousToken === '&' || nextToken === '&') {
      return false
    }

    return true
  })
}'''

src3_updated = p3.read_text()
if OLD_STANDALONE not in src3_updated:
    errors.append('CommandParsingHelper.ts: hasStandaloneBackgroundOperator not found')
else:
    src3_updated = src3_updated.replace(OLD_STANDALONE, NEW_STANDALONE, 1)
    p3.write_text(src3_updated)
    print(f'CommandParsingHelper.ts (hasStandalone): {p3.stat().st_size} chars written')

if errors:
    print('ERRORS:')
    for e in errors:
        print(' -', e)
    sys.exit(1)
else:
    print('All fixes applied successfully.')
