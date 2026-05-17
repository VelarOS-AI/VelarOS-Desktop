import { defineCheck } from '../../core/defineCheck'

import { scanLines } from './_lineScanner'

const RawTimerCallPattern =
  /\b(?:setTimeout|setInterval|clearTimeout|clearInterval|requestAnimationFrame|cancelAnimationFrame)\s*\(/

/**
 * 通用规则：业务源码禁止直接调用原生 timer API。
 *
 * options:
 *   - `allowedFiles`: 例外文件（如 TimerManager 自身实现）。
 *   - `replacement`: suggestion 文案，比如 "use TimerManager.scheduleTimeout"。
 *   - `include` / `exclude` / `roots` / `extensions`: 标准扫描过滤。
 */
const forbidRawTimers = defineCheck({
  id: 'code-style/forbid-raw-timers',
  title: 'Forbid raw timer APIs',
  description: '业务源码禁止直接调用 setTimeout/setInterval/RAF 等原生 timer，统一通过 TimerManager。',
  verifies: [
    '扫描受覆盖文件中是否存在 setTimeout/setInterval/clearTimeout/clearInterval/requestAnimationFrame/cancelAnimationFrame 调用。',
    'allowedFiles 中的相对路径例外。',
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
        : 'Use the project-wide TimerManager instead.'
    const section = report.section('Direct timer API usage')

    for (const item of scanLines(context, {
      include: context.options.include as readonly string[] | undefined,
      exclude: context.options.exclude as readonly string[] | undefined,
      roots: context.options.roots as readonly string[] | undefined,
      extensions: context.options.extensions as readonly string[] | undefined,
    })) {
      if (allowedFiles.has(item.relativeFile)) continue
      if (!RawTimerCallPattern.test(item.text)) continue
      section.add({
        ruleId: 'raw-timer',
        message: `${item.relativeFile}:${item.line}: raw timer call. ${replacement}`,
        file: item.relativeFile,
        line: item.line,
        suggestion: replacement,
        fingerprintInput: `${item.relativeFile}::${item.line}::raw-timer`,
      })
    }
  },
})

export { forbidRawTimers }
