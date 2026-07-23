import { isArray, isEmpty, isObject, isPlainObject,isPresent, isString } from '@velaros/core'
interface ToolSchemaIssue {
  path: PropertyKey[]
  message: string
  expected?: unknown
  code?: unknown
}

type ToolSchemaResult<TInput> =
  | {
      success: true
      data: TInput
    }
  | {
      success: false
      error: {
        issues: ToolSchemaIssue[]
      }
    }

type ToolSchema<TInput> = {
  safeParse(input: unknown): ToolSchemaResult<TInput>
}

interface ToolSchemaIssueDetail {
  path: string
  message: string
}

type ToolArgsValidationResult<TInput> =
  | {
      success: true
      data: TInput
      args: Record<string, unknown>
      normalized: boolean
    }
  | {
      success: false
      error: { issues: ToolSchemaIssue[] }
      issues: ToolSchemaIssueDetail[]
    }

interface ToolArgsRecoveryContext {
  toolName: string
  issues: string
  pageId: string
  issueDetails: readonly ToolSchemaIssueDetail[]
}

interface ToolArgsRecoveryRule {
  hint?: (context: ToolArgsRecoveryContext) => string
  nextActions?: (context: ToolArgsRecoveryContext) => string[]
}

const DefaultToolArgsValidationHint =
  'If the argument JSON looks incomplete (cut off mid-field), the model stream may have been truncated and retrying may help; ' +
  'otherwise correct parameters to satisfy the schema. '

