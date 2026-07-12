import { type RefObject, useEffect, useRef } from 'react'
import * as d3 from 'd3'

import type { MemoryRecord } from '@velaros/core/types'

import { nodeRadius } from './buildGraph'
import { catColor, catLabel, MED_K, REL_META, SUPER, superName, superOf } from './constants'
import {
  nodeLabelFontSize,
  nodeLabelLineHeight,
  nodeLabelMaxLines,
  nodeLabelMaxWidth,
  wrapNodeLabelLines,
} from './memoryGraphNodeLabel'
import { nodeMatchesSearchQuery } from './memoryGraphSearch'
import {
  type MemoryGraphPosition,
  resolveMemoryGraphDensityMode,
  restoreMemoryGraphNodePositions,
  snapshotMemoryGraphNodePositions,
} from './memoryGraphSimulationModel'
import type { GraphEdge, GraphNode, Level, MemoryGraphController, SimLink } from './types'

const HOVER_CLEAR_DELAY_MS = 80

export interface UseMemoryGraphSimulationOptions {
  svgRef: RefObject<SVGSVGElement | null>
  ctrlRef: RefObject<MemoryGraphController | null>
  nodes: GraphNode[]
  edges: GraphEdge[]
  cats: string[]
  lastFrame: number
  hiddenRef: RefObject<Set<string>>
  nodeDensityRef: RefObject<number>
  labelDensityRef: RefObject<number>
  selectedIdRef: RefObject<Nullable<string>>
  memoryByIdRef: RefObject<ReadonlyMap<string, MemoryRecord>>
  setSelectedId: (id: string | null) => void
  setCueText: (text: string) => void
  setLevelState: (level: Level) => void
  setVisibleCount: (count: number) => void
  setLabelVisibleCount: (count: number) => void
}

