// 用途：离线核对交接包的文件摘要、来源字段、逐请求计量及主要分析结论；只使用 Node 标准库。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const root = new URL('./', import.meta.url)
const read = (name) => JSON.parse(readFileSync(new URL(name, root), 'utf8'))
const index = read('evidence-index.json')
const near = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) < 1e-8, `${label}: ${actual} !== ${expected}`)
const pointer = (value, path) =>
  path.split('/').filter(Boolean).reduce((item, key) => item[key], value)

for (const file of index.files) {
  assert.ok(!file.file.startsWith('/') && !file.file.split('/').includes('..'))
  const bytes = readFileSync(new URL(file.file, root))
  assert.equal(bytes.length, file.bytes, `${file.file} byte count`)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, `${file.file} SHA-256`)
}
assert.equal(index.counts.sourceAndDerivedFiles, index.files.length)

const measurements = read('data/measurements.json').rows
assert.equal(new Set(measurements.map((row) => row.id)).size, measurements.length)
assert.equal(measurements.length, index.counts.normalizedConditions)
for (const row of measurements) {
  const source = pointer(read(row.source.file), row.source.pointer)
  for (const [field, sourceField] of Object.entries(row.fieldMap)) {
    assert.equal(row[field], pointer(source, sourceField), `${row.id} ${field}`)
  }
  assert.equal(row.totalReferenceUsd, row.missingUsageRequests ? null : row.knownReferenceUsd)
  assert.equal(row.providerInvoiceUsd, null)
}

const ledgers = new Map()
const requestIds = new Set()
for (const file of index.ledgerFiles) {
  const ledger = read(file)
  assert.equal(ledger.requestCount, ledger.requests.length)
  ledgers.set(file, ledger.requests)
  for (const request of ledger.requests) {
    assert.ok(!requestIds.has(request.id), `duplicate physical request: ${request.id}`)
    requestIds.add(request.id)
    const usage = request.usage
    if (request.estimatedUsd === null) {
      assert.ok(request.budgetUsd > 0, 'unknown usage retains a budget reservation')
      continue
    }
    assert.ok(usage, 'known cost must have usage')
    const { input_tokens: input, cached_tokens: cached, cache_write_tokens: write, output_tokens: output } = usage
    assert.ok([input, cached, write, output].every((value) => Number.isInteger(value) && value >= 0))
    assert.ok(cached + write <= input)
    const rate = request.pricing
    const long = input > rate.longThreshold
    const referenceUsd = (((input - cached - write) * rate.input + cached * rate.cached + write * rate.write) * (long ? rate.longInputMultiplier : 1) + output * rate.output * (long ? rate.longOutputMultiplier : 1)) / 1e6
    near(referenceUsd, request.estimatedUsd, `${request.id} frozen reference cost`)
  }
}
assert.equal(requestIds.size, index.counts.physicalRequestsInIncludedLedgers)

const summarize = (requests) => ({
  physicalRequests: requests.length,
  missingUsageRequests: requests.filter((item) => item.estimatedUsd === null).length,
  knownReferenceUsd: requests.reduce((sum, item) => sum + (item.estimatedUsd ?? 0), 0),
  knownInputTokens: requests.reduce((sum, item) => sum + (item.usage?.input_tokens ?? 0), 0),
  knownCachedInputTokens: requests.reduce((sum, item) => sum + (item.usage?.cached_tokens ?? 0), 0),
  knownOutputTokens: requests.reduce((sum, item) => sum + (item.usage?.output_tokens ?? 0), 0),
})
const ledgerRows = (name, actor) => ledgers.get(`data/requests-${name}.json`).filter((item) => item.identity.participantId === actor)
const reconcile = (requests, expected) => {
  const totals = summarize(requests)
  for (const key of ['physicalRequests', 'missingUsageRequests']) assert.equal(totals[key], expected[key])
  near(totals.knownReferenceUsd, expected.knownReferenceUsd, 'known reference total')
  for (const key of ['knownInputTokens', 'knownCachedInputTokens', 'knownOutputTokens']) {
    if (key in expected) assert.equal(totals[key], expected[key])
  }
  return totals
}

