import type { RealTaskCase } from '@velaros-ai/agent-lab/workload'

import { DesktopScenarioDefinitions } from '../scenarios/ScenarioDefinitions'

import { BrowserTaskDefinitions } from './BrowserTaskDefinitions'
import { createDesktopTaskCase, indexTaskDefinitions } from './Definition'
import { ProjectTaskDefinitions } from './ProjectTaskDefinitions'
import {
  SystemMarathonTaskDefinition,
  SystemTaskDefinitions,
} from './SystemTaskDefinitions'

export const DesktopCorpusTaskDefinitions = Object.freeze([
  ...SystemTaskDefinitions,
  ...ProjectTaskDefinitions,
  ...BrowserTaskDefinitions,
])

const DefinitionsById = indexTaskDefinitions([
  ...DesktopCorpusTaskDefinitions,
  SystemMarathonTaskDefinition,
  ...DesktopScenarioDefinitions,
])

export const DesktopCorpusTaskCatalog: readonly RealTaskCase[] = Object.freeze(
  DesktopCorpusTaskDefinitions.map(createDesktopTaskCase)
)

export function getDesktopCorpusTaskDefinition(id: string) {
  const definition = DefinitionsById.get(id)
  if (!definition) throw new Error(`Unknown Desktop corpus task: ${id}`)
  return definition
}