const ToolArgsRecoveryRules: Record<string, ToolArgsRecoveryRule> = {
  ws_list_files: {
    hint: () =>
      'ws_list_files requires an explicit result limit. Use maxDepth, not depth; query/glob/extensions filters must include maxDepth. ',
    nextActions: () => [
      'ws_list_files 的 limit 是必传返回上限，例如 limit:40。',
      'ws_list_files 的深度字段是 maxDepth，不是 depth；使用 query、glob 或 extensions 时必须同时传 maxDepth。',
    ],
  },
  ws_read: {
    hint: ({ issues }) => {
      const rangeHint = hasSchemaIssueText(issues, ['ranges', 'startline', 'endline'])
        ? 'Line windows use range:{startLine,endLine}; ranges and top-level startLine/endLine are not schema fields. '
        : ''
      const depthHint = hasSchemaIssueText(issues, ['maxdepth', 'depth'])
        ? 'ws_read reads file contents and does not accept directory traversal fields like maxDepth; use ws_list_files for directory discovery. '
        : ''

      return `Whole-file reads must be bounded: pass maxChars and/or maxBytes, or range:{startLine,endLine}. ${rangeHint}${depthHint}Rejections here are schema/policy, not transport truncation. If the argument object looks syntactically incomplete (cut mid-token), retry the tool call. `
    },
    nextActions: ({ issues }) => {
      const actions = [
        'ws_read 必须传 path，并用 range:{startLine,endLine}、maxChars、maxBytes 或 allowUnbounded:true 限界；单文件传字符串，多个文件传字符串数组。',
      ]

      if (hasSchemaIssueText(issues, ['ranges', 'startline', 'endline'])) {
        actions.unshift(
          'ws_read 的行窗口字段是 range:{startLine,endLine}；不支持 ranges 或顶层 startLine/endLine。多文件不同范围请分多次调用。'
        )
      }
      if (hasSchemaIssueText(issues, ['maxdepth', 'depth'])) {
        actions.unshift(
          'ws_read 不支持 maxDepth；要列目录或按深度发现路径，请改用 ws_list_files。'
        )
      }

      return actions
    },
  },
  browser_perform_target_action: {
    hint: () =>
      'Selector miss on browser_perform_target_action: re-query with browser_query_elements or browser_inspect_page before retrying the same target. Coordinate recovery may auto-run for click misses. ',
    nextActions: () => [
      '先用 browser_query_elements 或 browser_inspect_page 刷新 target（css/role/text/name）。',
      'click 未命中时系统可能已尝试 screenshot→browser_act action=click_coordinates；若仍失败，先 browser_capture_screenshot(annotateElements:true) 再坐标点击。',
      'fill 未命中时不要重复同 selector；改查 input name/placeholder 或换 target 线索。',
    ],
  },
  browser_act: {
    hint: ({ issues }) => {
      if (hasSchemaIssueText(issues, ['value'])) return 'browser_act action=target with targetAction=fill/select must include value. '
      if (hasSchemaIssueText(issues, ['url'])) return 'browser_act action=navigate with navigationAction=goto must include url. '
      if (hasSchemaIssueText(issues, ['zoomfactor'])) return 'browser_act action=set_page_zoom with zoomAction=set must include zoomFactor. '
      if (hasSchemaIssueText(issues, ['durationms'])) return 'browser_act action=wait must include durationMs or loadState. '

      return 'browser_act routes browser page actions by action; provide only the fields required by that action. '
    },
    nextActions: ({ issues }) => {
      const actions = [
        '按动作传参：target 传 targetAction/target；navigate 传 navigationAction 或 url；scroll 传 direction/amount 或 x/y。',
      ]

      if (hasSchemaIssueText(issues, ['selector'])) {
        actions.unshift('等待动态元素用 browser_act action=wait_for_selector，并传 selector。')
      }
      if (hasSchemaIssueText(issues, ['durationms'])) {
        actions.unshift('轻量等待用 browser_act action=wait，并传 durationMs 或 loadState。')
      }
      if (hasSchemaIssueText(issues, ['value'])) {
        actions.unshift('填写元素用 browser_act action=target targetAction=fill；选择原生 select 用 targetAction=select，并补充 value。')
      }
      if (hasSchemaIssueText(issues, ['url'])) {
        actions.unshift('跳转 URL 用 browser_act action=navigate navigationAction=goto，并补充 url。')
      }

      return actions
    },
  },
  browser_query_elements: {
    hint: () =>
      'browser_query_elements requires a valid CSS selector; count=0 means no match—do not reuse that selector for actions. ',
    nextActions: () => [
      'count=0 时改用 browser_inspect_page 获取可点击元素 target，或放宽 selector。',
      '需要等待动态元素时先 browser_act action=wait_for_selector，再 browser_query_elements。',
    ],
  },
  browser_wait_for_selector: {
    hint: () =>
      'browser_wait_for_selector timed out or selector never appeared—page may still be loading or selector is wrong. ',
    nextActions: () => [
      '先 browser_get_page_state / browser_get_page_diagnostics 确认加载与阻塞事件（dialog/download/permission）。',
      '阻塞事件 pending 时用 browser_list_pending_events + browser_handle_* 处理后再 wait。',
    ],
  },
}

/**
 * 工具参数 schema 校验与轻量归一化。
 *
 * 负责把模型侧可能以字符串形式传入的 JSON/数字/boolean 按 schema issue 提示做有限次修正，
 * 并在失败时生成面向模型的 hint 与 nextActions。
 */
class ToolArgsSchemaValidator {
  private readonly maxNormalizationPasses = 5

  public validateWithNormalization<TInput>(
    schema: ToolSchema<TInput>,
    args?: Record<string, unknown>
  ): ToolArgsValidationResult<TInput> {
    let current = args ?? {}
    let normalized = !isPresent(args)
    let lastResult = schema.safeParse(current)

    for (
      let pass = 0;
      pass < this.maxNormalizationPasses && !lastResult.success;
      pass += 1
    ) {
      const next = this.normalizeArgsFromSchemaIssues(current, lastResult.error.issues)
      if (!next.changed) {
        break
      }
      current = next.args
      normalized = true
      lastResult = schema.safeParse(current)
    }

    if (lastResult.success) return {
        success: true,
        data: lastResult.data,
        args: current,
        normalized,
      }

    return {
      success: false,
      error: lastResult.error,
      issues: this.formatIssues(lastResult.error.issues),
    }
  }

