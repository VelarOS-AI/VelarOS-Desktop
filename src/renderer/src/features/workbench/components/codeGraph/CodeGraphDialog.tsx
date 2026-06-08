import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react'

import { Result } from '@velaros/core/result'
import type {
  WorkbenchCodeGraphMode,
  WorkbenchCodeGraphNode,
  WorkbenchGetCodeGraphResult,
} from '@velaros/core/types'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { CodeGraphCanvas } from './CodeGraphCanvas'

import styles from '@/styles/features/workbench/CodeGraph.module.css'

const log = Log.tag('workbench-code-graph')
const MAX_NODES = 400
const DEPTH_OPTIONS = [1, 2, 3, 4]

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
  const [mode, setMode] = useState<WorkbenchCodeGraphMode>(currentFilePath ? 'local' : 'full')
  const [depth, setDepth] = useState(2)
  const [graph, setGraph] = useState<Nullable<WorkbenchGetCodeGraphResult>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const hasCenterFile = !!currentFilePath

  const loadGraph = useCallback(async (): Promise<void> => {
    if (!open) return
    setIsLoading(true)
    setError(null)
    try {
      const result = Result.unwrap(
        await rendererIpc.workbench.getWorkbenchCodeGraph({
          projectRoot,
          mode,
          centerPath: optionalWhen(mode === 'local', toOptional(currentFilePath)),
          depth,
          maxNodes: MAX_NODES,
        })
      )
      setGraph(result)
    } catch (caught) {
      log.debug('加载代码图谱失败', { projectRoot, mode, error: String(caught) })
      setGraph(null)
      setError(t('workbench.codeGraphError'))
    } finally {
      setIsLoading(false)
    }
  }, [open, projectRoot, mode, currentFilePath, depth, t])

  useEffect(() => {
    void loadGraph()
  }, [loadGraph])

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
            disabled={isLoading}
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
