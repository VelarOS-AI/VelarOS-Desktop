import { defineCheck } from '@velaros-ai/arch-guard/plugin'

import { scanLines } from './_lineScanner'

/**
 * 通用规则：业务源码禁止直接调用 `console.*`。
 *
 * options:
 *   - `allowedFiles`: 例外文件相对路径列表（如 logger 实现文件）。
 *   - `replacement`: 写到 suggestion 中的替代写法描述，例如 `"使用全局 Log.tag(...) "`。
 *   - `include` / `exclude` / `roots` / `extensions`: 标准扫描过滤。
 *
 * 检测 `console.log`/`console.error`/`console.warn`/`console.info`/`console.debug`/`console.trace`。
 */
const forbidConsole = defineCheck({
  id: 'code-style/forbid-console',
  title: 'Forbid console.*',
  description: '业务源码禁止直接调用 console，强制走统一日志通道。',
  verifies: [
    '扫描所有受覆盖文件中是否存在 console.log / error / warn / info / debug / trace 调用。',
    'allowedFiles 中列出的相对路径例外。',
  ],
  tags: ['code-style'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const allowedFiles = new Set(
      (context.options.allowedFiles as readonly string[] | undefined) ?? []
    )
    const replacement =
      typeof context.options.replacement === 'string'
        ? (context.options.replacement)
        : 'Use a project logger instead.'
    const section = report.section('Direct console usage')

    for (const item of scanLines(context, {
      include: context.options.include as readonly string[] | undefined,
      exclude: context.options.exclude as readonly string[] | undefined,
      roots: context.options.roots as readonly string[] | undefined,
      extensions: context.options.extensions as readonly string[] | undefined,
    })) {
      if (allowedFiles.has(item.relativeFile)) continue
      if (!/\bconsole\s*\.\s*(log|error|warn|info|debug|trace)\b/.test(item.text)) continue
      section.add({
        ruleId: 'console-call',
        message: `${item.relativeFile}:${item.line}: direct console.* call. ${replacement}`,
        file: item.relativeFile,
        line: item.line,
        suggestion: replacement,
        fingerprintInput: `${item.relativeFile}::${item.line}::console`,
      })
    }
  },
})

export { forbidConsole }
