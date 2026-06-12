import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { WorkbenchCodeGraphEdge, WorkbenchCodeGraphNode } from '@velaros/core/types'
import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { useTimerScope } from '@hooks/generic'
import {
  buildWorkbenchCodeGraphSimNodes,
  type WorkbenchCodeGraphPosition,
  type WorkbenchCodeGraphSimNode,
} from '@/features/workbench/models/codeGraph/workbenchCodeGraphLayout'

import styles from '@/styles/features/workbench/CodeGraph.module.css'

export interface CodeGraphCanvasProps {
  nodes: WorkbenchCodeGraphNode[]
  edges: WorkbenchCodeGraphEdge[]
  /** local 模式的中心节点 id，会被固定在画布中心。 */
  centerId: Nullable<string>
  onSelectNode?: (node: WorkbenchCodeGraphNode) => void
}

const LANGUAGE_COLORS: Record<string, string> = {
  typescript: '#3178c6',
  javascript: '#e6b800',
  python: '#3776ab',
  go: '#00add8',
  rust: '#dea584',
  java: '#b07219',
  ruby: '#cc342d',
  php: '#777bb4',
  csharp: '#178600',
  cpp: '#5c6bc0',
  c: '#7aa6c2',
  css: '#563d7c',
  json: '#8a8a8a',
  other: '#9aa0a6',
}

function colorForLanguage(language: string): string {
  return LANGUAGE_COLORS[language] ?? LANGUAGE_COLORS.other
}

/**
 * 自写 canvas 力导向图：避免引入第三方图库（规避 native rebuild）。
 * 加载数据后跑一段带降温的模拟得到静态布局，随后只在交互（缩放/平移/悬停）时重绘。
 */