export function useMemoryGraphSimulation({
  svgRef,
  ctrlRef,
  nodes,
  edges,
  cats,
  lastFrame: LAST,
  hiddenRef,
  nodeDensityRef,
  labelDensityRef,
  selectedIdRef,
  memoryByIdRef,
  setSelectedId,
  setCueText,
  setLevelState,
  setVisibleCount,
  setLabelVisibleCount,
}: UseMemoryGraphSimulationOptions): void {
  const positionCacheRef = useRef<Map<string, MemoryGraphPosition>>(new Map())

  useEffect(() => {
    const svgEl = svgRef.current
    if (!svgEl || nodes.length === 0) return
    const svg = d3.select(svgEl)
    svg.selectAll('*').remove()
    const denseMode = resolveMemoryGraphDensityMode({
      nodeCount: nodes.length,
      edgeCount: edges.length,
      categoryCount: cats.length,
    })
    svg.classed('mg-dense', denseMode)
    let W = svgEl.clientWidth || 800
    let H = svgEl.clientHeight || 560

    const root = svg.append('g')
    const hullG = root.append('g').attr('class', 'mg-hulls')
    const linkG = root.append('g')
    const nodeG = root.append('g')
    // cluster titles render on TOP of nodes so they aren't hidden behind dots
    const hullLabelG = root.append('g')

    const simLinks: SimLink[] = edges.map((e) => ({
      source: e.sourceId,
      target: e.targetId,
      edge: e,
    }))

    const entityNodes = nodes
    const localNodeById = new Map(nodes.map((n) => [n.id, n]))

    // Importance-weighted layered layout (feishu-style): self is the gravitational
    // core; the heaviest category hugs the center with strong cohesion+repulsion,
    // lighter categories are pushed to an outer ring at angles spaced by cluster
    // size so big clusters don't collide. Per-category force weights below.
    let catCenter = new Map<string, { x: number; y: number }>()
    const catCohesion = new Map<string, number>()
    const catCharge = new Map<string, number>()
    function computeCenters() {
      catCenter = new Map()
      catCohesion.clear()
      catCharge.clear()
      const cx = W / 2
      const cy = H / 2
      const R = Math.min(W * 0.32, H * 0.34)
      const stats = cats.map((c) => {
        const ns = entityNodes.filter((n) => n.cat === c)
        const imp = ns.reduce((a, n) => a + (Number.isFinite(n.importance) ? n.importance : 0), 0)
        return { cat: c, count: ns.length, imp }
      })
      const ranked = [...stats].sort((a, b) => b.imp - a.imp)
      if (ranked.length === 1) {
        const only = ranked[0]
        catCenter.set(only.cat, { x: cx, y: cy })
        catCohesion.set(only.cat, 0.075)
        catCharge.set(only.cat, -520)
        return
      }
      const rankOf = new Map(ranked.map((s, i) => [s.cat, i]))
      const maxRank = Math.max(1, ranked.length - 1)
      // angular slots weighted by sqrt(count) so larger clusters get more room
      const totalW = stats.reduce((a, s) => a + Math.sqrt(s.count + 1), 0) || 1
      let acc = 0
      for (const s of ranked) {
        const w = Math.sqrt(s.count + 1)
        const angle = ((acc + w / 2) / totalW) * 2 * Math.PI - Math.PI / 2
        acc += w
        const t = rankOf.get(s.cat)! / maxRank // 0 = most important
        const rr = 0.72 + t * 0.28
        catCenter.set(s.cat, { x: cx + Math.cos(angle) * R * rr, y: cy + Math.sin(angle) * R * rr })
        catCohesion.set(s.cat, 0.11 - t * 0.025)
        catCharge.set(s.cat, -(500 - t * 80))
      }
    }
    computeCenters()
    const centerOf = (n: GraphNode) => catCenter.get(n.cat) ?? { x: W / 2, y: H / 2 }

    const restoredPositionCount = restoreMemoryGraphNodePositions({
      nodes,
      centerOf,
      previousPositions: positionCacheRef.current,
    })

    let curT = LAST
    let curK = MED_K
    let curLevel: Level = 'medium'
    // Counter-scale node/label/line size when zoomed in past K_HOLD so they keep a
    // roughly constant on-screen size (instead of a few huge dots filling the view).
    // Physics radius (collide/links/seeding) stays the base size, so layout is
    // unaffected — only the visual size shrinks.
    const K_HOLD = 1.3
    let sizeFactor = 1
    const vr = (n: GraphNode) => nodeRadius(n) * sizeFactor

    function syncZoomScale(k: number): void {
      curK = k
      sizeFactor = k <= K_HOLD ? 1 : K_HOLD / k
    }
    const linkWidth = (l: SimLink) =>
      l.edge.source === 'semantic' ? 1.4 : Math.min(3, 0.7 + l.edge.weight * 0.5)
    const edgeAlive = (e: GraphEdge) => e.from <= curT + 1e-6
    const adjLive = new Map<string, Set<string>>()
    nodes.forEach((n) => adjLive.set(n.id, new Set()))

    // Per-node force weights. Charge is gated by `shown` (hidden nodes mustn't
    // repel visible ones); cohesion is always on (hidden nodes just park at their
    // center, harmless, and are ready when revealed).
    const chargeStrength = (d: GraphNode) => (!d.shown ? 0 : (catCharge.get(d.cat) ?? -130))
    const cohesionStrength = (d: GraphNode) => (!d.shown ? 0 : (catCohesion.get(d.cat) ?? 0.2))

    // Same-category links pull normally; cross-category links are nearly decorative
    // so a node isn't dragged out of its home cluster by a link to another category
    // (that was the "same cluster split far apart" problem). Self edges: no pull.
    const linkStrength = (l: SimLink) => {
      if (!edgeAlive(l.edge)) return 0
      if (!(l.source as GraphNode).shown || !(l.target as GraphNode).shown) return 0
      const sameCat = (l.source as GraphNode).cat === (l.target as GraphNode).cat
      if (sameCat) return l.edge.source === 'semantic' ? 0.22 : 0.12
      return 0
    }

    const sim = d3
      .forceSimulation<GraphNode>(nodes)
      .force(
        'link',
        d3
          .forceLink<GraphNode, SimLink>(simLinks)
          .id((d) => d.id)
          .distance((l) => ((l.source as GraphNode).cat === (l.target as GraphNode).cat ? 132 : 210))
          .strength(linkStrength)
      )
      .force('charge', d3.forceManyBody<GraphNode>().strength(chargeStrength).theta(1.15))
      // importance-weighted cohesion → heavy categories clump tight near center
      .force('cx', d3.forceX<GraphNode>((d) => centerOf(d).x).strength(cohesionStrength))
      .force('cy', d3.forceY<GraphNode>((d) => centerOf(d).y).strength(cohesionStrength))

    const collideForce = d3
      .forceCollide<GraphNode>((d) => (d.shown ? nodeRadius(d) + 34 : 0))
      .iterations(2)
    sim.force('collide', collideForce)
    sim.velocityDecay(0.68).alphaDecay(0.12).alphaMin(0.001)

    // ---- links ----
    const link = linkG
      .selectAll<SVGPathElement, SimLink>('path')
      .data(simLinks)
      .join('path')
      .attr('class', 'mg-link')
      .attr('stroke', (l) => REL_META[l.edge.relType].color)
      .attr('stroke-dasharray', (l) => REL_META[l.edge.relType].dash || null)
      .attr('stroke-width', (l) => linkWidth(l) * sizeFactor)

    const linkEls = link.nodes() as SVGPathElement[]
    const linkIndicesByNodeId = new Map<string, number[]>()
    for (let i = 0; i < simLinks.length; i++) {
      const edge = simLinks[i].edge
      for (const nodeId of [edge.sourceId, edge.targetId]) {
        const indices = linkIndicesByNodeId.get(nodeId)
        if (indices) indices.push(i)
        else linkIndicesByNodeId.set(nodeId, [i])
      }
    }

    // ---- nodes ----
    const node = nodeG
      .selectAll<SVGGElement, GraphNode>('g')
      .data(nodes)
      .join('g')
      .attr('class', (d) => `mg-node${d.importance >= 20 ? ' hub' : ''}`)
      .call(
        d3
          .drag<SVGGElement, GraphNode>()
          .on('start', (_e, d) => {
            svg.interrupt()
            dragNodeId = d.id
            svg.classed('mg-dragging', true)
            hullG.attr('visibility', 'hidden')
            hullLabelG.attr('visibility', 'hidden')
            sim.stop()
            if (renderRafId) {
              cancelAnimationFrame(renderRafId)
              renderRafId = 0
            }
            d.fx = d.x ?? 0
            d.fy = d.y ?? 0
          })
          .on('drag', (e, d) => {
            d.fx = e.x
            d.fy = e.y
            d.x = e.x
            d.y = e.y
            lastNodePos.set(d.id, { x: e.x, y: e.y })
            setNodeTransform(d.id, e.x, e.y)
            requestPositionLinksForNode(d.id)
          })
          .on('end', (e, d) => {
            dragNodeId = null
            flushPendingDragLinks()
            svg.classed('mg-dragging', false)
            d.fx = null
            d.fy = null
            hullG.attr('visibility', null)
            hullLabelG.attr('visibility', null)
            if (!e.active) sim.alpha(0.22).restart()
            drawHulls(true)
          })
      )
      .on('mouseenter', (_e, d) => {
        cancelHoverClear()
        hover(d)
      })
      .on('mouseleave', () => {
        if (!locked) scheduleHoverClear()
      })
      .on('click', (e, d) => {
        e.stopPropagation()
        focusNode(d.id)
      })

    // opaque backing so links passing behind a node don't bleed through its
    // translucent fill (makes it read as "links sit under the dots")
    node
      .append('circle')
      .attr('class', 'mg-node-bg')
      .attr('r', (d) => vr(d))

    node
      .append('circle')
      .attr('class', 'mg-node-selection-glow')
      .attr('r', (d) => vr(d) + 8)
      .attr('fill', (d) => catColor(d.cat))
      .attr('stroke', 'none')

    node
      .append('circle')
      .attr('class', 'mg-node-body')
      .attr('r', (d) => vr(d))
      .attr('fill', (d) => catColor(d.cat))
      .attr('stroke', 'none')
      .style('color', (d) => catColor(d.cat))
      .style('animation-delay', (_d, i) => `${(i % 9) * 0.55}s`)

    node
      .append('circle')
      .attr('class', 'mg-node-selection-halo')
      .attr('r', (d) => vr(d) + 1.8)
      .attr('fill', 'none')
      .attr('stroke', (d) => catColor(d.cat))
      .attr('stroke-width', 1.25)
      .attr('stroke-linecap', 'round')

    node
      .append('circle')
      .attr('class', 'mg-node-selection-ring')
      .attr('r', (d) => vr(d) + 3)
      .attr('fill', 'none')
      .attr('stroke', (d) => catColor(d.cat))
      .attr('stroke-linecap', 'round')

    node.append('text').attr('class', 'mg-node-label').attr('text-anchor', 'start')

    function paintNodeLabel(nodeEl: SVGGElement, graphNode: GraphNode): void {
      const text = d3.select(nodeEl).select<SVGTextElement>('text.mg-node-label')
      if (!graphNode.shown) {
        text.selectAll('tspan').remove()
        return
      }

      const r = vr(graphNode)
      const fontSize = nodeLabelFontSize(graphNode, sizeFactor)
      const maxWidth = nodeLabelMaxWidth(graphNode, sizeFactor)
      const maxLines = nodeLabelMaxLines(graphNode)
      const lines = wrapNodeLabelLines(graphNode.name, maxWidth, fontSize, maxLines)
      const lineHeight = nodeLabelLineHeight(fontSize)

      text
        .style('font-size', `${fontSize}px`)
        .style('stroke-width', `${Math.max(2, fontSize * 0.22)}px`)

      text
        .selectAll<SVGTSpanElement, string>('tspan')
        .data(lines, (_line, index) => index)
        .join(
          (enter) => enter.append('tspan'),
          (update) => update,
          (exit) => exit.remove()
        )
        .attr('x', r + 8)
        .attr('dy', (_line, index) => (index === 0 ? lineHeight * 0.34 : lineHeight))
        .text((line) => line)
    }

    function updateAllNodeLabels(): void {
      node.each(function updateLabel(this: SVGGElement, graphNode: GraphNode) {
        paintNodeLabel(this, graphNode)
      })
    }

    let dragNodeId: string | null = null
    let renderRafId = 0
    let hullTick = 0
    let lastVisibleCount = -1
    let lastLabelVisibleCount = -1
    let groupsCacheKey = ''
    type HullGroup = { key: string; name: string; color: string; nodes: GraphNode[] }
    let groupsCache: HullGroup[] = []
    const nodeElById = new Map<string, SVGGElement>()
    const lastNodePos = new Map<string, { x: number; y: number }>()
    const lastLinkPos = new Map<number, string>()
    const visibleNodes: GraphNode[] = []
    const visibleLinkIndices: number[] = []
    let dragLinkRafId = 0
    let pendingDragLinkNodeId: Nullable<string> = null

    node.each(function (d) {
      nodeElById.set(d.id, this)
    })

    function setSimulating(active: boolean) {
      svg.classed('mg-simulating', active)
    }

    function syncVisibleSets() {
      visibleNodes.length = 0
      visibleLinkIndices.length = 0
      for (const n of nodes) {
        if (n.shown) visibleNodes.push(n)
      }
      for (let i = 0; i < simLinks.length; i++) {
        const l = simLinks[i]
        const s = l.source as GraphNode
        const t = l.target as GraphNode
        if (s.shown && t.shown && edgeAlive(l.edge)) visibleLinkIndices.push(i)
      }
    }

    function syncSimulationNodes() {
      sim.nodes(nodes.filter((n) => n.shown && n.alive))
    }

    function setNodeTransform(id: string, x: number, y: number) {
      nodeElById.get(id)?.setAttribute('transform', `translate(${x},${y})`)
    }

    function positionLinkAt(index: number): void {
      const el = linkEls[index]
      if (!el || el.style.display === 'none') return
      const l = simLinks[index]
      const s = l.source as GraphNode
      const t = l.target as GraphNode
      if (!s.shown || !t.shown) return
      const sx = s.x ?? 0
      const sy = s.y ?? 0
      const tx = t.x ?? 0
      const ty = t.y ?? 0
      let dx = tx - sx
      let dy = ty - sy
      const dist = Math.hypot(dx, dy) || 1
      dx /= dist
      dy /= dist
      const rs = vr(s) + 1
      const rt = vr(t) + 1
      const x1 = sx + dx * rs
      const y1 = sy + dy * rs
      const x2 = tx - dx * rt
      const y2 = ty - dy * rt
      const sig = `${x1.toFixed(1)},${y1.toFixed(1)},${x2.toFixed(1)},${y2.toFixed(1)}`
      if (lastLinkPos.get(index) === sig) return
      lastLinkPos.set(index, sig)
      const curveSeed = [...l.edge.id].reduce((sum, char) => sum + char.charCodeAt(0), 0)
      const curveDirection = curveSeed % 2 === 0 ? 1 : -1
      const curve = Math.min(34, Math.max(10, dist * 0.13)) * curveDirection
      const middleX = (x1 + x2) / 2 - dy * curve
      const middleY = (y1 + y2) / 2 + dx * curve
      el.setAttribute('d', `M ${x1} ${y1} Q ${middleX} ${middleY} ${x2} ${y2}`)
    }

    function positionLinksForNode(nodeId: string) {
      for (const i of linkIndicesByNodeId.get(nodeId) ?? []) {
        lastLinkPos.delete(i)
        positionLinkAt(i)
      }
    }

    function flushPendingDragLinks(): void {
      const nodeId = pendingDragLinkNodeId
      pendingDragLinkNodeId = null
      if (dragLinkRafId) {
        cancelAnimationFrame(dragLinkRafId)
        dragLinkRafId = 0
      }
      if (nodeId) positionLinksForNode(nodeId)
    }

    function requestPositionLinksForNode(nodeId: string): void {
      pendingDragLinkNodeId = nodeId
      if (dragLinkRafId) return

      dragLinkRafId = requestAnimationFrame(() => {
        dragLinkRafId = 0
        const pendingNodeId = pendingDragLinkNodeId
        pendingDragLinkNodeId = null
        if (pendingNodeId) positionLinksForNode(pendingNodeId)
      })
    }

    function positionVisibleLinks() {
      for (const i of visibleLinkIndices) {
        positionLinkAt(i)
      }
    }

    function positionLinks() {
      lastLinkPos.clear()
      for (let i = 0; i < simLinks.length; i++) {
        positionLinkAt(i)
      }
    }

    function updateVisibleNodeTransforms() {
      for (const n of visibleNodes) {
        const x = n.x ?? 0
        const y = n.y ?? 0
        const prev = lastNodePos.get(n.id)
        if (prev && prev.x === x && prev.y === y) continue
        lastNodePos.set(n.id, { x, y })
        setNodeTransform(n.id, x, y)
      }
    }

    // re-apply the zoom-aware visual size to circles, labels and lines (no physics)
    function nodeBodyFill(graphNode: GraphNode): string {
      return catColor(graphNode.cat)
    }

    function resolveSelectedLinkStroke(link: SimLink, accentColor: string): string {
      const rel = REL_META[link.edge.relType]
      if (link.edge.relType === 'associates' || link.edge.relType === 'uses_tool')
        return accentColor
      return rel.color
    }

    function isSelectedLink(link: SimLink, selectedId: Nullable<string>): boolean {
      if (!selectedId) return false
      const sourceId = (link.source as GraphNode).id
      const targetId = (link.target as GraphNode).id
      return sourceId === selectedId || targetId === selectedId
    }

    function applySelectionHighlight(id: Nullable<string> = selectedIdRef.current): void {
      const selectedNode = id ? localNodeById.get(id) : undefined
      const accentColor = selectedNode ? catColor(selectedNode.cat) : null

      node.classed('self', (d) => !!id && d.id === id)
      node.select('.mg-node-body').attr('fill', (d) => nodeBodyFill(d))
      node.select('.mg-node-selection-glow').attr('fill', (d) => catColor(d.cat))
      node.select('.mg-node-selection-ring').attr('stroke', (d) => catColor(d.cat))
      node.select('.mg-node-selection-halo').attr('stroke', (d) => catColor(d.cat))

      link.classed('is-selected-link', (l) => isSelectedLink(l, id))
      link.attr('stroke-dasharray', (l) => {
        if (isSelectedLink(l, id)) return null
        return REL_META[l.edge.relType].dash || null
      })
      link.attr('stroke-linecap', (l) => (isSelectedLink(l, id) ? 'round' : null))
      link.attr('stroke', (l) => {
        if (isSelectedLink(l, id) && accentColor) return resolveSelectedLinkStroke(l, accentColor)
        return REL_META[l.edge.relType].color
      })
      link.attr('stroke-opacity', (l) => (isSelectedLink(l, id) ? 0.58 : null))
      link.attr('stroke-width', (l) => {
        const base = linkWidth(l) * sizeFactor
        if (isSelectedLink(l, id)) return base * 1.65
        return base
      })
    }

    function applyVisualScale() {
      node.select('.mg-node-bg').attr('r', (n) => vr(n as GraphNode))
      node.select('.mg-node-body').attr('r', (n) => vr(n as GraphNode))
      node.select('.mg-node-selection-glow').attr('r', (n) => vr(n as GraphNode) + 8 * sizeFactor)
      node.select('.mg-node-selection-halo').attr('r', (n) => vr(n as GraphNode) + 1.8 * sizeFactor)
      node.select('.mg-node-selection-ring').attr('r', (n) => vr(n as GraphNode) + 3 * sizeFactor)
      updateAllNodeLabels()
      applySelectionHighlight()
      positionLinks()
    }

    // ---- hulls (CiteSpace blobs) ----
    const PAD = 34
    function groupsFor(lvl: Level): Array<{
      key: string
      name: string
      color: string
      nodes: GraphNode[]
    }> {
      const ok = (n: GraphNode) => n.shown
      let g: Array<{ key: string; name: string; color: string; nodes: GraphNode[] }>
      if (lvl === 'coarse') {
        const keys = [...new Set(entityNodes.map((n) => superOf(n.cat)))]
        g = keys.map((k) => ({
          key: k,
          name: superName(k),
          color: catColor(SUPER[k]?.cats[0] ?? k.replace('solo_', '')),
          nodes: entityNodes.filter((n) => ok(n) && superOf(n.cat) === k),
        }))
      } else if (lvl === 'fine') {
        const keys = [...new Set(entityNodes.map((n) => n.sub))]
        g = keys.map((k) => ({
          key: k,
          name: catLabel(k.split('#')[0]),
          color: catColor(k.split('#')[0]),
          nodes: entityNodes.filter((n) => ok(n) && n.sub === k),
        }))
      } else {
        g = cats.map((c) => ({
          key: c,
          name: catLabel(c),
          color: catColor(c),
          nodes: entityNodes.filter((n) => ok(n) && n.cat === c),
        }))
      }
      return g.filter((x) => x.nodes.length >= 1)
    }
    function hullPath(ns: GraphNode[]): string | null {
      const pts: Array<[number, number]> = []
      ns.forEach((n) => {
        const r = nodeRadius(n) + PAD
        for (let a = 0; a < 6.283; a += Math.PI / 4)
          pts.push([(n.x ?? 0) + Math.cos(a) * r, (n.y ?? 0) + Math.sin(a) * r])
      })
      const h = d3.polygonHull(pts)
      return h ? d3.line().curve(d3.curveCatmullRomClosed.alpha(0.6))(h) : null
    }
    function getHullGroups(): HullGroup[] {
      const key = `${curLevel}|${lastVisibleCount}`
      if (key === groupsCacheKey) return groupsCache
      groupsCache = groupsFor(curLevel)
      groupsCacheKey = key
      return groupsCache
    }

    function drawHullPaths() {
      const groups = getHullGroups()
      hullG
        .selectAll<SVGPathElement, HullGroup>('path.mg-hull')
        .data(groups, (d) => d.key)
        .join(
          (e) => e.append('path').attr('class', 'mg-hull'),
          (u) => u,
          (x) => x.remove()
        )
        .attr('d', (d) => hullPath(d.nodes))
        .attr('fill', (d) => d.color)
        .attr('stroke', (d) => d.color)
    }

    type HullLabelGroup = {
      key: string
      name: string
      color: string
      x: number
      y: number
    }

    function buildDistinctLabelGroups(groups: HullGroup[]): HullLabelGroup[] {
      const byName = new Map<string, HullGroup[]>()
      for (const group of groups) {
        const list = byName.get(group.name) ?? []
        list.push(group)
        byName.set(group.name, list)
      }

      return [...byName.entries()].map(([name, clusterGroups]) => {
        const anchor = clusterGroups.reduce((largest, group) =>
          group.nodes.length > largest.nodes.length ? group : largest
        )
        const allNodes = clusterGroups.flatMap((group) => group.nodes)

        return {
          key: `label:${name}`,
          name,
          color: anchor.color,
          x: (d3.min(allNodes, (node) => node.x ?? 0) ?? 0) - 30,
          y: (d3.min(allNodes, (node) => node.y ?? 0) ?? 0) - 42,
        }
      })
    }

    function drawHullLabels() {
      if (denseMode) {
        hullLabelG.selectAll('*').remove()
        return
      }

      const groups = buildDistinctLabelGroups(getHullGroups())
      const hlScreen = Math.max(12, Math.min(16, 14 / Math.sqrt(curK)))
      const hlFont = hlScreen / curK
      hullLabelG
        .selectAll<SVGTextElement, HullLabelGroup>('text.mg-hl')
        .data(groups, (d) => d.key)
        .join('text')
        .attr('class', 'mg-hl')
        .attr('x', (d) => d.x)
        .attr('y', (d) => d.y)
        .attr('dominant-baseline', 'central')
        .attr('text-anchor', 'start')
        .style('font-size', `${hlFont}px`)
        .style('stroke-width', `${hlFont * 0.12}px`)
        .attr('fill', (d) => d.color)
        .text((d) => d.name)
    }

    function drawHulls(withLabels = true) {
      drawHullPaths()
      if (withLabels) drawHullLabels()
    }

    function renderSimulationFrame() {
      renderRafId = 0
      if (dragNodeId) return

      const alpha = sim.alpha()
      const moving = alpha > 0.05
      setSimulating(moving)
      collideForce.iterations(moving ? 1 : 2)

      updateVisibleNodeTransforms()
      positionVisibleLinks()

      hullTick++
      if (!moving) {
        drawHulls(true)
        setSimulating(false)
        return
      }
      drawHullLabels()
      if (hullTick % 5 === 0) {
        drawHullPaths()
      }
    }

    sim.on('tick', () => {
      if (dragNodeId) return
      if (sim.alpha() < 0.018) {
        setSimulating(false)
        sim.stop()
        updateVisibleNodeTransforms()
        positionVisibleLinks()
        drawHulls(true)
        return
      }
      if (!renderRafId) {
        renderRafId = requestAnimationFrame(renderSimulationFrame)
      }
    })

    // ---- level-of-detail: importance × density slider (zoom does not change node count) ----
    // Only reheat the simulation when the visible set actually changes, and then
    // gently — so showing/hiding nodes nudges the layout instead of reflowing it.
    let lastShownKey = ''
    const pinnedVisible = new Set<string>()
    function refresh(reheat = 0) {
      const labelDensity = Math.max(0.04, Math.min(1, labelDensityRef.current))
      const nodeDensity = Math.max(0.05, Math.min(1, nodeDensityRef.current))
      const cand = entityNodes
        .filter((n) => n.alive && !hiddenRef.current.has(n.cat))
        .sort((a, b) => b.importance - a.importance)
      const keep = cand.length <= 18 ? cand.length : Math.max(8, Math.round(cand.length * nodeDensity))
      const visSet = new Set(cand.slice(0, keep).map((n) => n.id))
      for (const id of pinnedVisible) {
        const pinned = localNodeById.get(id)
        if (pinned?.alive && !hiddenRef.current.has(pinned.cat)) visSet.add(id)
      }
      const labelKeep =
        cand.length <= 18 ? cand.length : Math.max(4, Math.round(cand.length * labelDensity))
      const labelSet = new Set(cand.slice(0, labelKeep).map((n) => n.id))
      for (const id of pinnedVisible) labelSet.add(id)
      const willShow = (n: GraphNode) =>
        n.alive && !hiddenRef.current.has(n.cat) && visSet.has(n.id)

      // Seed nodes transitioning hidden → shown at where they belong: the centroid
      // of their already-visible linked neighbors, blended toward their category's
      // centroid. So a revealed node is born among its connections + cluster instead
      // of flying in from its initial spot. Anchors come from the currently-shown
      // set (n.shown still holds the previous state here).
      const catAnchor = new Map<string, { x: number; y: number; c: number }>()
      for (const n of nodes) {
        if (!n.shown) continue
        const g = catAnchor.get(n.cat) ?? { x: 0, y: 0, c: 0 }
        g.x += n.x ?? 0
        g.y += n.y ?? 0
        g.c++
        catAnchor.set(n.cat, g)
      }
      const catFallback = (cat: string) => {
        const g = catAnchor.get(cat)
        if (g && g.c) return { x: g.x / g.c, y: g.y / g.c }
        return catCenter.get(cat) ?? { x: W / 2, y: H / 2 }
      }
      for (const n of nodes) {
        if (n.shown || !willShow(n)) continue
        const neigh = [...(adjLive.get(n.id) ?? [])]
          .map((id) => localNodeById.get(id))
          .filter((m): m is GraphNode => !!m && m.shown)
        let px: number
        let py: number
        if (neigh.length) {
          const nx = neigh.reduce((a, m) => a + (m.x ?? 0), 0) / neigh.length
          const ny = neigh.reduce((a, m) => a + (m.y ?? 0), 0) / neigh.length
          const cc = catFallback(n.cat)
          px = nx * 0.6 + cc.x * 0.4
          py = ny * 0.6 + cc.y * 0.4
        } else {
          const cc = catFallback(n.cat)
          px = cc.x
          py = cc.y
        }
        n.x = px + (Math.random() - 0.5) * 14
        n.y = py + (Math.random() - 0.5) * 14
        n.vx = 0
        n.vy = 0
      }

      nodes.forEach((n) => {
        n.shown = willShow(n)
        n.labelShown = n.shown && labelSet.has(n.id)
      })
      node
        .style('display', (n) => (n.shown ? null : 'none'))
        .classed('mg-node-labeled', (n) => n.labelShown)
      link.style('display', (l) =>
        edgeAlive(l.edge) && (l.source as GraphNode).shown && (l.target as GraphNode).shown
          ? null
          : 'none'
      )
      groupsCacheKey = ''
      lastNodePos.clear()
      lastLinkPos.clear()
      syncVisibleSets()
      syncSimulationNodes()
      updateAllNodeLabels()
      applyVisualScale()
      ;(sim.force('charge') as d3.ForceManyBody<GraphNode>).strength(chargeStrength)
      ;(sim.force('cx') as d3.ForceX<GraphNode>).strength(cohesionStrength)
      ;(sim.force('cy') as d3.ForceY<GraphNode>).strength(cohesionStrength)
      ;(sim.force('link') as d3.ForceLink<GraphNode, SimLink>).strength(linkStrength)
      const shownCount = nodes.reduce((a, n) => a + (n.shown ? 1 : 0), 0)
      const labeledCount = nodes.reduce((a, n) => a + (n.labelShown ? 1 : 0), 0)
      if (shownCount !== lastVisibleCount) {
        lastVisibleCount = shownCount
        setVisibleCount(shownCount)
      }
      if (labeledCount !== lastLabelVisibleCount) {
        lastLabelVisibleCount = labeledCount
        setLabelVisibleCount(labeledCount)
      }
      drawHulls()
      applySelectionHighlight()
      const key = `${keep}|${labelKeep}|${shownCount}|${labeledCount}|${selectedIdRef.current ?? ''}|${[...hiddenRef.current].sort().join(',')}`
      const changed = key !== lastShownKey
      lastShownKey = key
      if (reheat > 0 && changed) sim.alpha(Math.max(sim.alpha(), reheat)).restart()
    }

    // ---- zoom + semantic level ----
    let zoomLodTimer: ReturnType<typeof setTimeout> | null = null
    let zoomVisualRaf = 0
    let pendingZoomK = curK

    function syncHullLabelFont(k: number): void {
      const hlScreen = Math.max(12, Math.min(16, 14 / Math.sqrt(k)))
      const hlFont = hlScreen / k
      hullLabelG
        .selectAll<SVGTextElement, unknown>('text.mg-hl')
        .style('font-size', `${hlFont}px`)
        .style('stroke-width', `${hlFont * 0.12}px`)
    }

    function syncZoomVisuals(): void {
      zoomVisualRaf = 0
      const k = pendingZoomK
      const prevFactor = sizeFactor
      syncZoomScale(k)
      syncHullLabelFont(k)
      if (sizeFactor !== prevFactor || sizeFactor !== 1) {
        applyVisualScale()
      }
    }

    function scheduleZoomVisuals(): void {
      if (!zoomVisualRaf) {
        zoomVisualRaf = requestAnimationFrame(syncZoomVisuals)
      }
    }

    function finishZoomLod(): void {
      if (zoomVisualRaf) {
        cancelAnimationFrame(zoomVisualRaf)
        zoomVisualRaf = 0
        syncZoomVisuals()
      }
      zoomLodTimer = null
      svg.classed('mg-zooming', false)
      const lvl: Level = pendingZoomK < 0.75 ? 'coarse' : pendingZoomK > 1.7 ? 'fine' : 'medium'
      const levelChanged = lvl !== curLevel
      if (levelChanged) {
        curLevel = lvl
        setLevelState(lvl)
        groupsCacheKey = ''
        refresh(0.14)
      }
    }

    function scheduleZoomLodRefresh(): void {
      if (zoomLodTimer) clearTimeout(zoomLodTimer)
      zoomLodTimer = setTimeout(finishZoomLod, 180)
    }

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.35, 3])
      .on('zoom', (e) => {
        root.attr('transform', e.transform.toString())
        pendingZoomK = e.transform.k
        svg.classed('mg-zooming', true)
        scheduleZoomVisuals()
        scheduleZoomLodRefresh()
      })
    svg.call(zoom).on('dblclick.zoom', null)

    // ---- focus / spread interactions ----
    let locked = false
    let hoverClearTimer: ReturnType<typeof setTimeout> | null = null

    function cancelHoverClear(): void {
      if (!hoverClearTimer) return
      clearTimeout(hoverClearTimer)
      hoverClearTimer = null
    }

    function scheduleHoverClear(): void {
      cancelHoverClear()
      hoverClearTimer = setTimeout(() => {
        hoverClearTimer = null
        if (!locked) clearFocus()
      }, HOVER_CLEAR_DELAY_MS)
    }

    function setFocus(ids: string[]) {
      const s = new Set(ids)
      svg.classed('mg-focus', true)
      node.classed('is-active', (d) => s.has(d.id)).classed('is-far', false)
      link
        .classed(
          'is-active',
          (l) => s.has((l.source as GraphNode).id) && s.has((l.target as GraphNode).id)
        )
        .classed('is-far', false)
    }
    function resetCueFocus(): void {
      locked = false
      svg.classed('mg-focus', false)
      node
        .classed('is-active', false)
        .classed('is-far', false)
        .classed('pulse', false)
        .style('transition-delay', null)
      link.classed('is-active', false).classed('is-far', false)
    }

    function clearFocus() {
      cancelHoverClear()
      pinnedVisible.clear()
      resetCueFocus()
      applySelectionHighlight(null)
      setSelectedId(null)
      setCueText('')
      refresh(0)
    }
    function hover(d: GraphNode) {
      cancelHoverClear()
      if (locked || !d.shown) return
      setFocus([d.id, ...(adjLive.get(d.id) ?? [])])
    }
    function doSpread(id: string, options?: { keepCue?: boolean }) {
      cancelHoverClear()
      const start = nodes.find((n) => n.id === id)
      if (!start || !start.shown) return
      locked = true
      if (!options?.keepCue) setCueText('')
      const hop: Record<string, number> = { [id]: 0 }
      const q = [id]
      while (q.length) {
        const c = q.shift()!
        if (hop[c] >= 2) continue
        adjLive.get(c)?.forEach((nb) => {
          if (hop[nb] === undefined && localNodeById.get(nb)?.shown) {
            hop[nb] = hop[c] + 1
            q.push(nb)
          }
        })
      }
      const s = new Set(Object.keys(hop))
      const near = new Set(Object.keys(hop).filter((k) => hop[k] <= 1))
      nodes.forEach((n) => {
        if (near.has(n.id) && n.shown) n.labelShown = true
      })
      node.classed('mg-node-labeled', (n) => n.labelShown)
      updateAllNodeLabels()
      svg.classed('mg-focus', true)
      node
        .classed('is-active', (n) => near.has(n.id))
        .classed('is-far', (n) => s.has(n.id) && !near.has(n.id))
        .style('transition-delay', (n) => (s.has(n.id) ? `${hop[n.id] * 0.16}s` : null))
      applySelectionHighlight(id)
      link
        .classed('is-active', (l) => {
          const a = (l.source as GraphNode).id
          const b = (l.target as GraphNode).id
          return near.has(a) && near.has(b) && edgeAlive(l.edge)
        })
        .classed('is-far', (l) => {
          const a = (l.source as GraphNode).id
          const b = (l.target as GraphNode).id
          return s.has(a) && s.has(b) && !(near.has(a) && near.has(b)) && edgeAlive(l.edge)
        })
      setSelectedId(id)
    }
    function doCue(qstr: string) {
      cancelHoverClear()
      const q = qstr.trim().toLowerCase()
      if (!q) {
        resetCueFocus()
        return
      }
      const matched = nodes.filter(
        (n) => n.shown && nodeMatchesSearchQuery(n, memoryByIdRef.current.get(n.id), q)
      )
      if (!matched.length) {
        svg.classed('mg-focus', true)
        node.classed('is-active', false).classed('is-far', false)
        link.classed('is-active', false).classed('is-far', false)
        return
      }
      locked = true
      const ids = new Set<string>()
      matched.forEach((m) => {
        ids.add(m.id)
        adjLive.get(m.id)?.forEach((x) => ids.add(x))
      })
      svg.classed('mg-focus', true)
      node
        .classed('is-active', (n) => ids.has(n.id))
        .classed('is-far', false)
        .classed('pulse', (n) => matched.includes(n))
      link
        .classed(
          'is-active',
          (l) =>
            ids.has((l.source as GraphNode).id) &&
            ids.has((l.target as GraphNode).id) &&
            edgeAlive(l.edge)
        )
        .classed('is-far', false)
      setSelectedId(null)
    }

    function focusNode(id: string) {
      const target = localNodeById.get(id)
      if (!target?.alive) return

      pinnedVisible.add(id)
      refresh(0.14)

      const x = target.x ?? 0
      const y = target.y ?? 0
      const current = d3.zoomTransform(svg.node()!)
      const k = Math.max(current.k, MED_K)
      const drawerSafeCenterX = W / 2 - Math.min(164, W * 0.18)
      const transform = d3.zoomIdentity
        .translate(drawerSafeCenterX - k * x, H / 2 - k * y)
        .scale(k)

      svg.transition().duration(520).call(zoom.transform, transform)
      doSpread(id, { keepCue: true })
    }

    svg.on('click', () => clearFocus())

    function recallAt(n: GraphNode, t: number) {
      if (t < n.birth) return 0
      const p = Math.min(1, (t - n.birth) / Math.max(0.6, LAST - n.birth))
      const eased = p * p * (3 - 2 * p)
      return Math.max(1, Math.round(n.recall * eased))
    }

    function applyTime(t: number) {
      curT = t
      nodes.forEach((n) => {
        n.alive = t >= n.birth - 1e-3
        n.curRecall = recallAt(n, t)
      })
      adjLive.forEach((s) => s.clear())
      edges.forEach((e) => {
        if (edgeAlive(e)) {
          adjLive.get(e.sourceId)?.add(e.targetId)
          adjLive.get(e.targetId)?.add(e.sourceId)
        }
      })
      // gentle, gated reheat — node growth/appearance settles without a big reflow
      refresh(0.22)
    }

    // expose controller
    ctrlRef.current = {
      applyTime,
      zoomToLevel: (l) => {
        const k = l === 'coarse' ? 0.6 : l === 'fine' ? 2.2 : MED_K
        svg.transition().duration(650).call(zoom.scaleTo, k)
      },
      spread: doSpread,
      focusNode,
      cue: doCue,
      refresh,
      reseed: () => {
        positionCacheRef.current.clear()
        clearFocus()
        lastNodePos.clear()
        lastLinkPos.clear()
        groupsCacheKey = ''
        nodes.forEach((n) => {
          const c = centerOf(n)
          n.fx = null
          n.fy = null
          n.x = c.x + (Math.random() - 0.5) * 80
          n.y = c.y + (Math.random() - 0.5) * 80
        })
        sim.alpha(1).restart()
      },
      clearFocus,
    }

    applyTime(LAST)
    syncVisibleSets()
    syncSimulationNodes()
    sim.alpha(restoredPositionCount > 0 ? 0.24 : 0.42).restart()

    const onResize = () => {
      W = svgEl.clientWidth || W
      H = svgEl.clientHeight || H
      computeCenters()
      groupsCacheKey = ''
      sim.alpha(0.4).restart()
    }
    window.addEventListener('resize', onResize)

    return () => {
      window.removeEventListener('resize', onResize)
      positionCacheRef.current = snapshotMemoryGraphNodePositions(nodes)
      svg.classed('mg-dense', false)
      if (renderRafId) cancelAnimationFrame(renderRafId)
      if (dragLinkRafId) cancelAnimationFrame(dragLinkRafId)
      if (zoomVisualRaf) cancelAnimationFrame(zoomVisualRaf)
      if (zoomLodTimer) clearTimeout(zoomLodTimer)
      if (hoverClearTimer) clearTimeout(hoverClearTimer)
      sim.stop()
      ctrlRef.current = null
    }
  }, [nodes, edges, cats, LAST])
}
