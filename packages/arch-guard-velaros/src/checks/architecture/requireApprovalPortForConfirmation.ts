/**
 * 用途：审批端口教义机械门（宪章 §4「ApprovalPort 默认 deny」）。
 *
 * 审批动词 `awaitConfirmation` / `awaitConfirmationDecision` 是审批通道 ApprovalPort 的接缝，工具侧一律
 * 走 `ctx.approval.*`——该通道类型上永远存在（Desktop 复用 execution 确认机制；无确认通道的宿主 web 桥/
 * 无人值守得到设计式 deny 端口 defaultDenyApprovalPort，按「无审批通道即拒绝」处理）。
 *
 * 反面形态 `ctx.execution!.awaitConfirmation(...)` / `ctx.execution.awaitConfirmationDecision(...)` 是旁路：
 *   - `ctx.execution!` 在 execution 为 null 的宿主上 TypeError 崩溃（事故式拒绝，非设计式）；
 *   - `if (!ctx.execution) return` 之后再调用 = 敏感操作 fail-open 直接放行（与宪章 §4 正面冲突）。
 *
 * 本检查是 `prefer-tool-context-non-null-assertion` 的反向豁免：那条规则鼓励「内部不变量用 `ctx.execution!`」，
 * 但审批动词是唯一例外——审批必须经 `ctx.approval`，写在 `ctx.execution`（含 `!` / `?.`）上即报。
 * 受宪章 §4 约束，默认 error（不随 code-style 降级为 warning）。
 */
import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { collectFiles, normalizePathSeparators, stripCodeComments } from '@velaros-ai/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx'])

// 扫描根（对齐 arch-guard.config 的 roots）。逐 package 的 src 扫，避开 dist/out/node_modules 与
// arch-guard 自身（本文件的正则字面量不是产品调用）。
const ScanRoots = ['apps/desktop/src', 'packages'] as const

const SkipPathFragments = ['/node_modules/', '/dist/', '/out/', '/build/', '/arch-guard']

/**
 * 审批动词写在 `ctx.execution` 接收面上的旁路形态。
 *
 * 匹配 `ctx.execution` / `this.ctx.execution`（可带 `!` 非空断言或 `?.` 可选链）后跟
 * `.awaitConfirmation` / `.awaitConfirmationDecision`。前置 lookbehind 排除 `.` 与标识符字符，
 * 保证 `foo.ctx.execution` / `subctx.execution` 等异构接收面不误命中；策略层用局部 `execution`
 * 变量（`const execution = ctx.execution; await execution.awaitConfirmation()`）的合法读取面不匹配。
 */
const ApprovalVerbOnExecutionPattern =
  /(?<![A-Za-z0-9_$.])(?:this\.)?ctx\.execution(?![A-Za-z0-9_$])\s*[!?]?\s*\.\s*(awaitConfirmation(?:Decision)?)\b/

const requireApprovalPortForConfirmation = defineCheck({
  id: 'velaros/require-approval-port-for-confirmation',
  title: 'Require ApprovalPort for confirmation verbs',
  description:
    '审批动词 awaitConfirmation / awaitConfirmationDecision 必须经 ctx.approval（宪章 §4 ApprovalPort 默认 deny）；写在 ctx.execution（含 `!` / `?.`）上即报——旁路会在 execution 为空的宿主上崩溃或 fail-open 放行敏感操作。',
  verifies: [
    '是否有工具在 `ctx.execution!` / `ctx.execution` / `ctx.execution?.` 上调用 awaitConfirmation。',
    '是否有工具在同一接收面上调用 awaitConfirmationDecision。',
    '审批读取面是否统一收敛到 `ctx.approval.*`。',
  ],
  tags: ['velaros', 'approval', 'security'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('ApprovalPort confirmation discipline')
    const seenFiles = new Set<string>()

    for (const scanRoot of ScanRoots) {
      const rootDir = resolve(context.rootDir, scanRoot)
      if (!existsSync(rootDir)) continue

      for (const file of collectFiles(rootDir, SourceExtensions)) {
        const relativeFile = normalizePathSeparators(relative(context.rootDir, file))
        if (SkipPathFragments.some((fragment) => `/${relativeFile}`.includes(fragment))) continue
        if (relativeFile.endsWith('.d.ts')) continue
        // ScanRoots 不重叠，仍防御重复登记。
        if (seenFiles.has(relativeFile)) continue
        seenFiles.add(relativeFile)

        // 先剥注释：文档/示例里的反面形态不算调用。
        const lines = stripCodeComments(context.cache.readSource(file)).split('\n')
        lines.forEach((line, index) => {
          const match = ApprovalVerbOnExecutionPattern.exec(line)
          if (!match) return
          const verb = match[1]
          const lineNumber = index + 1
          section.add({
            ruleId: 'approval-verb-on-execution',
            file: relativeFile,
            line: lineNumber,
            message: `${relativeFile}:${lineNumber}: 审批动词 \`${verb}\` 写在 \`ctx.execution\` 接收面上。审批必须经 \`ctx.approval.${verb}(...)\`（宪章 §4 ApprovalPort 默认 deny）——\`ctx.execution!\` 会在无确认通道的宿主上崩溃，\`if (!ctx.execution) return\` 后再调用会 fail-open 放行敏感操作。`,
            fingerprintInput: `require-approval-port::${relativeFile}::${lineNumber}::${verb}`,
          })
        })
      }
    }
  },
})

export { requireApprovalPortForConfirmation }
