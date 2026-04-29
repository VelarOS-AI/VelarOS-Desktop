function tokenizeShellCommand(command: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let escaping = false

  const pushCurrent = (): void => {
    if (!current) {
      return
    }

    tokens.push(current)
    current = ''
  }

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]

    if (escaping) {
      current += char
      escaping = false
      continue
    }

    if (quote) {
      if (char === quote) {
        quote = null
        continue
      }

      if (quote === '"' && char === '\\') {
        escaping = true
        continue
      }

      current += char
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      continue
    }

    if (char === '\\') {
      escaping = true
      continue
    }

    if (isWhitespace(char)) {
      pushCurrent()
      continue
    }

    if (isOperatorStart(char)) {
      pushCurrent()
      const nextChar = command[index + 1] ?? ''
      if ((char === '&' || char === '|' || char === '>') && nextChar === char) {
        tokens.push(`${char}${char}`)
        index += 1
        continue
      }

      tokens.push(char)
      continue
    }

    current += char
  }

  pushCurrent()
  return tokens
}

function containsTokenSequence(tokens: string[], sequence: string[]): boolean {
  if (!sequence.length || sequence.length > tokens.length) {
    return false
  }

  const normalizedTokens = tokens.map((token) => token.toLowerCase())
  const normalizedSequence = sequence.map((token) => token.toLowerCase())

  for (let index = 0; index <= normalizedTokens.length - normalizedSequence.length; index += 1) {
    let matched = true

    for (let offset = 0; offset < normalizedSequence.length; offset += 1) {
      if (normalizedTokens[index + offset] !== normalizedSequence[offset]) {
        matched = false
        break
      }
    }

    if (matched) {
      return true
    }
  }

  return false
}

function hasStandaloneBackgroundOperator(tokens: string[]): boolean {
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
}

function isDigits(value: string): boolean {
  if (!value) {
    return false
  }

  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 48 || code > 57) {
      return false
    }
  }

  return true
}

function parsePortValue(value: string): number | null {
  if (!isDigits(value)) {
    return null
  }

  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : null
}

function parsePortMappingToken(token: string): number[] {
  const separatorIndex = token.indexOf(':')
  if (separatorIndex <= 0 || separatorIndex >= token.length - 1) {
    return []
  }

  const left = parsePortValue(token.slice(0, separatorIndex))
  const right = parsePortValue(token.slice(separatorIndex + 1))
  return [left, right].filter((value): value is number => value !== null)
}

function isWhitespace(char: string): boolean {
  return char === ' ' || char === '\n' || char === '\r' || char === '\t'
}

function isOperatorStart(char: string): boolean {
  return char === '&'
    || char === '|'
    || char === ';'
    || char === '('
    || char === ')'
    || char === '>'
    || char === '<'
}

export {
  containsTokenSequence,
  hasStandaloneBackgroundOperator,
  parsePortMappingToken,
  parsePortValue,
  tokenizeShellCommand,
}
