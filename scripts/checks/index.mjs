#!/usr/bin/env node
import { ARCHITECTURE_CHECKS } from './architectureChecks.mjs'
import { createArchitectureContext } from './architectureContext.mjs'
import {
  assertArchitectureCheckCatalog,
  printArchitectureCheckCatalog,
  runArchitectureChecks,
} from './architectureRunner.mjs'

assertArchitectureCheckCatalog(ARCHITECTURE_CHECKS)

if (process.argv.includes('--list')) {
  printArchitectureCheckCatalog(ARCHITECTURE_CHECKS)
  process.exit(0)
}

const context = createArchitectureContext()
await runArchitectureChecks(ARCHITECTURE_CHECKS, context)