const pFilter = read('evidence/p-filter-v71.json')
const pFilterLedgerNames = ['p-filter-v68', 'p-filter-v68', 'p-filter-v70', 'p-filter-v71']
const pFilterRequests = []
pFilter.rows.forEach((row, i) => {
  const requests = ledgerRows(pFilterLedgerNames[i], row.actor)
  reconcile(requests, row.accounting)
  assert.equal(row.independentFeature.passed, 11)
  assert.equal(row.fullDeliveryPassed, false)
  pFilterRequests.push(...requests)
})
const pFilterTotals = summarize(pFilterRequests)
assert.equal(pFilterTotals.physicalRequests, 60)
assert.equal(pFilterTotals.missingUsageRequests, 1)
near(pFilterTotals.knownReferenceUsd, 2.41338, 'four-condition p-filter total')

const long = read('evidence/long-v69.json')
for (const actor of long.actors) {
  reconcile(ledgerRows('long-v69', actor.actor), actor)
  assert.equal(actor.fullDeliveryPassed, false)
  assert.equal(actor.qualifiedLongTask, false)
  assert.ok(actor.progressGapViolations > 0)
  assert.equal(actor.frozenAcceptance.passed, 41)
}
const longTotals = summarize(ledgers.get('data/requests-long-v69.json'))
assert.equal(longTotals.physicalRequests, 514)
assert.equal(longTotals.missingUsageRequests, 15)
near(longTotals.knownReferenceUsd, 39.6451784, 'long pair total')

const shell = read('evidence/current-state-v62.json').rows
shell.forEach((row, i) => {
  const totals = reconcile(ledgerRows(i === 0 ? 'shelljs-v61' : 'shelljs-v62', row.actor), {
    ...row,
    missingUsageRequests: row.missingUsage,
    knownCachedInputTokens: row.knownCachedTokens,
  })
  assert.equal(totals.knownInputTokens, row.knownInputTokens)
})

const history = read('evidence/historical-first-exposure.json')
for (const actor of ['scriptact', 'codex']) {
  const results = history.rows.map((row) => row.results[actor])
  assert.deepEqual({
    verifiedFullDeliveries: results.filter((row) => row.fullDeliveryVerified).length,
    terminalComplete: results.filter((row) => row.terminalComplete).length,
    automaticChecksPassedButTerminalIncomplete: results.filter((row) => row.automaticChecksPassedButTerminalIncomplete).length,
    unknownTotalCost: results.filter((row) => row.totalReferenceUsd === null).length,
  }, history.historicalCountsOnly[actor])
}
const retention = read('evidence/retention-v71.json')
let operations = 0
for (const row of retention.rows) {
  for (const arm of [row.before, row.after]) {
    assert.equal(arm.operations, arm.uniqueOperations)
    assert.equal(arm.operations, arm.archivedPayloads)
    operations += arm.operations
  }
}
assert.equal(operations, retention.fixedOperationsAcrossComparedRuns)
const memory = read('evidence/memory-v66.json').trace
near(1 - memory.afterMaxRssKiB / memory.beforeMaxRssKiB, memory.rssReductionRatio, 'analysis RSS reduction')
const goal = read('evidence/goal-v72-before.json').observedDefect
assert.equal(goal.taskCharacters - goal.persistedGoalCharacters, goal.omittedCharacters)
assert.equal(read('evidence/goal-v72-validation.json').paidV72Requests, 0)
const delivery = read('evidence/source-delivery.json')
for (const key of ['goalComplete', 'superiorityEstablished', 'qualifiedLongTaskComplete', 'packagedReleaseValidated']) assert.equal(delivery[key], false)

console.log(JSON.stringify({
  status: 'passed',
  filesVerified: index.files.length,
  conditionsVerified: measurements.length,
  physicalRequestsVerified: requestIds.size,
  historicalFullDeliveries: history.historicalCountsOnly,
  pFilterTotals,
  longTotals,
  shelljs: {
    cacheFractionBefore: shell[0].knownCachedTokens / shell[0].knownInputTokens,
    cacheFractionAfter: shell[1].knownCachedTokens / shell[1].knownInputTokens,
    knownReferenceCostIncrease: shell[1].knownReferenceUsd / shell[0].knownReferenceUsd - 1,
  },
  note: 'Offline file and arithmetic verification only; no model calls or raw-archive replay.',
}, null, 2))
