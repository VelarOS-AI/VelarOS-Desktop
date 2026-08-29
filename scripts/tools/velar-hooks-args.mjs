// 用途：解析 Velar Hooks CLI 的参数，并让布尔开关与其后的正文保持明确边界。

const HookBooleanFlagNames = new Set([
  'auto-approve',
  'disabled',
  'full',
  'goal-mode',
  'input',
  'keep',
  'next',
  'no-goal-mode',
  'no-input',
  'no-next',
  'no-onboarding',
  'no-pure-chat',
  'no-repeat',
  'onboarding',
  'pure-chat',
  'repeat',
])

function parseInlineFlag(item) {
  const equalsIndex = item.indexOf('=')
  if (equalsIndex < 0) return null

  return {
    key: item.slice(2, equalsIndex),
    value: item.slice(equalsIndex + 1),
  }
}

function parseHookFlags(args) {
  const flags = {}
  const rest = []
  let positionalOnly = false

  for (let index = 0; index < args.length; index += 1) {
    const item = args[index]
    if (positionalOnly || !item.startsWith('--')) {
      rest.push(item)
      continue
    }
    if (item === '--') {
      positionalOnly = true
      continue
    }

    const inline = parseInlineFlag(item)
    if (inline) {
      flags[inline.key] = inline.value
      continue
    }

    const key = item.slice(2)
    const next = args[index + 1]
    if (HookBooleanFlagNames.has(key)) {
      if (next === 'true' || next === 'false') {
        flags[key] = next
        index += 1
      } else {
        flags[key] = true
      }
      continue
    }

    if (!next || next.startsWith('--')) {
      flags[key] = true
      continue
    }
    flags[key] = next
    index += 1
  }

  return { flags, rest }
}

function validateHookChoiceFlag(flags, name, allowedValues) {
  const rawValue = flags[name]
  if (typeof rawValue !== 'string' || !rawValue.trim()) return undefined

  const value = rawValue.trim()
  if (allowedValues.includes(value)) return value

  throw new Error(`--${name} must be one of: ${allowedValues.join(', ')}. Received: ${value}`)
}

export { HookBooleanFlagNames, parseHookFlags, validateHookChoiceFlag }
