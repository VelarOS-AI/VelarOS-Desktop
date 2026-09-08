/** 只有明确的模式切换请求才触发确认；任务正文保持原始语义。 */
const GOAL_MODE_HINT_PATTERN =
  /^(?:请(?:你)?(?:帮我)?|帮我|现在)?\s*(?:开启|启用|进入|使用|打开).{0,4}目标模式|^(?:please\s+)?(?:enable|start|use|enter|turn on)\s+(?:the\s+)?goal mode\b/i
const GOAL_MODE_NEGATION_PATTERN =
  /(不要|别|无需|不需要|不用|别用|不要用|关闭).{0,12}(目标模式|一直运行|持续运行)|\b(no|without|dont|don't|do not|skip|avoid|disable)\b.{0,24}\bgoal mode\b/i

function detectGoalModePromptHint(input: string): boolean {
  const text = input.trim()
  return !!text && GOAL_MODE_HINT_PATTERN.test(text) && !GOAL_MODE_NEGATION_PATTERN.test(text)
}

export function shouldRequestGoalModePreflight({
  input,
  goalMode,
  enabled,
}: {
  input: string
  goalMode: boolean
  enabled: boolean
}): boolean {
  return enabled && !goalMode && detectGoalModePromptHint(input)
}
