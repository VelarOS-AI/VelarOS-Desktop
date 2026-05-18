export type WorkbenchProjectAiIndexDecision = 'skipped'

const STORAGE_KEY = 'velaros.workbench.project-ai-index-decisions.v1'
const log = globalThis.Log != null ? globalThis.Log.tag('workbench-project-ai-index-decision') : null

function readDecisionMap(
  storage: Storage = window.localStorage
): Record<string, WorkbenchProjectAiIndexDecision> {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }

    const decisions: Record<string, WorkbenchProjectAiIndexDecision> = {}
    for (const [projectId, value] of Object.entries(parsed)) {
      if (value === 'skipped') {
        decisions[projectId] = value
      }
    }
    return decisions
  } catch (error) {
    log?.debug('读取项目 AI 索引决策失败，使用空决策表', {
      error: String(error),
    })
    return {}
  }
}

function writeDecisionMap(
  decisions: Record<string, WorkbenchProjectAiIndexDecision>,
  storage: Storage = window.localStorage
): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(decisions))
}

export function getWorkbenchProjectAiIndexDecision(
  projectId: string,
  storage?: Storage
): Nullable<WorkbenchProjectAiIndexDecision> {
  return (<T,>(value: T) => (isPresent(value) ? value : null))(readDecisionMap(storage)[projectId])
}

export function setWorkbenchProjectAiIndexDecision(
  projectId: string,
  decision: WorkbenchProjectAiIndexDecision,
  storage?: Storage
): void {
  writeDecisionMap(
    {
      ...readDecisionMap(storage),
      [projectId]: decision,
    },
    storage
  )
}

export function clearWorkbenchProjectAiIndexDecision(
  projectId: string,
  storage?: Storage
): void {
  const decisions = readDecisionMap(storage)
  delete decisions[projectId]
  writeDecisionMap(decisions, storage)
}
