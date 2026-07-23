import { first, isEmpty, last } from '@velaros/core'
export interface StructureTreeLayoutNode<TData> {
  id: string
  data: TData
  x: number
  y: number
  children: Array<StructureTreeLayoutNode<TData>>
}

export interface StructureTreeLayoutEdge {
  fromX: number
  fromY: number
  toX: number
  toY: number
}

export interface StructureTreeLayout<TData> {
  roots: Array<StructureTreeLayoutNode<TData>>
  nodes: Array<StructureTreeLayoutNode<TData>>
  edges: StructureTreeLayoutEdge[]
  width: number
  height: number
}

export interface StructureTreeLayoutOptions {
  horizontalSpacing?: number
  verticalSpacing?: number
  padding?: number
  nodeRadius?: number
}

interface LayoutInputNode<TData> {
  id: string
  data: TData
  children: Array<LayoutInputNode<TData>>
}

interface LayoutMeasuredNode<TData> {
  positioned: StructureTreeLayoutNode<TData>
  width: number
}

function flattenNodes<TData>(nodes: Array<StructureTreeLayoutNode<TData>>): Array<StructureTreeLayoutNode<TData>> {
  const flat: Array<StructureTreeLayoutNode<TData>> = []
  const walk = (node: StructureTreeLayoutNode<TData>): void => {
    flat.push(node)
    node.children.forEach(walk)
  }
  nodes.forEach(walk)
  return flat
}

function collectEdges<TData>(nodes: Array<StructureTreeLayoutNode<TData>>): StructureTreeLayoutEdge[] {
  const edges: StructureTreeLayoutEdge[] = []
  const walk = (node: StructureTreeLayoutNode<TData>): void => {
    for (const child of node.children) {
      edges.push({
        fromX: node.x,
        fromY: node.y,
        toX: child.x,
        toY: child.y,
      })
      walk(child)
    }
  }
  nodes.forEach(walk)
  return edges
}

function layoutSubtree<TData>(
  node: LayoutInputNode<TData>,
  depth: number,
  leftX: number,
  horizontalSpacing: number,
  verticalSpacing: number,
  padding: number
): LayoutMeasuredNode<TData> {
  const y = padding + depth * verticalSpacing

  if (isEmpty(node.children)) {
    const x = leftX + horizontalSpacing / 2
    return {
      positioned: { id: node.id, data: node.data, x, y, children: [] },
      width: horizontalSpacing,
    }
  }

  let cursor = leftX
  const positionedChildren: Array<StructureTreeLayoutNode<TData>> = []
  for (const child of node.children) {
    const measured = layoutSubtree(child, depth + 1, cursor, horizontalSpacing, verticalSpacing, padding)
    positionedChildren.push(measured.positioned)
    cursor += measured.width
  }

  const x = (first(positionedChildren)!.x + last(positionedChildren)!.x) / 2
  return {
    positioned: { id: node.id, data: node.data, x, y, children: positionedChildren },
    width: cursor - leftX,
  }
}

export function buildStructureTreeLayout<TData>(
  roots: ReadonlyArray<LayoutInputNode<TData>>,
  options: StructureTreeLayoutOptions = {}
): StructureTreeLayout<TData> {
  const horizontalSpacing = options.horizontalSpacing ?? 34
  const verticalSpacing = options.verticalSpacing ?? 42
  const padding = options.padding ?? 18
  const nodeRadius = options.nodeRadius ?? 7

  let cursor = padding
  const positionedRoots: Array<StructureTreeLayoutNode<TData>> = []
  for (const root of roots) {
    const measured = layoutSubtree(root, 0, cursor, horizontalSpacing, verticalSpacing, padding)
    positionedRoots.push(measured.positioned)
    cursor += measured.width
  }

  const nodes = flattenNodes(positionedRoots)
  const edges = collectEdges(positionedRoots)
  const maxX = nodes.reduce((max, node) => Math.max(max, node.x), padding) + padding + nodeRadius
  const maxY = nodes.reduce((max, node) => Math.max(max, node.y), padding) + padding + nodeRadius

  return {
    roots: positionedRoots,
    nodes,
    edges,
    width: Math.max(maxX, padding * 2 + horizontalSpacing),
    height: Math.max(maxY, padding * 2 + nodeRadius * 2),
  }
}
