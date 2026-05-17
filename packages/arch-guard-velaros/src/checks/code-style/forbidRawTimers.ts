import { defineCheck } from '@velaros/arch-guard'
import ts from 'typescript'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'

const TimerNames = new Set([
  'cancelAnimationFrame',
  'clearInterval',
  'clearTimeout',
  'requestAnimationFrame',
  'setInterval',
  'setTimeout',
])
const GlobalOwners = new Set(['globalThis', 'self', 'window'])
const TimerManagerImpl = 'packages/core/src/utils/TimerManager.ts'

/**
 * 运行时代码不得直接调用原生 setTimeout/setInterval/requestAnimationFrame 等；
 * 必须通过 TimerManager / useTimerManager 注册和释放，避免组件卸载后内存泄漏和回调失序。
 *
 * 识别 `setTimeout(...)`、`window.setTimeout(...)`、`globalThis.setInterval(...)` 等形式；
 * 不会误伤 `myObj.setTimeout`（非全局 owner）。
 */
const forbidRawTimers = defineCheck({
  id: 'velaros/code-style/forbid-raw-timers',
  title: 'Forbid raw timer APIs',
  description: '运行时禁止直调 setTimeout/clearTimeout/setInterval/requestAnimationFrame 等原生计时 API。',
  verifies: [
    '识别裸调 setTimeout(...) 或 window.setTimeout(...) 等并报告。',
    'TimerManager 实现自身（packages/core/src/utils/TimerManager.ts）豁免。',
  ],
  tags: ['code-style', 'runtime-safety'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Direct timer usage')
    for (const info of collectCodeStyleFiles(context)) {
      if (info.relativePath === TimerManagerImpl) continue
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        if (!ts.isCallExpression(node)) return
        const timerName = readTimerCallName(sourceFile, node.expression)
        if (!timerName) return
        const line = lineOf(sourceFile, node)
        section.add({
          ruleId: 'raw-timer-call',
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" calls native ${timerName}. Use TimerManager / useTimerManager so timers are tracked and released.`,
          fingerprintInput: `${info.relativePath}::${line}::${timerName}`,
          suggestion: 'Replace with the project TimerManager (main/renderer) or useTimerManager hook (React).',
        })
      })
    }
  },
})

function readTimerCallName(sourceFile: ts.SourceFile, expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) {
    return TimerNames.has(expression.text) ? expression.text : undefined
  }
  if (!ts.isPropertyAccessExpression(expression)) return undefined
  if (!TimerNames.has(expression.name.text)) return undefined
  const ownerText = expression.expression.getText(sourceFile)
  return GlobalOwners.has(ownerText) ? expression.name.text : undefined
}

export { forbidRawTimers }