  public formatIssues(
    issues: Array<{ path: PropertyKey[]; message: string }>
  ): ToolSchemaIssueDetail[] {
    return issues.slice(0, 3).map((issue) => ({
      path: this.issuePathKey(issue.path),
      message: issue.message,
    }))
  }

  public describeValidationHint(toolName: string, issues: string): string {
    const pageId = `tool:${toolName}`
    return (
      ToolArgsRecoveryRules[toolName]?.hint?.({
        toolName,
        issues,
        pageId,
        issueDetails: [],
      }) ?? DefaultToolArgsValidationHint
    )
  }

  public buildValidationNextActions(
    toolName: string,
    issueDetails: readonly ToolSchemaIssueDetail[] = []
  ): string[] {
    const pageId = `tool:${toolName}`
    const issues = issueDetails.map((issue) => `${issue.path}: ${issue.message}`).join('; ')
    const recoveryContext: ToolArgsRecoveryContext = {
      toolName,
      issues,
      pageId,
      issueDetails,
    }
    const actions = [
      `不要根据工具名或相似工具猜字段；visible 工具按本轮真实 schema 重建 args。`,
      `删除当前 schema.properties 未声明的字段，再按 required/properties 重建 args。`,
      `如果目标工具未暴露真实 schema，先 tool_map(op:"find", query:"${toolName}") 确认状态，再 tool_replace(pageIn:["${pageId}"]) 换入，下一轮再调用。`,
    ]

    const ruleActions = ToolArgsRecoveryRules[toolName]?.nextActions?.(recoveryContext)
    if (ruleActions) actions.unshift(...ruleActions)

    return actions
  }

  public replaceRecordContents(
    target: Record<string, unknown>,
    source: Record<string, unknown>
  ): void {
    for (const key of Object.keys(target)) {
      delete target[key]
    }
    Object.assign(target, source)
  }

  private issuePathKey(path: readonly PropertyKey[]): string {
    return path.map(String).join('.')
  }

  private readIssueExpected(issue: {
    message: string
    expected?: unknown
    code?: unknown
  }): Nullable<string> {
    if (isString(issue.expected)) return issue.expected.toLowerCase()

    const message = issue.message.toLowerCase()
    if (message.includes('expected array')) return 'array'
    if (message.includes('expected object')) return 'object'
    if (message.includes('expected number')) return 'number'
    if (message.includes('expected boolean')) return 'boolean'
    return null
  }

  private readPathValue(root: unknown, path: readonly PropertyKey[]): unknown {
    let current = root
    for (const segment of path) {
      if (!isObject(current) && !isArray(current)) return undefined
      current = (current as Record<PropertyKey, unknown>)[segment]
    }
    return current
  }

  private writePathValue(root: unknown, path: readonly PropertyKey[], value: unknown): boolean {
    if (isEmpty(path)) return false

    let current = root
    for (const segment of path.slice(0, -1)) {
      if (!isObject(current) && !isArray(current)) return false
      current = (current as Record<PropertyKey, unknown>)[segment]
    }

    if (!isObject(current) && !isArray(current)) return false
    const lastSegment = path[path.length - 1]
    if (!isPresent(lastSegment)) return false
    ;(current as Record<PropertyKey, unknown>)[lastSegment] = value
    return true
  }

