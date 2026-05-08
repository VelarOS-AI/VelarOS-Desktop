import type { ReactNode } from 'react'

export type ComponentLibraryLayer = 'UI' | 'Business' | 'Feature' | 'Token' | 'Visual'
export type ComponentLibraryStatus = 'ready' | 'candidate' | 'planned'
export type ComponentLibraryExampleMode = 'fixture' | 'live'

export interface ComponentLibraryExample {
  id: string
  label: string
  node: ReactNode
  code?: string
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
}

export interface ComponentLibraryEntry {
  id: string
  name: string
  layer: ComponentLibraryLayer
  status: ComponentLibraryStatus
  domain: string
  source: string
  origin?: string
  exampleMode?: ComponentLibraryExampleMode
  usage: string
  avoid: string
  examples: ComponentLibraryExample[]
  recommendations?: ComponentLibraryRecommendation[]
  api?: ComponentLibraryApiRow[]
}

export interface ComponentLibrarySection {
  id: string
  title: string
  entries: ComponentLibraryEntry[]
}
