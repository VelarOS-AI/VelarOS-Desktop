import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react'

import { Result } from '@velaros/core/result'
import type {
  WorkbenchCodeGraphMode,
  WorkbenchCodeGraphNode,
  WorkbenchGetCodeGraphResult,
} from '@velaros/core/types'
import type { TimerLease } from '@velaros/core/utils/TimerScope'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'

import { useTimerScope } from '@hooks/generic'
import {
  CODE_GRAPH_FULL_MAX_NODES,
  CODE_GRAPH_IDLE_TIMEOUT_MS,
  mergeWorkbenchCodeGraphBatches,
  resolveInitialCodeGraphMaxNodes,
} from '@/features/workbench/models/codeGraph/workbenchCodeGraphLoading'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { CodeGraphCanvas } from './CodeGraphCanvas'

import styles from '@/styles/features/workbench/CodeGraph.module.css'

const log = Log.tag('workbench-code-graph')
const MAX_NODES = 400
const DEPTH_OPTIONS = [1, 2, 3, 4]
const INITIAL_MAX_NODES = resolveInitialCodeGraphMaxNodes(MAX_NODES)

export interface CodeGraphDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectRoot: string
  projectName: string
  currentFilePath: Nullable<string>
  onOpenFile: (path: string) => void
}

