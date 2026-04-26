import {
  containsTokenSequence,
  hasStandaloneBackgroundOperator,
  parsePortMappingToken,
  parsePortValue,
  tokenizeShellCommand,
} from '../../../shared/utils/CommandParsingHelper'

interface CommandExecutionPlan {
  shouldRequestConfirmation: boolean
  shouldStartInBackground: boolean
  reason: string | null
  isDangerous: boolean
  dangerousReason: string | null
  ports: number[]
}

function extractPorts(command: string): number[] {
  const tokens = tokenizeShellCommand(command)
  const ports = new Set<number>()

  tokens.forEach((token, index) => {
    const normalized = token.toLowerCase()

    if (normalized === '--port' || normalized === '-p') {
      const nextToken = tokens[index + 1]
      if (!nextToken) {
        return
      }

      const singlePort = parsePortValue(nextToken)
      if (singlePort !== null) {
        ports.add(singlePort)
        return
      }

      parsePortMappingToken(nextToken).forEach((value) => ports.add(value))
      return
    }

    if (normalized.startsWith('--port=')) {
      const parsed = parsePortValue(token.slice('--port='.length))
      if (parsed !== null) {
        ports.add(parsed)
      }
      return
    }

    parsePortMappingToken(token).forEach((value) => ports.add(value))

    if (normalized === 'http.server') {
      const nextToken = tokens[index + 1]
      const parsed = nextToken ? parsePortValue(nextToken) : null
      if (parsed !== null) {
        ports.add(parsed)
      }
      return
    }

    if (normalized === 'port-forward') {
      for (let cursor = index + 1; cursor < tokens.length; cursor += 1) {
        const candidate = tokens[cursor]
        const singlePort = parsePortValue(candidate)
        if (singlePort !== null) {
          ports.add(singlePort)
          break
        }

        const mappedPorts = parsePortMappingToken(candidate)
        if (mappedPorts.length) {
          mappedPorts.forEach((value) => ports.add(value))
          break
        }
      }
    }
  })

  return [...ports].sort((left, right) => left - right)
}

function resolveLongRunningReason(command: string): string | null {
  const tokens = tokenizeShellCommand(command)
  const normalizedTokens = tokens.map((token) => token.toLowerCase())
  if (!normalizedTokens.length) {
    return null
  }

  const firstToken = normalizedTokens[0]

  if (
    firstToken === 'npm'
    || firstToken === 'pnpm'
    || firstToken === 'yarn'
    || firstToken === 'bun'
  ) {
    const scriptIndex = normalizedTokens[1] === 'run' ? 2 : 1
    const scriptName = normalizedTokens[scriptIndex]
    if (
      scriptName === 'dev'
      || scriptName === 'start'
      || scriptName === 'serve'
      || scriptName === 'preview'
    ) {
      return '命令看起来会启动开发服务器或预览服务。'
    }
  }

  if (
    normalizedTokens.includes('vite')
    || normalizedTokens.includes('webpack-dev-server')
    || containsTokenSequence(normalizedTokens, ['next', 'dev'])
    || containsTokenSequence(normalizedTokens, ['astro', 'dev'])
    || containsTokenSequence(normalizedTokens, ['nuxt', 'dev'])
  ) {
    return '命令看起来会启动前端开发服务。'
  }

  if (
    normalizedTokens.includes('uvicorn')
    || normalizedTokens.includes('gunicorn')
    || containsTokenSequence(normalizedTokens, ['python', '-m', 'http.server'])
    || containsTokenSequence(normalizedTokens, ['python3', '-m', 'http.server'])
    || containsTokenSequence(normalizedTokens, ['flask', 'run'])
    || containsTokenSequence(normalizedTokens, ['django-admin', 'runserver'])
  ) {
    return '命令看起来会启动 Python 服务。'
  }

  if (
    containsTokenSequence(normalizedTokens, ['docker', 'compose', 'up'])
    || containsTokenSequence(normalizedTokens, ['docker-compose', 'up'])
    || containsTokenSequence(normalizedTokens, ['kubectl', 'port-forward'])
    || containsExactSequence(tokens, ['ssh', '-L'])
  ) {
    return '命令看起来会建立长期端口映射或容器服务。'
  }

  if (
    containsTokenSequence(normalizedTokens, ['tail', '-f'])
    || normalizedTokens.includes('watch')
    || normalizedTokens.includes('nodemon')
    || normalizedTokens.includes('ts-node-dev')
    || normalizedTokens.includes('--watch')
  ) {
    return '命令看起来会持续监听文件或保持常驻。'
  }

  if (firstToken === 'nohup' || firstToken === 'setsid') {
    return '命令显式请求以后台或脱离终端方式运行。'
  }

  if (hasStandaloneBackgroundOperator(tokens)) {
    return '命令显式包含后台执行操作符。'
  }

  return null
}

