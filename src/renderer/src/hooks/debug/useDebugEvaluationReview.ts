// 人工验收与基线只存本机，不把运行状态或模型自评自动提升成验收结果。
import { useState } from 'react'
import { z } from 'zod'

import { AppError } from '@velaros-ai/core/error'

import type { DebugEvaluationReport } from '@/utils/debug/debugEvaluation'

const ReviewSchema = z.object({
  task: z.string().max(256),
  revision: z.string().max(256),
  criteria: z.string().max(8000),
  evidence: z.string().max(8000),
  notes: z.string().max(8000),
  interventions: z.number().int().min(0),
  outcome: z.enum(['pending', 'passed', 'failed', 'blocked']),
  category: z.enum(['unclassified', 'system', 'decision', 'model', 'environment', 'operator']),
})
const BaselineSchema = z.object({
  task: z.string(),
  revision: z.string(),
  sessionId: z.string(),
  runId: z.string(),
  savedAt: z.string(),
  metrics: z.record(z.string(), z.number().nullable()),
})
type Review = z.infer<typeof ReviewSchema>
type Baseline = z.infer<typeof BaselineSchema>
const EmptyReview: Review = {
  task: '',
  revision: '',
  criteria: '',
  evidence: '',
  notes: '',
  interventions: 0,
  outcome: 'pending',
  category: 'unclassified',
}
const BaselineKey = 'velaros.evaluation.baseline.v1'

function readReview(key: string): {
  review: Review
  baseline: Nullable<Baseline>
  error: Nullable<string>
} {
  try {
    const raw = localStorage.getItem(key)
    const baseline = localStorage.getItem(BaselineKey)
    return {
      review: raw ? ReviewSchema.parse(JSON.parse(raw)) : EmptyReview,
      baseline: baseline ? BaselineSchema.parse(JSON.parse(baseline)) : null,
      error: null,
    }
  } catch (error) {
    return { review: EmptyReview, baseline: null, error: AppError.getMessage(error) }
  }
}

export function useDebugEvaluationReview(report: DebugEvaluationReport): {
  review: Review
  setReview: (review: Review) => void
  baseline: Nullable<Baseline>
  error: Nullable<string>
  saved: boolean
  save: (asBaseline?: boolean) => void
} {
  const key = `velaros.evaluation.review.v1:${report.sessionId}:${report.runId}`
  const [initial] = useState(() => readReview(key))
  const [review, updateReview] = useState(initial.review)
  const [baseline, setBaseline] = useState(initial.baseline)
  const [error, setError] = useState(initial.error)
  const [saved, setSaved] = useState(false)
  const setReview = (next: Review): void => {
    updateReview(next)
    setSaved(false)
  }
  const save = (asBaseline = false): void => {
    try {
      localStorage.setItem(key, JSON.stringify(ReviewSchema.parse(review)))
      if (asBaseline) {
        const next: Baseline = {
          task: review.task,
          revision: review.revision,
          sessionId: report.sessionId,
          runId: report.runId,
          savedAt: new Date().toISOString(),
          metrics: report.metrics,
        }
        localStorage.setItem(BaselineKey, JSON.stringify(next))
        setBaseline(next)
      }
      setError(null)
      setSaved(true)
    } catch (failure) {
      setError(AppError.getMessage(failure))
    }
  }
  return { review, setReview, baseline, error, saved, save }
}
