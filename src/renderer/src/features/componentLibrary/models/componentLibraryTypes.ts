import type { ReactNode } from 'react'

export type ComponentLibraryLayer = 'UI' | 'Business' | 'Feature' | 'Token' | 'Visual'
export type ComponentLibraryStatus = 'ready' | 'candidate' | 'planned'
export type ComponentLibraryExampleMode = 'fixture' | 'live'

export interface ComponentLibraryExample {
  id: string
  label: string
  node: ReactNode
  code?: string
  /** Live props / state controls — surfaced in the doc chrome as an interactive sandbox. */
  interactive?: boolean
}

export interface ComponentLibraryApiRow {
  name: string
  description: string
  type: string
  defaultValue?: string
  recommended?: string
}

export interface ComponentLibraryRecommendation {
  id: string
  title: string
  description: string
  code: string
  /** Live render paired with {@link code}; keep in sync with the snippet. */
  preview?: ReactNode
}

export interface ComponentLibraryEntry {
  id: string
  name: string
  layer: ComponentLibraryLayer
  status: ComponentLibraryStatus
  domain: string
  source: string
  origin?: string
  /** Optional markdown body loaded from a colocated `?raw` doc module. */
  documentation?: string
  exampleMode?: ComponentLibraryExampleMode
  usage: string
  avoid: string
  /** Business: full-component fixtures shown under recommended usage. UI: shown under general usage. */
  examples: ComponentLibraryExample[]
  /** Optional foundation-style patterns under general usage (e.g. business control + base primitives). */
  generalExamples?: ComponentLibraryExample[]
  recommendations?: ComponentLibraryRecommendation[]
  /** Component names whose generated TypeScript props should populate the API table. */
  apiComponents?: string[]
  api?: ComponentLibraryApiRow[]
}

export interface ComponentLibrarySection {
  id: string
  title: string
  entries: ComponentLibraryEntry[]
}