function resolveDangerousReason(command: string): string | null {
  const normalizedTokens = tokenizeShellCommand(command).map((token) => token.toLowerCase())
  if (!normalizedTokens.length) {
    return null
  }

  if (normalizedTokens.includes('sudo')) {
    return '命令包含 sudo，可能触发提权或修改系统级资源。'
  }

  if (
    normalizedTokens.includes('shutdown')
    || normalizedTokens.includes('reboot')
    || normalizedTokens.includes('halt')
    || normalizedTokens.includes('poweroff')
  ) {
    return '命令可能会关闭、重启或中断当前系统环境。'
  }

  if (normalizedTokens.includes('mkfs')) {
    return '命令可能会格式化磁盘或破坏现有文件系统。'
  }

  if (
    normalizedTokens.includes('rm')
    && normalizedTokens.some((token) => token === '-rf' || token === '-fr')
    && normalizedTokens.includes('/')
  ) {
    return '命令包含高风险的递归删除模式。'
  }

  if (
    normalizedTokens[0] === 'dd'
    && normalizedTokens.some((token) => token.startsWith('if='))
  ) {
    return '命令看起来会执行底层磁盘或块设备复制。'
  }

  if (containsTokenSequence(normalizedTokens, ['diskutil', 'erase'])) {
    return '命令看起来会抹除磁盘或卷。'
  }

  if (
    normalizedTokens[0] === 'diskutil'
    && (normalizedTokens[1]?.startsWith('erase') ?? false)
  ) {
    return '命令看起来会抹除磁盘或卷。'
  }

  return null
}

function containsExactSequence(tokens: string[], sequence: string[]): boolean {
  if (!sequence.length || sequence.length > tokens.length) {
    return false
  }

  for (let index = 0; index <= tokens.length - sequence.length; index += 1) {
    let matched = true

    for (let offset = 0; offset < sequence.length; offset += 1) {
      if (tokens[index + offset] !== sequence[offset]) {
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

function analyzeCommandExecution(command: string): CommandExecutionPlan {
  const trimmed = command.trim()
  if (!trimmed) {
    return {
      shouldRequestConfirmation: false,
      shouldStartInBackground: false,
      reason: null,
      isDangerous: false,
      dangerousReason: null,
      ports: [],
    }
  }

  const reason = resolveLongRunningReason(trimmed)
  const dangerousReason = resolveDangerousReason(trimmed)
  if (!reason) {
    return {
      shouldRequestConfirmation: !!dangerousReason,
      shouldStartInBackground: false,
      reason: null,
      isDangerous: !!dangerousReason,
      dangerousReason,
      ports: extractPorts(trimmed),
    }
  }

  return {
    shouldRequestConfirmation: true,
    shouldStartInBackground: true,
    reason,
    isDangerous: !!dangerousReason,
    dangerousReason,
    ports: extractPorts(trimmed),
  }
}

function buildBackgroundCommandConfirmationMessage(
  command: string,
  plan: CommandExecutionPlan,
  scopeLabel: string,
  willRunInBackground: boolean,
): string {
  const portSuffix = plan.ports.length
    ? ` 可能涉及端口：${plan.ports.join(', ')}。`
    : ''

  if (plan.isDangerous) {
    return [
      `准备在${scopeLabel}执行高风险命令：${command}`,
      plan.dangerousReason ?? '该命令可能修改系统级资源或造成不可逆结果。',
      willRunInBackground
        ? `该命令还可能会长期驻留；执行后会返回可手动终止的命令。${portSuffix}`
        : '这是一次需要显式确认的危险操作。',
      '是否继续？',
    ].join('\n')
  }

  return [
    `准备在${scopeLabel}启动一个可能长期驻留的命令：${command}`,
    plan.reason ?? '该命令可能会持续占用端口或保持后台运行。',
    `执行后会返回可手动终止的命令，便于你后续释放资源。${portSuffix}`,
    '是否继续？',
  ].join('\n')
}

export type { CommandExecutionPlan }
export {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
}
