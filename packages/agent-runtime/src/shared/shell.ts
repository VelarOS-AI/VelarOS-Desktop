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
      // Handle << (heredoc): push the '<<' token then skip body content
      if (char === '<' && nextChar === '<') {
        tokens.push('<<')
        index += 1
        // advance past whitespace to the marker
        index += 1
        while (index < command.length && command[index] === ' ') index += 1
        let marker = ''
        while (index < command.length && command[index] !== '\n' && !isWhitespace(command[index])) {
          marker += command[index]
          index += 1
        }
        // strip optional quoting from marker (<<'EOF' or <<"EOF")
        marker = marker.replace(/^['"]|['"]$/g, '')
        if (marker) {
          // skip lines until a line that is exactly the marker
          while (index < command.length) {
            while (index < command.length && command[index] !== '\n') index += 1
            if (index < command.length) index += 1
            let lineContent = ''
            while (index < command.length && command[index] !== '\n') {
              lineContent += command[index]
              index += 1
            }
            if (lineContent.trim() === marker) break
          }
        }
        continue
      }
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

function hasBackgroundOperator(tokens: string[]): boolean {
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
  hasBackgroundOperator,
  parsePortMappingToken,
  parsePortValue,
  tokenizeShellCommand,
}
export { hasBackgroundOperator as hasStandaloneBackgroundOperator }
