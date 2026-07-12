import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowClockwiseIcon,
  CaretDownIcon,
  MagnifyingGlassIcon,
  SlidersHorizontalIcon,
  XIcon,
} from '@phosphor-icons/react'

import type { MemoryRecord } from '@velaros/core/types'

import { useTimerScope } from '@hooks/generic'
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
import { MemoryGraphTimeline } from './MemoryGraphTimeline'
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
type MemoryGraphView = 'relation' | 'timeline'

function frameLabel(frame: string): string {
  const [, month = frame] = frame.split('-')
  return `${+month}月`
}

function frameYear(frame: string): string {
  return frame.split('-')[0] ?? ''
}

function formatMemoryDate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—'
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(timestamp))
}

export function MemoryGraph({
  memories,
  loading = false,
  memoryActions,
  onGraphDataChanged,
  onRefresh,
}: MemoryGraphProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('MemoryGraph')
  const svgRef = useRef<SVGSVGElement>(null)
  const ctrlRef = useRef<Nullable<MemoryGraphController>>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchRootRef = useRef<HTMLDivElement>(null)
  const settingsRootRef = useRef<HTMLDivElement>(null)

  const [, setLevelState] = useState<Level>('medium')
  const [view, setView] = useState<MemoryGraphView>('relation')
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [cueText, setCueText] = useState('')
  const [searchExpanded, setSearchExpanded] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [nodeDensity, setNodeDensity] = useState(0.72)
  const [labelDensity, setLabelDensity] = useState(0.72)
  const [visibleCount, setVisibleCount] = useState(0)
  const [labelVisibleCount, setLabelVisibleCount] = useState(0)
  const [timeFrame, setTimeFrame] = useState(0)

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
    if (!selectedId) setDrawerOpen(false)
  }, [selectedId])

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) return
      if (!searchRootRef.current?.contains(event.target) && cueText.isEmpty)
        setSearchExpanded(false)
      if (!settingsRootRef.current?.contains(event.target)) setSettingsOpen(false)
    }

    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [cueText])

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

  useEffect(() => {
    setTimeFrame(lastFrame)
  }, [lastFrame])

  useEffect(() => {
    if (view !== 'relation') return
    const frame = timers.nextFrame(() => ctrlRef.current?.refresh(0.08), {
      label: 'memoryGraph.relationView.refresh',
    })
    return () => {
      frame.cancel()
    }
  }, [timers, view])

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
      setDrawerOpen(!!id)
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

  const selected = selectedId ? toNullable(nodeById.get(selectedId)) : null
  const selectedMemory = selected ? toNullable(memoryById.get(selected.id)) : null

  const neighbors = useMemo(() => {
    if (!selected) return [] as Array<{ node: GraphNode; edge: GraphEdge }>

    const output: Array<{ node: GraphNode; edge: GraphEdge }> = []
    const neighborIds = aliveAdj.get(selected.id) ?? new Set()

    for (const edge of edges) {
      if (edge.from > timeFrame + 1e-6) continue

      let otherId: Nullable<string> = null
      if (edge.sourceId === selected.id) otherId = edge.targetId
      else if (edge.targetId === selected.id) otherId = edge.sourceId

      if (!otherId || !neighborIds.has(otherId)) continue

      const other = nodeById.get(otherId)
      if (other) output.push({ node: other, edge })
    }

    return output.sort((left, right) => right.edge.weight - left.edge.weight)
  }, [aliveAdj, edges, nodeById, selected, timeFrame])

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

  const visibleSearchItems = searchQuery ? searchResults : topNodes

  const onSelectNode = useCallback(
    (nodeId: string) => {
      setSelectedId(nodeId)
      setDrawerOpen(true)
      if (view === 'relation') ctrlRef.current?.focusNode(nodeId)
    },
    [view]
  )

  const openSearch = useCallback(() => {
    setSearchExpanded(true)
    timers.nextFrame(() => searchInputRef.current?.focus(), {
      label: 'memoryGraph.search.focus',
    })
  }, [timers])

  const setActiveTimeFrame = useCallback((frame: number) => {
    setTimeFrame(frame)
    ctrlRef.current?.applyTime(frame)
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

  const renderHeader = (): ReactElement => (
    <header className={styles.graphHeader}>
      <div className={styles.headerLeft}>
        <h1 className={styles.pageTitle}>{t('common.memory')}</h1>
        <div ref={searchRootRef} className={styles.headerSearchRoot}>
          <button
            type="button"
            className={styles.headerIconButton}
            onClick={openSearch}
            aria-label={t('memoryPage.graphSearchLabel')}
            title={t('memoryPage.graphSearchLabel')}
          >
            <MagnifyingGlassIcon size={16} />
          </button>
          <div
            className={`${styles.headerSearchField} ${
              searchExpanded ? styles.headerSearchFieldExpanded : ''
            }`}
          >
            <input
              ref={searchInputRef}
              value={cueText}
              onChange={(event) => onCue(event.target.value)}
              placeholder={t('memoryPage.graphSearchPlaceholder')}
              className={styles.headerSearchInput}
              tabIndex={searchExpanded ? 0 : -1}
            />
            {(searchExpanded || !!cueText) && (
              <button
                type="button"
                onClick={() => {
                  onCue('')
                  setSearchExpanded(false)
                }}
                className={styles.headerSearchClose}
                aria-label={t('memoryPage.graphSearchClear')}
              >
                <XIcon size={12} />
              </button>
            )}
          </div>
          {searchExpanded && (
            <div className={styles.headerSearchResults}>
              {searchQuery && searchResults.isEmpty ? (
                <div className={styles.searchResultsEmpty}>
                  {t('memoryPage.graphSearchNoResults')}
                </div>
              ) : (
                visibleSearchItems.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    className={`${styles.searchResultItem} ${
                      selectedId === node.id ? styles.searchResultItemActive : ''
                    }`}
                    onClick={() => {
                      onSelectNode(node.id)
                      setSearchExpanded(false)
                    }}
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
          )}
        </div>
      </div>

      <div ref={settingsRootRef} className={styles.toolbarRight}>
        <div className={styles.viewSwitch} aria-label={t('memoryPage.graphViewLabel')}>
          <button
            type="button"
            className={`${styles.viewSwitchButton} ${
              view === 'relation' ? styles.viewSwitchButtonActive : ''
            }`}
            onClick={() => setView('relation')}
          >
            {t('memoryPage.graphViewRelation')}
          </button>
          <button
            type="button"
            className={`${styles.viewSwitchButton} ${
              view === 'timeline' ? styles.viewSwitchButtonActive : ''
            }`}
            onClick={() => setView('timeline')}
          >
            {t('memoryPage.graphViewTimeline')}
          </button>
        </div>
        <button
          type="button"
          className={`${styles.headerIconButton} ${settingsOpen ? styles.headerIconButtonActive : ''}`}
          onClick={() => setSettingsOpen((open) => !open)}
          aria-label={t('memoryPage.graphDisplaySettings')}
          title={t('memoryPage.graphDisplaySettings')}
        >
          <SlidersHorizontalIcon size={17} />
        </button>

        {settingsOpen && (
          <div
            className={`${styles.settingsPopover} ${
              drawerOpen ? styles.settingsPopoverWithDrawer : ''
            }`}
          >
            <div className={styles.settingsStaticRow}>
              <span>{t('memoryPage.graphTimeRange')}</span>
              <span className={styles.settingsStaticValue}>
                {t('memoryPage.graphTimeRangeSixMonths')}
                <CaretDownIcon size={11} />
              </span>
            </div>
            <div className={styles.settingsDensityRow}>
              <div className={styles.densityHeader}>
                <span className={styles.controlLabel}>
                  {t('memoryPage.graphNodeDensityLabel')}
                </span>
                <span className={styles.densityCount}>{visibleCount}</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.01}
                value={nodeDensity}
                onChange={(event) => setNodeDensity(+event.target.value)}
                className={`mg-range ${styles.densitySlider}`}
                aria-label={t('memoryPage.graphNodeDensityLabel')}
              />
            </div>
            <div className={styles.settingsDensityRow}>
              <div className={styles.densityHeader}>
                <span className={styles.controlLabel}>
                  {t('memoryPage.graphLabelDensityLabel')}
                </span>
                <span className={styles.densityCount}>{labelVisibleCount}</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.01}
                value={labelDensity}
                onChange={(event) => setLabelDensity(+event.target.value)}
                className={`mg-range ${styles.densitySlider}`}
                aria-label={t('memoryPage.graphLabelDensityLabel')}
              />
            </div>
            <div className={styles.settingsLegend}>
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
            <div className={styles.settingsFooter}>
              {vectorPending && (
                <span className={styles.vectorPendingHint}>
                  {t('memoryPage.graphVectorPending')}
                </span>
              )}
              {onRefresh && (
                <button
                  type="button"
                  className={styles.settingsRefreshButton}
                  onClick={onRefresh}
                  disabled={loading}
                >
                  <ArrowClockwiseIcon size={14} />
                  {t('common.refresh')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  )

  const renderTimelineScrubber = (): ReactElement => (
    <div className={styles.timelineScrubber}>
      <div className={styles.timelineScrubberTrack} />
      {frames.map((frame, index) => (
        <button
          key={frame}
          type="button"
          className={`${styles.timelineScrubberStep} ${
            index === timeFrame ? styles.timelineScrubberStepActive : ''
          }`}
          style={{ left: `${frames.length <= 1 ? 50 : (index / (frames.length - 1)) * 100}%` }}
          onClick={() => setActiveTimeFrame(index)}
          aria-label={frame}
        >
          <span className={styles.timelineScrubberLabel}>
            <span>{frameLabel(frame)}</span>
            <small>{frameYear(frame)}</small>
          </span>
          <span className={styles.timelineScrubberDot} />
        </button>
      ))}
      <span className={styles.timelineToday}>
        {t('memoryPage.graphToday')} ·{' '}
        {new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date())}
      </span>
    </div>
  )

  const graphReady = !loading && !memories.isEmpty && !nodes.isEmpty

  return (
    <div className={styles.root}>
      <MemoryGraphStyles />
      {renderHeader()}

      {graphReady && (
        <>
          <svg
            ref={svgRef}
            className={`mg-svg ${styles.svg} ${
              view === 'relation' ? styles.graphSurfaceVisible : styles.graphSurfaceHidden
            }`}
          />
          {view === 'timeline' && (
            <MemoryGraphTimeline
              nodes={nodes}
              edges={edges}
              frames={frames}
              hidden={hidden}
              frameLimit={timeFrame}
              nodeDensity={nodeDensity}
              labelDensity={labelDensity}
              selectedId={selectedId}
              onSelect={onSelectNode}
            />
          )}
          {renderTimelineScrubber()}
        </>
      )}

      {loading && renderGraphState(t('memoryPage.graphLoading'), 'loading')}
      {!loading && memories.isEmpty && renderGraphState(t('memoryPage.graphEmpty'), 'empty')}
      {!loading && !memories.isEmpty && nodes.isEmpty &&
        renderGraphState(t('memoryPage.graphInsufficient'), 'empty')}

      {!!(selected && selectedMemory) && (
        <aside
          className={`${styles.detailPanel} ${
            drawerOpen ? styles.detailPanelOpen : styles.detailPanelClosed
          }`}
          aria-hidden={!drawerOpen}
        >
          <div
            className={`${styles.detailHeader} ${memoryActions ? styles.detailHeaderWithMenu : ''}`}
          >
            <div className={styles.detailHeaderActions}>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false)
                  ctrlRef.current?.clearFocus()
                }}
                className={styles.detailClose}
                aria-label={t('memoryPage.graphDetailClose')}
              >
                <XIcon size={15} />
              </button>
              {!!memoryActions && (
                <MemoryGraphDetailLightActions memory={selectedMemory} actions={memoryActions} />
              )}
            </div>
            <div className={styles.detailTitleRow}>
              <span
                className={styles.detailTitleDot}
                style={{ background: catColor(selected.cat) }}
              />
              <div className={styles.detailTitle}>{selected.name}</div>
            </div>
            <div className={styles.detailCategory} style={{ color: catColor(selected.cat) }}>
              {catLabel(selected.cat)}
            </div>
          </div>
          <div className={styles.detailBody}>
            {!!(selectedMemory.content || selectedMemory.summary) && (
              <section className={styles.detailSection}>
                <div className={styles.detailSectionTitle}>{t('memoryPage.graphSummary')}</div>
                <p className={styles.detailSummary}>
                  {selectedMemory.summary || selectedMemory.content}
                </p>
              </section>
            )}
            <section className={styles.detailMetaGrid}>
              <div>
                <span>{t('memoryPage.graphCreatedAt')}</span>
                <strong>{formatMemoryDate(selectedMemory.createdAt)}</strong>
              </div>
              <div>
                <span>{t('memoryPage.graphSource')}</span>
                <strong>{selected.topApp || selectedMemory.source || '—'}</strong>
              </div>
            </section>
            <section className={styles.detailSection}>
              <div className={styles.detailSectionTitle}>
                {t('memoryPage.graphConnectionsLabel', { count: neighbors.length })}
              </div>
              <div className={styles.neighborList}>
                {neighbors.slice(0, 8).map(({ node: other, edge }) => (
                  <button
                    key={edge.id}
                    type="button"
                    onClick={() => onSelectNode(other.id)}
                    className={styles.neighborButton}
                  >
                    <span
                      className={styles.neighborDot}
                      style={{ background: catColor(other.cat) }}
                    />
                    <span className={styles.neighborText}>
                      <span className={styles.neighborName}>{other.name}</span>
                      <span className={styles.neighborRelation}>{edge.relationText}</span>
                    </span>
                    <span className={styles.neighborType}>{REL_META[edge.relType].label}</span>
                  </button>
                ))}
                {neighbors.isEmpty && (
                  <div className={styles.detailHint}>
                    {t('memoryPage.graphNoConnections')}
                  </div>
                )}
              </div>
            </section>
          </div>
        </aside>
      )}

      {renderChatPanel()}
    </div>
  )
}
