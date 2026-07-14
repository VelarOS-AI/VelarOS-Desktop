#!/usr/bin/env bun
import { runCli } from './cli/index'

runCli(process.argv.slice(2))
  .then((exitCode) => {
    process.exit(typeof exitCode === 'number' ? exitCode : 0)
  })
  .catch((error) => {
    console.error(error?.stack ?? error)
    process.exit(2)
  })
