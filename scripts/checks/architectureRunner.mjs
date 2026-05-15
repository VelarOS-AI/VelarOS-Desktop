function defineArchitectureCheck(config) {
  if (!config?.title || !config.description || typeof config.run !== 'function') {
    throw new Error('Architecture checks must define title, description, and run.')
  }

  if (!Array.isArray(config.verifies) || !config.verifies.length) {
    throw new Error(`${config.title}: architecture checks must describe how they verify.`)
  }

  return Object.freeze(config)
}

function createArchitectureReport(check) {
  const sections = new Map()

  function section(title) {
    if (!sections.has(title)) {
      sections.set(title, [])
    }

    return {
      add(violation) {
        sections.get(title).push(violation)
      },
      addAll(violations) {
        sections.get(title).push(...violations)
      },
    }
  }

  return {
    check,
    section,
    add(violation) {
      section('General').add(violation)
    },
    get failedSections() {
      return [...sections.entries()].filter(([, violations]) => violations.length)
    },
    get hasFailures() {
      return this.failedSections.length > 0
    },
  }
}

function assertArchitectureCheckCatalog(checks) {
  const runFunctions = new Set()

  for (const check of checks) {
    if (!check.title || !check.description || typeof check.run !== 'function') {
      throw new Error('Architecture check catalog contains an invalid check entry.')
    }

    if (runFunctions.has(check.run)) {
      throw new Error(`${check.title}: architecture check run function is registered twice.`)
    }

    runFunctions.add(check.run)
  }
}

function printArchitectureCheckCatalog(checks) {
  for (const check of checks) {
    console.log(check.title)
    console.log(`  module: ${check.run.name}`)
    console.log(`  description: ${check.description}`)
    console.log('  verifies:')
    for (const item of check.verifies) {
      console.log(`    - ${item}`)
    }
  }
}

async function runArchitectureChecks(checks, context) {
  assertArchitectureCheckCatalog(checks)

  const reports = []

  for (const check of checks) {
    const report = createArchitectureReport(check)
    await check.run(context, report)
    reports.push(report)
  }

  const failedReports = reports.filter((report) => report.hasFailures)
  if (!failedReports.length) {
    console.log(
      'Architecture boundaries, strong bindings, renderer styles, and docs harness look good.'
    )
    return
  }

  for (const report of failedReports) {
    console.error(`${report.check.title} violations found\n`)
    console.error(`${report.check.description}\n`)

    for (const [sectionTitle, violations] of report.failedSections) {
      console.error(`${sectionTitle}:`)
      for (const violation of violations) {
        console.error(`- ${violation}`)
      }
      console.error('')
    }
  }

  process.exit(1)
}

export {
  assertArchitectureCheckCatalog,
  defineArchitectureCheck,
  printArchitectureCheckCatalog,
  runArchitectureChecks,
}