  private cloneJsonLikeValue(value: unknown): unknown {
    if (isArray(value)) return value.map((item) => this.cloneJsonLikeValue(item))
    if (isPlainObject(value)) return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, this.cloneJsonLikeValue(item)])
      )
    return value
  }

  private parseJsonString(value: string): { ok: true; value: unknown } | { ok: false } {
    try {
      return { ok: true, value: JSON.parse(value) }
    } catch {
      return { ok: false }
    }
  }

  private normalizeJsonEncodedStringForExpectedType(
    value: string,
    expected: Nullable<string>,
    depth = 0
  ): { changed: boolean; value: unknown } {
    if (depth >= 3) return { changed: false, value }

    const parsed = this.parseJsonString(value.trim())
    if (!parsed.ok || !isString(parsed.value)) return { changed: false, value }

    const nested = this.normalizeStringForExpectedType(parsed.value, expected, depth + 1)
    if (nested.changed) return nested

    return { changed: true, value: parsed.value }
  }

  private normalizeStringForExpectedType(
    value: string,
    expected: Nullable<string>,
    depth = 0
  ): { changed: boolean; value: unknown } {
    const trimmed = value.trim()
    if (isEmpty(trimmed)) return { changed: false, value }

    const jsonEncodedString = this.normalizeJsonEncodedStringForExpectedType(trimmed, expected, depth)
    if (jsonEncodedString.changed) return jsonEncodedString

    if (expected === 'array' || expected === 'object') {
      const parsed = this.parseJsonString(trimmed)
      if (!parsed.ok) return { changed: false, value }
      if (expected === 'array' && isArray(parsed.value)) return { changed: true, value: parsed.value }
      if (expected === 'object' && isPlainObject(parsed.value)) return { changed: true, value: parsed.value }
      return { changed: false, value }
    }

    if (expected === 'number' && /^-?(?:\d+|\d*\.\d+)$/.test(trimmed)) {
      const number = Number(trimmed)
      return Number.isFinite(number) ? { changed: true, value: number } : { changed: false, value }
    }

    if (expected === 'boolean') {
      switch (trimmed) {
        case 'true': {
          return { changed: true, value: true }
        }
        case 'false': {
          return { changed: true, value: false }
        }
        default: {
          return { changed: false, value }
        }
      }
    }

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const parsed = this.parseJsonString(trimmed)
      if (parsed.ok && (isPlainObject(parsed.value) || isArray(parsed.value))) return { changed: true, value: parsed.value }
    }

    // union 变体失败时 zod 只报 "Invalid input"、不带 expected 线索（真实事故：
    // browser_capture_screenshot 的 fullPage:"false" 连续硬拒）。该路径已确定解析失败，
    // 对无歧义字面量做保守转换再重试；若目标其实要字符串，重试仍会失败并回落原始报错。
    if (!expected) {
      if (trimmed === 'true') return { changed: true, value: true }
      if (trimmed === 'false') return { changed: true, value: false }
      if (/^-?(?:\d+|\d*\.\d+)$/.test(trimmed)) {
        const number = Number(trimmed)
        if (Number.isFinite(number)) return { changed: true, value: number }
      }
    }

    return { changed: false, value }
  }

  private normalizeArgsFromSchemaIssues(
    args: Record<string, unknown>,
    issues: ToolSchemaIssue[]
  ): { args: Record<string, unknown>; changed: boolean } {
    const next = this.cloneJsonLikeValue(args)
    if (!isPlainObject(next)) return { args, changed: false }

    let changed = false
    const seen = new Set<string>()
    for (const issue of issues) {
      const key = this.issuePathKey(issue.path)
      if (seen.has(key)) continue
      seen.add(key)

      const current = this.readPathValue(next, issue.path)
      if (!isString(current)) continue

      const normalized = this.normalizeStringForExpectedType(current, this.readIssueExpected(issue))
      if (!normalized.changed) continue

      changed = this.writePathValue(next, issue.path, normalized.value) || changed
    }

    return { args: next, changed }
  }

}

function hasSchemaIssueText(issues: string, patterns: string[]): boolean {
  const normalized = issues.toLowerCase()

  return patterns.some((pattern) => normalized.includes(pattern.toLowerCase()))
}

const toolArgsSchemaValidator = new ToolArgsSchemaValidator()

const validateToolArgsWithNormalization =
  toolArgsSchemaValidator.validateWithNormalization.bind(toolArgsSchemaValidator)
const formatToolSchemaIssues = toolArgsSchemaValidator.formatIssues.bind(toolArgsSchemaValidator)

export {
  formatToolSchemaIssues,
  ToolArgsSchemaValidator,
  toolArgsSchemaValidator,
  validateToolArgsWithNormalization,
}
export type { ToolArgsValidationResult, ToolSchema, ToolSchemaIssueDetail }