export function CodeGraphCanvas({
  nodes,
  edges,
  centerId,
  onSelectNode,
}: CodeGraphCanvasProps): React.ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const simNodesRef = useRef<Map<string, WorkbenchCodeGraphSimNode>>(new Map())
  const positionCacheRef = useRef<Map<string, WorkbenchCodeGraphPosition>>(new Map())
  const viewRef = useRef({ scale: 1, offsetX: 0, offsetY: 0 })
  const sizeRef = useRef({ width: 1, height: 1, dpr: 1 })
  const animationTimers = useTimerScope('CodeGraphCanvas.animation')
  const animationRef = useRef<Nullable<TimerLease>>(null)
  const alphaRef = useRef(1)
  const hoverRef = useRef<Nullable<string>>(null)
  const dragRef = useRef<Nullable<{ x: number; y: number }>>(null)
  const [hoverNodeId, setHoverNodeId] = useState<Nullable<string>>(null)

  const nodeById = useMemo(() => {
    const map = new Map<string, WorkbenchCodeGraphNode>()
    for (const node of nodes) {
      map.set(node.id, node)
    }
    return map
  }, [nodes])

  const adjacency = useMemo(() => {
    const list: WorkbenchCodeGraphEdge[] = []
    for (const edge of edges) {
      if (nodeById.has(edge.from) && nodeById.has(edge.to) && edge.from !== edge.to) {
        list.push(edge)
      }
    }
    return list
  }, [edges, nodeById])

  const draw = useCallback((): void => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const { width, height, dpr } = sizeRef.current
    const { scale, offsetX, offsetY } = viewRef.current
    const sim = simNodesRef.current

    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.translate(width / 2 + offsetX, height / 2 + offsetY)
    ctx.scale(scale, scale)

    ctx.lineWidth = 1 / scale
    ctx.strokeStyle = 'rgba(140, 150, 170, 0.28)'
    for (const edge of adjacency) {
      const from = sim.get(edge.from)
      const to = sim.get(edge.to)
      if (!from || !to) {
        continue
      }
      const highlighted = hoverRef.current === edge.from || hoverRef.current === edge.to
      ctx.strokeStyle = highlighted ? 'rgba(90, 140, 255, 0.85)' : 'rgba(140, 150, 170, 0.28)'
      ctx.beginPath()
      ctx.moveTo(from.x, from.y)
      ctx.lineTo(to.x, to.y)
      ctx.stroke()
    }

    const showLabels = scale > 0.55
    for (const [id, node] of sim) {
      const meta = nodeById.get(id)
      if (!meta) {
        continue
      }
      const isHover = hoverRef.current === id
      const isCenter = centerId === id
      const radius = Math.max(3, Math.min(10, 3 + Math.sqrt(node.degree) * 1.6))
      ctx.beginPath()
      ctx.arc(node.x, node.y, isHover || isCenter ? radius + 2 : radius, 0, Math.PI * 2)
      ctx.fillStyle = colorForLanguage(meta.language)
      ctx.fill()
      if (isCenter) {
        ctx.lineWidth = 2 / scale
        ctx.strokeStyle = '#ffffff'
        ctx.stroke()
      }

      if (showLabels || isHover || isCenter) {
        ctx.fillStyle = isHover ? '#ffffff' : 'rgba(220, 224, 232, 0.78)'
        ctx.font = `${Math.max(9, 11 / scale)}px ui-sans-serif, system-ui, sans-serif`
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(meta.label, node.x + radius + 3, node.y)
      }
    }

    ctx.restore()
  }, [adjacency, centerId, nodeById])

  const snapshotPositions = useCallback((): void => {
    const next = new Map(positionCacheRef.current)
    for (const [id, node] of simNodesRef.current) {
      next.set(id, {
        x: node.x,
        y: node.y,
        vx: node.vx,
        vy: node.vy,
      })
    }
    positionCacheRef.current = next
  }, [])

  const runSimulation = useCallback(
    (initialAlpha = 1): void => {
      const sim = simNodesRef.current
      const ids = [...sim.keys()]
      const count = ids.length
      if (count === 0) return

      const repulsion = 9000
      const springLength = 70
      const springStrength = 0.02
      const centerGravity = 0.012
      const damping = 0.82

      const step = (): void => {
        const alpha = alphaRef.current
        for (let i = 0; i < count; i++) {
          const a = sim.get(ids[i])
          if (!a) {
            continue
          }
          let fx = -a.x * centerGravity
          let fy = -a.y * centerGravity
          for (let j = 0; j < count; j++) {
            if (i === j) {
              continue
            }
            const b = sim.get(ids[j])
            if (!b) {
              continue
            }
            let dx = a.x - b.x
            let dy = a.y - b.y
            let distSq = dx * dx + dy * dy
            if (distSq < 0.01) {
              dx = (Math.random() - 0.5) * 0.1
              dy = (Math.random() - 0.5) * 0.1
              distSq = dx * dx + dy * dy + 0.01
            }
            const force = repulsion / distSq
            const dist = Math.sqrt(distSq)
            fx += (dx / dist) * force
            fy += (dy / dist) * force
          }
          a.vx = (a.vx + fx * alpha) * damping
          a.vy = (a.vy + fy * alpha) * damping
        }

        for (const edge of adjacency) {
          const from = sim.get(edge.from)
          const to = sim.get(edge.to)
          if (!from || !to) {
            continue
          }
          const dx = to.x - from.x
          const dy = to.y - from.y
          const dist = Math.sqrt(dx * dx + dy * dy) || 0.01
          const force = (dist - springLength) * springStrength
          const fx = (dx / dist) * force * alpha
          const fy = (dy / dist) * force * alpha
          from.vx += fx
          from.vy += fy
          to.vx -= fx
          to.vy -= fy
        }

        for (const id of ids) {
          const node = sim.get(id)
          if (!node) {
            continue
          }
          if (centerId === id) {
            node.x = 0
            node.y = 0
            node.vx = 0
            node.vy = 0
            continue
          }
          node.x += node.vx
          node.y += node.vy
        }

        alphaRef.current = alpha * 0.985
        draw()
        if (alphaRef.current > 0.02) {
          animationRef.current = animationTimers.nextFrame(step)
        } else {
          animationRef.current = null
        }
      }

      if (isPresent(animationRef.current)) {
        animationRef.current.cancel()
      }
      alphaRef.current = initialAlpha
      animationRef.current = animationTimers.nextFrame(step)
    },
    [adjacency, animationTimers, centerId, draw]
  )

  useEffect(() => {
    snapshotPositions()
    const layout = buildWorkbenchCodeGraphSimNodes({
      nodes,
      edges: adjacency,
      centerId,
      previousPositions: positionCacheRef.current,
    })
    simNodesRef.current = layout.nodes
    if (layout.restoredCount === 0) {
      viewRef.current = { scale: 1, offsetX: 0, offsetY: 0 }
    }
    runSimulation(layout.restoredCount > 0 ? 0.45 : 1)

    return () => {
      if (isPresent(animationRef.current)) {
        animationRef.current.cancel()
        animationRef.current = null
      }
    }
  }, [nodes, adjacency, centerId, runSimulation, snapshotPositions])

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    const resize = (): void => {
      const rect = container.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      sizeRef.current = { width: rect.width, height: rect.height, dpr }
      canvas.width = Math.max(1, Math.floor(rect.width * dpr))
      canvas.height = Math.max(1, Math.floor(rect.height * dpr))
      canvas.style.width = `${rect.width}px`
      canvas.style.height = `${rect.height}px`
      draw()
    }

    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(container)
    return () => observer.disconnect()
  }, [draw])

  const toWorld = useCallback((clientX: number, clientY: number): { x: number; y: number } => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    const { width, height } = sizeRef.current
    const { scale, offsetX, offsetY } = viewRef.current
    const px = clientX - rect.left
    const py = clientY - rect.top
    return {
      x: (px - width / 2 - offsetX) / scale,
      y: (py - height / 2 - offsetY) / scale,
    }
  }, [])

  const pickNode = useCallback(
    (clientX: number, clientY: number): Nullable<string> => {
      const world = toWorld(clientX, clientY)
      const sim = simNodesRef.current
      let best: Nullable<string> = null
      let bestDist = 14 / viewRef.current.scale
      for (const [id, node] of sim) {
        const dx = node.x - world.x
        const dy = node.y - world.y
        const dist = Math.sqrt(dx * dx + dy * dy)
        if (dist < bestDist) {
          bestDist = dist
          best = id
        }
      }
      return best
    },
    [toWorld]
  )

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLCanvasElement>): void => {
      event.preventDefault()
      const view = viewRef.current
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
      const nextScale = Math.max(0.15, Math.min(4, view.scale * factor))
      view.scale = nextScale
      draw()
    },
    [draw]
  )

  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLCanvasElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { x: event.clientX, y: event.clientY }
  }, [])

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>): void => {
      const drag = dragRef.current
      if (drag) {
        const view = viewRef.current
        view.offsetX += event.clientX - drag.x
        view.offsetY += event.clientY - drag.y
        dragRef.current = { x: event.clientX, y: event.clientY }
        draw()
        return
      }
      const picked = pickNode(event.clientX, event.clientY)
      if (picked !== hoverRef.current) {
        hoverRef.current = picked
        setHoverNodeId(picked)
        draw()
      }
    },
    [draw, pickNode]
  )

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>): void => {
      const drag = dragRef.current
      dragRef.current = null
      if (drag) {
        const moved = Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y)
        if (moved < 4) {
          const picked = pickNode(event.clientX, event.clientY)
          if (picked) {
            const meta = nodeById.get(picked)
            if (meta) {
              onSelectNode?.(meta)
            }
          }
        }
      }
    },
    [nodeById, onSelectNode, pickNode]
  )

  const hoverMeta = hoverNodeId ? nodeById.get(hoverNodeId) : null

  return (
    <div ref={containerRef} className={styles.canvasWrap}>
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      />
      {hoverMeta ? <div className={styles.tooltip}>{hoverMeta.path}</div> : null}
    </div>
  )
}