export function CodeGraphDialog({
  open,
  onOpenChange,
  projectRoot,
  projectName,
  currentFilePath,
  onOpenFile,
}: CodeGraphDialogProps): React.ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('CodeGraphDialog.fullGraph')
  const [mode, setMode] = useState<WorkbenchCodeGraphMode>(currentFilePath ? 'local' : 'full')
  const [depth, setDepth] = useState(2)
  const [graph, setGraph] = useState<Nullable<WorkbenchGetCodeGraphResult>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isHydratingFullGraph, setIsHydratingFullGraph] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  const loadRequestIdRef = useRef(0)
  const fullLoadCancelRef = useRef<() => void>(() => {})

  const hasCenterFile = !!currentFilePath

  const cancelScheduledFullLoad = useCallback((): void => {
    fullLoadCancelRef.current()
    fullLoadCancelRef.current = () => {}
  }, [])

  const fetchGraph = useCallback(
    async (maxNodes: number): Promise<WorkbenchGetCodeGraphResult> =>
      Result.unwrap(
        await rendererIpc.workbench.getWorkbenchCodeGraph({
          projectRoot,
          mode,
          centerPath: optionalWhen(mode === 'local', toOptional(currentFilePath)),
          depth,
          maxNodes,
        })
      ),
    [projectRoot, mode, currentFilePath, depth]
  )

  const scheduleFullGraphLoad = useCallback(
    (requestId: number, initial: WorkbenchGetCodeGraphResult): void => {
      const runtime = globalThis as typeof globalThis & {
        cancelIdleCallback?: (handle: number) => void
        requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number
      }

      const run = (): void => {
        void (async () => {
          setIsHydratingFullGraph(true)
          try {
            const full = await fetchGraph(CODE_GRAPH_FULL_MAX_NODES)
            if (loadRequestIdRef.current !== requestId) return
            setGraph(mergeWorkbenchCodeGraphBatches(initial, full))
          } catch (caught) {
            log.debug('补全代码图谱失败，保留首批图谱', {
              projectRoot,
              mode,
              error: String(caught),
            })
          } finally {
            if (loadRequestIdRef.current === requestId) {
              setIsHydratingFullGraph(false)
            }
          }
        })()
      }

      cancelScheduledFullLoad()
      if (runtime.requestIdleCallback && runtime.cancelIdleCallback) {
        const handle = runtime.requestIdleCallback(run, {
          timeout: CODE_GRAPH_IDLE_TIMEOUT_MS,
        })
        fullLoadCancelRef.current = () => runtime.cancelIdleCallback?.(handle)
        return
      }

      const lease: TimerLease = timers.after(120, run, {
        label: 'code-graph-full-load',
      })
      fullLoadCancelRef.current = () => lease.cancel()
    },
    [cancelScheduledFullLoad, fetchGraph, mode, projectRoot, timers]
  )

  const loadGraph = useCallback(async (): Promise<void> => {
    if (!open) return
    const requestId = loadRequestIdRef.current + 1
    loadRequestIdRef.current = requestId
    cancelScheduledFullLoad()
    setIsLoading(true)
    setIsHydratingFullGraph(false)
    setError(null)
    try {
      const initial = await fetchGraph(INITIAL_MAX_NODES)
      if (loadRequestIdRef.current !== requestId) return
      setGraph(initial)
      if (initial.truncated && INITIAL_MAX_NODES < CODE_GRAPH_FULL_MAX_NODES) {
        scheduleFullGraphLoad(requestId, initial)
      }
    } catch (caught) {
      log.debug('加载代码图谱失败', { projectRoot, mode, error: String(caught) })
      if (loadRequestIdRef.current === requestId) {
        setGraph(null)
        setError(t('workbench.codeGraphError'))
      }
    } finally {
      if (loadRequestIdRef.current === requestId) {
        setIsLoading(false)
      }
    }
  }, [cancelScheduledFullLoad, fetchGraph, mode, open, projectRoot, scheduleFullGraphLoad, t])

  useEffect(() => {
    void loadGraph()
  }, [loadGraph])

  useEffect(() => cancelScheduledFullLoad, [cancelScheduledFullLoad])

  const centerId = useMemo<Nullable<string>>(() => {
    if (mode !== 'local' || !graph || !currentFilePath) return null
    const match = graph.nodes.find(
      (node) => node.path === currentFilePath || node.path.endsWith(currentFilePath)
    )
    return toNullable(match?.id)
  }, [graph, mode, currentFilePath])

  const handleSelectNode = useCallback(
    (node: WorkbenchCodeGraphNode): void => {
      onOpenFile(node.path)
      onOpenChange(false)
    },
    [onOpenFile, onOpenChange]
  )

  const nodeCount = graph?.nodes.length ?? 0
  const edgeCount = graph?.edges.length ?? 0

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={onOpenChange}
      size="viewport60"
      title={t('workbench.codeGraphTitle')}
      description={projectName}
      bodyClassName={styles.dialogBody}
    >
      <div className={styles.toolbar}>
        <div className={styles.modeSwitch} role="group">
          <button
            type="button"
            className={styles.modeButton}
            data-active={mode === 'local'}
            disabled={!hasCenterFile}
            title={optionalWhen(!hasCenterFile, t('workbench.codeGraphLocalNeedsFile'))}
            onClick={() => setMode('local')}
          >
            {t('workbench.codeGraphModeLocal')}
          </button>
          <button
            type="button"
            className={styles.modeButton}
            data-active={mode === 'full'}
            onClick={() => setMode('full')}
          >
            {t('workbench.codeGraphModeFull')}
          </button>
        </div>

        {mode === 'local' ? (
          <label className={styles.depthControl}>
            {t('workbench.codeGraphDepth')}
            <select
              className={styles.depthSelect}
              value={depth}
              onChange={(event) => setDepth(+event.currentTarget.value)}
            >
              {DEPTH_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className={styles.stats}>
          <span>{t('workbench.codeGraphNodes', { nodes: nodeCount, edges: edgeCount })}</span>
          {graph?.truncated ? (
            <span className={styles.truncatedBadge}>{t('workbench.codeGraphTruncated')}</span>
          ) : null}
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('workbench.codeGraphReload')}
            title={t('workbench.codeGraphReload')}
            disabled={isLoading || isHydratingFullGraph}
            onClick={() => void loadGraph()}
          >
            <ArrowsClockwiseIcon size={15} />
          </IconButton>
        </div>
      </div>

      {isLoading ? (
        <div className={styles.statusPane}>{t('workbench.codeGraphLoading')}</div>
      ) : error ? (
        <div className={styles.statusPane}>{error}</div>
      ) : nodeCount === 0 ? (
        <div className={styles.statusPane}>
          {mode === 'local' && !hasCenterFile
            ? t('workbench.codeGraphLocalNeedsFile')
            : t('workbench.codeGraphEmpty')}
        </div>
      ) : (
        <CodeGraphCanvas
          nodes={graph?.nodes ?? []}
          edges={graph?.edges ?? []}
          centerId={centerId}
          onSelectNode={handleSelectNode}
        />
      )}

      <div className={styles.hint}>{t('workbench.codeGraphHint')}</div>
    </SettingsPanelDialog>
  )
}
