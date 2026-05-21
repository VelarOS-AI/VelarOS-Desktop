#!/usr/bin/env node

import { spawn } from 'node:child_process'

import { getFullRootScriptCommand, getFullRootScriptEntries } from './full-root-scripts.mjs'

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
  bun run scripts:run quality:changed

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

  if (!scriptName || scriptName === '--help' || scriptName === '-h') {
    return { mode: 'help', scriptArgs: [], scriptName: null }
  }

  if (scriptName === '--list') {
    return { mode: 'list', scriptArgs: [], scriptName: null }
  }

  return { mode: 'run', scriptArgs, scriptName }
}

function runCommand(command, args) {
  const commandWithArgs = args.length
    ? `${command} ${args.map((arg) => quoteShellArg(arg)).join(' ')}`
    : command

  const child = spawn(commandWithArgs, {
    cwd: process.cwd(),
    env: process.env,
    shell: true,
    stdio: 'inherit',
  })

  child.on('exit', (code, signal) => {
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
