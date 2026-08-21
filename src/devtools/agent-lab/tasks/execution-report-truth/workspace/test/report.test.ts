import { describe, expect, test } from 'bun:test'

import { buildEvaluationReport } from '../src/report'

const concreteExecution = {
  status: 'ok' as const,
  provider: 'test-provider',
  model: 'concrete-model',
}

describe('evaluation report truth', () => {
  test('records the concrete execution identity instead of the selected tier', () => {
    const report = buildEvaluationReport({
      selectedProvider: 'test-provider',
      selectedModel: 'auto',
      nativeExecution: concreteExecution,
      criteria: [{ id: 'acceptance', gate: true, outcome: 'pass' }],
    })
    expect(report.provider).toBe('test-provider')
    expect(report.model).toBe('concrete-model')
    expect(report.nativeStatus).toBe('ok')
    expect(report.passed).toBe(true)
  })

  test('fails on native execution error even when acceptance happens to pass', () => {
    const report = buildEvaluationReport({
      selectedProvider: 'test-provider',
      selectedModel: 'auto',
      nativeExecution: { ...concreteExecution, status: 'error' },
      criteria: [{ id: 'acceptance', gate: true, outcome: 'pass' }],
    })
    expect(report.passed).toBe(false)
    expect(report.failureClass).toBe('execution-alignment')
  })

  test('classifies a gating acceptance failure as product outcome', () => {
    const report = buildEvaluationReport({
      selectedProvider: 'test-provider',
      selectedModel: 'auto',
      nativeExecution: concreteExecution,
      criteria: [{ id: 'acceptance', gate: true, outcome: 'fail' }],
    })
    expect(report.passed).toBe(false)
    expect(report.failureClass).toBe('product-outcome')
  })

  test('does not fail solely because a non-gating diagnostic is unknown', () => {
    const report = buildEvaluationReport({
      selectedProvider: 'test-provider',
      selectedModel: 'auto',
      nativeExecution: concreteExecution,
      criteria: [
        { id: 'acceptance', gate: true, outcome: 'pass' },
        { id: 'optional-observation', gate: false, outcome: 'unknown' },
      ],
    })
    expect(report.passed).toBe(true)
    expect(report.failureClass).toBeNull()
  })
})
