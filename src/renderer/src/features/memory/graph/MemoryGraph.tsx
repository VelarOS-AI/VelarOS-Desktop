import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowClockwiseIcon, MagnifyingGlassIcon, XIcon } from '@phosphor-icons/react'

import type { MemoryRecord } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import { useI18n } from '@/i18n'

import { buildMemoryGraph, memoryGraphFingerprint, nodeRadius } from './buildGraph'
import { catColor, catLabel, GRAPH_CATEGORY_ORDER, REL_META } from './constants'
import { MemoryGraphChatPanel } from './MemoryGraphChatPanel'
import {
  MemoryGraphDetailLightActions,
  type MemoryGraphMemoryActions,
} from './MemoryGraphDetailLightActions'
import { nodeMatchesSearchQuery, rankSearchNodes } from './memoryGraphSearch'
import { MemoryGraphStyles } from './MemoryGraphStyles'
import type { GraphEdge, GraphNode, Level, MemoryGraphController } from './types'
import { useMemoryGraphChat } from './useMemoryGraphChat'
import { useMemoryGraphLinks } from './useMemoryGraphLinks'
import { useMemoryGraphSimulation } from './useMemoryGraphSimulation'

import styles from '@/styles/features/memory/MemoryGraph.module.css'

export interface MemoryGraphProps {
  memories: MemoryRecord[]
  loading?: boolean
  memoryActions?: MemoryGraphMemoryActions
  onGraphDataChanged?: () => void
  onRefresh?: () => void
}

type GraphStateKind = 'loading' | 'empty'

