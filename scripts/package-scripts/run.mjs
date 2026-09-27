#!/usr/bin/env node
// 用途：按 full-root-scripts 注册表运行低频 root package script。

import { spawn } from 'node:child_process'

import { getFullRootScriptCommand, getFullRootScriptEntries } from './full-root-scripts.mjs'

const TerminationEscalationDelayMs = 5_000

function quoteShellArg(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`
}

function printHelp() {
  console.log(`VelarOS full root script runner

用法：
  bun run scripts:run <script-name> [args...]
  bun run scripts:run -- --list

示例：
  bun run scripts:run check:architecture:fix
  bun run scripts:run dev:auto
  bun run scripts:run check:architecture

查看完整命令：
  bun run scripts:help -- --full
`)
}

function printList() {
  for (const [scriptName, command] of getFullRootScriptEntries()) {
    console.log(`${scriptName}\t${command}`)
  }
}

function parseArgs(argv) {
  const [scriptName, ...scriptArgs] = argv

  if (!scriptName || scriptName === '--help' || scriptName === '-h')
    return {
      mode: 'help',
      scriptArgs: [],
      scriptName: null,
    }

  if (scriptName === '--list')
    return {
      mode: 'list',
      scriptArgs: [],
      scriptName: null,
    }

  return { mode: 'run', scriptArgs, scriptName }
}

function isChildRunning(child) {
  return child.exitCode === null && child.signalCode === null
}

function signalChildProcessGroup(child, signal) {
  if (!child.pid || !isChildRunning(child)) return

  if (process.platform !== 'win32') {
    try {
      process.kill(-child.pid, signal)
      return
    } catch (error) {
      if (error?.code !== 'ESRCH') {
        throw error
      }
    }
  }

  child.kill(signal)
}

function forceKillChildProcessGroup(child) {
  if (!child.pid || !isChildRunning(child)) return

  if (process.platform !== 'win32') {
    try {
      process.kill(-child.pid, 'SIGKILL')
      return
    } catch (error) {
      if (error?.code !== 'ESRCH') {
        throw error
      }
    }
  }

  child.kill('SIGKILL')
}

function getSignalExitCode(signal) {
  switch (signal) {
    case 'SIGINT':
      return 130
    case 'SIGTERM':
      return 143
    default:
      return 1
  }
}

function runCommand(command, args) {
  const commandWithArgs = args.length
    ? `${command} ${args.map((arg) => quoteShellArg(arg)).join(' ')}`
    : command

  const child = spawn(commandWithArgs, {
    cwd: process.cwd(),
    detached: process.platform !== 'win32',
    env: process.env,
    shell: true,
    stdio: 'inherit',
  })

  let forwardedSignal = null
  let escalationTimer = null

  const clearEscalationTimer = () => {
    if (escalationTimer) {
      clearTimeout(escalationTimer)
      escalationTimer = null
    }
  }

  const terminateChild = (signal) => {
    if (forwardedSignal) return

    forwardedSignal = signal
    signalChildProcessGroup(child, signal)
    escalationTimer = setTimeout(() => {
      forceKillChildProcessGroup(child)
    }, TerminationEscalationDelayMs)
  }

  process.once('SIGTERM', () => terminateChild('SIGTERM'))
  process.once('SIGINT', () => terminateChild('SIGINT'))

  child.on('exit', (code, signal) => {
    clearEscalationTimer()

    if (forwardedSignal) {
      process.exitCode = getSignalExitCode(forwardedSignal)
      return
    }

    if (signal) {
      process.kill(process.pid, signal)
      return
    }

    process.exitCode = code ?? 1
  })
}

const options = parseArgs(process.argv.slice(2))

if (options.mode === 'help') {
  printHelp()
} else if (options.mode === 'list') {
  printList()
} else {
  const command = getFullRootScriptCommand(options.scriptName)
  if (!command) {
    console.error(`Unknown full root script: ${options.scriptName}`)
    console.error('Run "bun run scripts:run -- --list" to see available scripts.')
    process.exitCode = 1
  } else {
    runCommand(command, options.scriptArgs)
  }
}
