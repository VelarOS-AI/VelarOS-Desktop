/**
 * 用途：空间枚举硬分派棘轮（宪章 §2「空间可组装是核心验收」+ §14 防踩踏机械门之二）。
 *
 * 核心法条要求「新增空间 = 一份 descriptor + 既有能力组装，零分派点代码改动」。通往该终局的路是把
 * 现有 `WorkspaceSpaceKind` 硬分派点逐批改成查空间 descriptor（阶段②的 190 分派点迁移）。本检查为
 * 阶段①立基线:把当前每个仍含枚举硬分派的文件记一条稳定 fingerprint（按文件名，不含行号）违规,存量
 * 进 .arch-guard/baseline.json 逐条豁免;**新增分派文件即红,文件改查表后 baseline 条目自然 stale**。
 * 基线只减不增 = 分派点趋零、空间可组装的机械保证。
 *
 * 「硬分派」= 在枚举值上分支/建表的三种形态（区别于类型注解 / import / 作为值传参 / 查表调用）：
 *   ① `case WorkspaceSpaceKind.X`         —— switch 分派
 *   ② `… === / !== WorkspaceSpaceKind.X`  —— 相等比较分派（两侧皆算）
 *   ③ `[WorkspaceSpaceKind.X]:`           —— 枚举键字面量表
 * 查表路径（`getSpaceDescriptor(WorkspaceSpaceKind.X)`、`return WorkspaceSpaceKind.X`、
 * `id: WorkspaceSpaceKind.X`、`Record<WorkspaceSpaceKind, …>` 类型）**不计**——那正是迁移终点形态。
 * 仿 workbenchProductBoundary / kernelClusterBoundary 模板。
 */
import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import {
  collectFiles,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros-ai/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx'])

// 扫描根（对齐 arch-guard.config 的 roots）。逐 package 的 src 扫，避开 dist/out/node_modules 与
// arch-guard 自身（检查代码里的正则字面量不是产品分派）。
const ScanRoots = ['src', 'packages'] as const

const SkipPathFragments = ['/node_modules/', '/dist/', '/out/', '/build/', '/arch-guard']

// 枚举硬分派的三种形态。均以 `WorkspaceSpaceKind.<Member>` 锚定，只匹配分支/建表位置。
const EnumDispatchPatterns: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'switch-case', pattern: /\bcase\s+WorkspaceSpaceKind\.\w+/ },
  {
    label: 'equality',
    pattern: /(?:WorkspaceSpaceKind\.\w+\s*[=!]==|[=!]==\s*WorkspaceSpaceKind\.\w+)/,
  },
  { label: 'enum-keyed-literal', pattern: /\[\s*WorkspaceSpaceKind\.\w+\s*\]\s*:/ },
]

interface EnumDispatchTally {
  labels: Set<string>
  occurrences: number
}

function tallyEnumDispatch(source: string): EnumDispatchTally | null {
  const labels = new Set<string>()
  let occurrences = 0
  for (const line of source.split('\n')) {
    for (const { label, pattern } of EnumDispatchPatterns) {
      if (pattern.test(line)) {
        labels.add(label)
        occurrences += 1
      }
    }
  }
  if (occurrences === 0) return null
  return { labels, occurrences }
}

const noEnumDispatchRegression = defineCheck({
  id: 'velaros/no-enum-dispatch-regression',
  title: 'No Enum Dispatch Regression',
  description:
    '空间可组装棘轮：WorkspaceSpaceKind 硬分派（switch-case / 相等比较 / 枚举键字面量表）文件基线只减不增；新增分派文件即红，改查空间 descriptor 后 baseline 条目自然 stale。',
  verifies: [
    '是否有文件新增 WorkspaceSpaceKind switch-case / === 比较 / 枚举键字面量表硬分派。',
    '既有分派文件是否改为查 SpaceRegistry / getSpaceDescriptor 后从基线退出。',
  ],
  tags: ['velaros', 'spaces', 'ratchet'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('No enum dispatch regression')
    const seenFiles = new Set<string>()

    for (const scanRoot of ScanRoots) {
      const rootDir = resolve(context.rootDir, scanRoot)
      if (!existsSync(rootDir)) continue

      for (const file of collectFiles(rootDir, SourceExtensions)) {
        const relativeFile = normalizePathSeparators(relative(context.rootDir, file))
        if (SkipPathFragments.some((fragment) => `/${relativeFile}`.includes(fragment))) continue
        if (relativeFile.endsWith('.d.ts')) continue
        // ScanRoots 可能重叠（apps 与 packages 不重叠，但防御重复登记）。
        if (seenFiles.has(relativeFile)) continue
        seenFiles.add(relativeFile)

        const source = stripCodeComments(context.cache.readSource(file))
        const tally = tallyEnumDispatch(source)
        if (!tally) continue

        section.add({
          ruleId: 'workspace-space-enum-dispatch',
          file: relativeFile,
          fingerprintInput: `no-enum-dispatch-regression::${relativeFile}`,
          message: `${relativeFile}: 含 WorkspaceSpaceKind 硬分派（${[...tally.labels].join(
            ' / '
          )}，共 ${tally.occurrences} 处）；空间可组装要求改查 SpaceRegistry/getSpaceDescriptor（阶段②迁移）。棘轮基线只减不增，新增分派文件即红。`,
        })
      }
    }
  },
})

export { noEnumDispatchRegression }
