#!/usr/bin/env node
// eslint-disable-next-line no-restricted-imports -- CLI binary entrypoint loads shared globals before runner code.
import '@velaros/core/extensions'

import { main } from './cli/runner.js'

main().catch((error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error)
  process.stderr.write(`${message}\n`)
  process.exitCode = 1
})