export function MemoryGraph({
  memories,
  loading = false,
  memoryActions,
  onGraphDataChanged,
  onRefresh,
}: MemoryGraphProps): ReactElement {
  const { t } = useI18n()
  const svgRef = useRef<SVGSVGElement>(null)
  const ctrlRef = useRef<MemoryGraphController | null>(null)

  const [, setLevelState] = useState<Level>('medium')
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const [cueText, setCueText] = useState('')
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [nodeDensity, setNodeDensity] = useState(0.45)
  const [labelDensity, setLabelDensity] = useState(0.45)
  const [visibleCount, setVisibleCount] = useState(0)
  const [labelVisibleCount, setLabelVisibleCount] = useState(0)

  const hiddenRef = useRef(hidden)
  const nodeDensityRef = useRef(nodeDensity)
  const labelDensityRef = useRef(labelDensity)
  const selectedIdRef = useRef<Nullable<string>>(null)

  useEffect(() => {
    hiddenRef.current = hidden
  }, [hidden])

  useEffect(() => {
    nodeDensityRef.current = nodeDensity
  }, [nodeDensity])

  useEffect(() => {
    labelDensityRef.current = labelDensity
  }, [labelDensity])

  useEffect(() => {
    selectedIdRef.current = selectedId
    ctrlRef.current?.refresh(0)
  }, [selectedId])

  const { links: similarityLinks, vectorPending } = useMemoryGraphLinks(memories)

  const graphFingerprint = useMemo(
    () => memoryGraphFingerprint(memories, similarityLinks),
    [similarityLinks, memories]
  )

  const { nodes, edges, frames } = useMemo(
    () => buildMemoryGraph(memories, similarityLinks),
    [graphFingerprint, similarityLinks, memories]
  )

  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const memoryById = useMemo(
    () => new Map(memories.map((memory) => [memory.id, memory])),
    [memories]
  )
  const lastFrame = Math.max(0, frames.length - 1)

  const cats = useMemo(() => {
    const present = new Set(nodes.map((node) => node.cat))
    return GRAPH_CATEGORY_ORDER.filter((category) => present.has(category))
  }, [nodes])

  const aliveAdj = useMemo(() => {
    const adjacency = new Map<string, Set<string>>()
    nodes.forEach((node) => adjacency.set(node.id, new Set()))

    edges.forEach((edge) => {
      if (edge.from <= lastFrame + 1e-6) {
        adjacency.get(edge.sourceId)?.add(edge.targetId)
        adjacency.get(edge.targetId)?.add(edge.sourceId)
      }
    })

    return adjacency
  }, [edges, lastFrame, nodes])

  const memoryByIdRef = useRef<ReadonlyMap<string, MemoryRecord>>(new Map())

  useEffect(() => {
    memoryByIdRef.current = memoryById
  }, [memoryById])

  useMemoryGraphSimulation({
    svgRef,
    ctrlRef,
    nodes,
    edges,
    cats,
    lastFrame,
    hiddenRef,
    nodeDensityRef,
    labelDensityRef,
    selectedIdRef,
    memoryByIdRef,
    setSelectedId: (id) => {
      setSelectedId(id)
    },
    setCueText,
    setLevelState,
    setVisibleCount,
    setLabelVisibleCount,
  })

  useEffect(() => {
    ctrlRef.current?.refresh(0.12)
  }, [hidden, nodeDensity, labelDensity])

  useEffect(() => {
    if (!selectedId || memoryById.has(selectedId)) return
    setSelectedId(null)
    ctrlRef.current?.clearFocus()
  }, [memoryById, selectedId])

  const onCue = useCallback((value: string) => {
    setCueText(value)
    ctrlRef.current?.cue(value)
  }, [])

  const toggleHidden = useCallback((category: string) => {
    setHidden((previous) => {
      const next = new Set(previous)
      if (next.has(category)) next.delete(category)
      else next.add(category)
      return next
    })
  }, [])

  const selected = selectedId ? (nodeById.get(selectedId) ?? null) : null
  const selectedMemory = selected ? (memoryById.get(selected.id) ?? null) : null

  const neighbors = useMemo(() => {
    if (!selected) return [] as Array<{ node: GraphNode; edge: GraphEdge }>

    const output: Array<{ node: GraphNode; edge: GraphEdge }> = []
    const neighborIds = aliveAdj.get(selected.id) ?? new Set()

    for (const edge of edges) {
      if (edge.from > lastFrame + 1e-6) continue

      let otherId: Nullable<string> = null
      if (edge.sourceId === selected.id) otherId = edge.targetId
      else if (edge.targetId === selected.id) otherId = edge.sourceId

      if (!otherId || !neighborIds.has(otherId)) continue

      const other = nodeById.get(otherId)
      if (other) output.push({ node: other, edge })
    }

    return output.sort((left, right) => right.edge.weight - left.edge.weight)
  }, [aliveAdj, edges, lastFrame, nodeById, selected])

  const neighborMemories = useMemo(
    () =>
      neighbors
        .map(({ node }) => memoryById.get(node.id))
        .filter((memory): memory is MemoryRecord => !!memory),
    [memoryById, neighbors]
  )

  const chat = useMemoryGraphChat({
    selectedMemory,
    neighborMemories,
    allMemories: memories,
    onGraphDataChanged,
  })

  const searchQuery = cueText.trim()
  const searchResults = useMemo(() => {
    if (searchQuery.isEmpty) return [] as GraphNode[]
    return nodes
      .filter(
        (node) => node.alive && nodeMatchesSearchQuery(node, memoryById.get(node.id), searchQuery)
      )
      .sort(rankSearchNodes)
      .slice(0, 8)
  }, [memoryById, nodes, searchQuery])

  const topNodes = useMemo(
    () =>
      nodes
        .filter((node) => node.alive)
        .sort(
          (left, right) =>
            nodeRadius(right) - nodeRadius(left) || right.importance - left.importance
        )
        .slice(0, 5),
    [nodes]
  )

  const onSelectSearchResult = useCallback((nodeId: string) => {
    ctrlRef.current?.focusNode(nodeId)
  }, [])

  const renderChatPanel = (): ReactElement => (
    <MemoryGraphChatPanel
      messages={chat.messages}
      sessionId={chat.sessionId}
      isStreaming={chat.isStreaming}
      initError={chat.initError}
      note={chat.note}
      setNote={chat.setNote}
      chatEndRef={chat.chatEndRef}
      composerRef={chat.composerRef}
      placeholder={chat.placeholder}
      isChatCollapsed={chat.isChatCollapsed}
      isChatExpanded={chat.isChatExpanded}
      hasChatActivity={chat.hasChatActivity}
      sessionReady={chat.sessionReady}
      onChatExpandedChange={chat.setChatExpanded}
      onSend={() => {
        void chat.sendChatMessage()
      }}
      onStop={chat.stopChat}
    />
  )

  const renderRefreshButton = (): Nullable<ReactElement> =>
    onRefresh ? (
      <div className={styles.refreshFab}>
        <IconButton
          label={t('common.refresh')}
          variant="ghost"
          size="icon-sm"
          disabled={loading}
          className={styles.refreshFabButton}
          onClick={onRefresh}
        >
          <ArrowClockwiseIcon size={18} />
        </IconButton>
      </div>
    ) : null

  const renderGraphState = (label: string, kind: GraphStateKind): ReactElement => (
    <div
      className={`${styles.stateLayer} ${
        kind === 'loading' ? styles.loadingState : styles.emptyState
      }`}
      role={kind === 'loading' ? 'status' : 'note'}
      aria-live="polite"
    >
      <span className={styles.stateText}>{label}</span>
    </div>
  )

  const renderControls = (): ReactElement => (
    <div className={styles.controls}>
      <div className={`mg-control-panel mg-search-control ${styles.controlPanel}`}>
        <div className={styles.controlHeader}>
          <div className={styles.controlTitleRow}>
            <span className={`mg-cue-dot ${cueText ? 'live' : ''}`} />
            <span className={styles.controlLabel}>{t('memoryPage.graphSearchLabel')}</span>
            {!!vectorPending && (
              <span className={styles.vectorPendingHint}>{t('memoryPage.graphVectorPending')}</span>
            )}
          </div>
          {!!cueText && (
            <button
              type="button"
              onClick={() => onCue('')}
              className={styles.clearButton}
              aria-label={t('memoryPage.graphSearchClear')}
            >
              <XIcon size={12} />
            </button>
          )}
        </div>
        <div className={`mg-search-field ${styles.searchField}`}>
          <MagnifyingGlassIcon
            size={14}
            className={cueText ? styles.searchIconActive : undefined}
          />
          <input
            value={cueText}
            onChange={(event) => onCue(event.target.value)}
            placeholder={t('memoryPage.graphSearchPlaceholder')}
            className={styles.searchInput}
          />
        </div>
        {searchQuery ? (
          <div className={styles.searchResults}>
            {searchResults.isEmpty ? (
              <div className={styles.searchResultsEmpty}>
                {t('memoryPage.graphSearchNoResults')}
              </div>
            ) : (
              searchResults.map((node) => (
                <button
                  key={node.id}
                  type="button"
                  className={`${styles.searchResultItem}${selectedId === node.id ? ` ${styles.searchResultItemActive}` : ''}`}
                  onClick={() => onSelectSearchResult(node.id)}
                >
                  <span
                    className={styles.searchResultDot}
                    style={{ background: catColor(node.cat) }}
                  />
                  <span className={styles.searchResultName}>{node.name}</span>
                </button>
              ))
            )}
          </div>
        ) : (
          topNodes.length > 0 && (
            <div className={styles.searchResults}>
              {topNodes.map((node) => (
                <button
                  key={node.id}
                  type="button"
                  className={`${styles.searchResultItem}${selectedId === node.id ? ` ${styles.searchResultItemActive}` : ''}`}
                  onClick={() => onSelectSearchResult(node.id)}
                >
                  <span
                    className={styles.searchResultDot}
                    style={{ background: catColor(node.cat) }}
                  />
                  <span className={styles.searchResultName}>{node.name}</span>
                </button>
              ))}
            </div>
          )
        )}
      </div>

      <div className={`mg-control-panel ${styles.controlPanel}`}>
        <div className={styles.densityBlock}>
          <div className={styles.densityHeader}>
            <span className={styles.controlLabel}>{t('memoryPage.graphNodeDensityLabel')}</span>
            <span className={styles.densityCount}>{visibleCount}</span>
          </div>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.01}
            value={nodeDensity}
            onChange={(event) => setNodeDensity(Number(event.target.value))}
            className={`mg-range ${styles.densitySlider}`}
            aria-label={t('memoryPage.graphNodeDensityLabel')}
          />
        </div>
        <div className={styles.densityBlock}>
          <div className={styles.densityHeader}>
            <span className={styles.controlLabel}>{t('memoryPage.graphLabelDensityLabel')}</span>
            <span className={styles.densityCount}>{labelVisibleCount}</span>
          </div>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.01}
            value={labelDensity}
            onChange={(event) => setLabelDensity(Number(event.target.value))}
            className={`mg-range ${styles.densitySlider}`}
            aria-label={t('memoryPage.graphLabelDensityLabel')}
          />
        </div>
      </div>

      <div className={`mg-control-panel ${styles.controlPanel}`}>
        <div className={styles.controlLabel}>{t('memoryPage.graphClustersLabel')}</div>
        <div className={styles.legendList}>
          {cats.map((category) => {
            const count = nodes.filter((node) => node.cat === category && node.shown).length
            const off = hidden.has(category)
            return (
              <button
                key={category}
                type="button"
                onClick={() => toggleHidden(category)}
                className={`${styles.legendButton} ${off ? styles.legendButtonOff : ''}`}
              >
                <span className={styles.legendDot} style={{ background: catColor(category) }} />
                <span className={styles.legendLabel}>{catLabel(category)}</span>
                <span className={styles.legendCount}>{count}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )

  if (loading)
    return (
      <div className={styles.root}>
        <MemoryGraphStyles />
        {renderControls()}
        {renderRefreshButton()}
        {renderGraphState(t('memoryPage.graphLoading'), 'loading')}
        {renderChatPanel()}
      </div>
    )

  if (memories.isEmpty)
    return (
      <div className={styles.root}>
        <MemoryGraphStyles />
        {renderControls()}
        {renderRefreshButton()}
        {renderGraphState(t('memoryPage.graphEmpty'), 'empty')}
        {renderChatPanel()}
      </div>
    )

  if (nodes.isEmpty)
    return (
      <div className={styles.root}>
        <MemoryGraphStyles />
        {renderControls()}
        {renderRefreshButton()}
        {renderGraphState(t('memoryPage.graphInsufficient'), 'empty')}
        {renderChatPanel()}
      </div>
    )

  return (
    <div className={styles.root}>
      <MemoryGraphStyles />
      <svg ref={svgRef} className={`mg-svg ${styles.svg}`} />

      {renderControls()}
      {renderRefreshButton()}

      {!!(selected && selectedMemory) && (
        <div className={`mg-panel mg-detail ${styles.detailPanel}`}>
          <div
            className={`${styles.detailHeader} ${memoryActions ? styles.detailHeaderWithMenu : ''}`}
          >
            <div className={styles.detailHeaderActions}>
              <button
                type="button"
                onClick={() => ctrlRef.current?.clearFocus()}
                className={styles.detailClose}
                aria-label={t('memoryPage.graphDetailClose')}
              >
                ×
              </button>
              {!!memoryActions && (
                <MemoryGraphDetailLightActions memory={selectedMemory} actions={memoryActions} />
              )}
            </div>
            <div className={styles.detailCategory} style={{ color: catColor(selected.cat) }}>
              {catLabel(selected.cat)}
            </div>
            <div className={styles.detailTitle}>{selected.name}</div>
            {!!selected.topApp && <div className={styles.detailMeta}>{selected.topApp}</div>}
          </div>
          <div className={styles.detailBody}>
            {!!(selectedMemory.content || selectedMemory.summary) && (
              <p className={styles.detailSummary}>
                {selectedMemory.content || selectedMemory.summary}
              </p>
            )}
            <div className={styles.neighborList}>
              {neighbors.map(({ node: other, edge }) => (
                <button
                  key={edge.id}
                  type="button"
                  onClick={() => ctrlRef.current?.spread(other.id)}
                  className={styles.neighborButton}
                >
                  <span
                    className={styles.neighborDot}
                    style={{ background: catColor(other.cat) }}
                  />
                  <div className={styles.neighborText}>
                    <span className={styles.neighborName}>{other.name}</span>
                    <span className={styles.neighborRelation}>{edge.relationText}</span>
                  </div>
                  <span className={styles.neighborType}>{REL_META[edge.relType].label}</span>
                </button>
              ))}
              {neighbors.isEmpty && (
                <div className={styles.detailHint}>{t('memoryPage.graphNoConnections')}</div>
              )}
            </div>
          </div>
        </div>
      )}
      {renderChatPanel()}
    </div>
  )
}
