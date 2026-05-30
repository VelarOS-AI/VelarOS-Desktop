import { isObject } from '../typeGuards'
import { structureToolDescriptionForModel } from '../utils/ToolDescription'

import {
  DefaultToolContractExampleRegistry,
  renderToolExampleInputs,
  type ToolContractExampleRegistry,
} from './examples'
import type {
  DefineToolContractInput,
  ToolContractDescriptionSpec,
  ToolContractSpec,
} from './types'

function buildToolContractDescription(
  name: string,
  categoryId: DefineToolContractInput['category'],
  spec: ToolContractDescriptionSpec,
  examples: ToolContractExampleRegistry = DefaultToolContractExampleRegistry
): string {
  examples.set(name, spec.examples)
  return structureToolDescriptionForModel({
    categoryId,
    description: spec.summary,
    suitable: spec.suitable,
    forbidden: spec.forbidden,
    protocol: spec.protocol,
    usage: spec.usage,
    examples: renderToolExampleInputs(spec.examples),
    notes: spec.notes,
  })
}

function defineToolContract<
  TInput extends Record<string, unknown>,
  TContext = unknown,
>(
  input: DefineToolContractInput<TInput, TContext>,
  examples: ToolContractExampleRegistry = DefaultToolContractExampleRegistry
): ToolContractSpec<TInput, TContext> {
  const descriptionSpec: ToolContractDescriptionSpec = {
    role: input.role,
    summary: input.summary,
    suitable: input.suitable,
    forbidden: input.forbidden,
    protocol: input.protocol,
    usage: input.usage,
    examples: input.examples,
    notes: input.notes,
  }
  return {
    name: input.name,
    category: input.category,
    role: input.role,
    descriptionSpec,
    description: buildToolContractDescription(input.name, input.category, descriptionSpec, examples),
    examples: input.examples,
    schema: input.schema,
    executeSchema: input.executeSchema,
    surfaces: input.surfaces,
    permissions: input.permissions ?? [],
    capabilities: input.capabilities,
    exposure: input.exposure,
    isAvailable: input.isAvailable,
    isConcurrencySafe: input.isConcurrencySafe,
    resolveToolEffect: input.resolveToolEffect,
    execute: input.execute,
  }
}

function isToolContractSpec(value: unknown): value is ToolContractSpec<Record<string, unknown>, unknown> {
  return (
    isObject(value) &&
    'name' in value &&
    'category' in value &&
    'role' in value &&
    'description' in value &&
    'schema' in value &&
    'execute' in value
  )
}

export { buildToolContractDescription, defineToolContract, isToolContractSpec }
