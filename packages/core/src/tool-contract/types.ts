import type { z } from 'zod'

import type {
  ToolCapabilitySchema,
  ToolCategoryId,
  ToolEffectDescriptor,
  ToolExposurePolicy,
  ToolPermission,
  ToolSurfaceProfileId,
} from '../types/tool'

export type NonEmptyToolContractList<T = string> = readonly [T, ...T[]]

export type ToolContractRole =
  | 'inspect'
  | 'edit'
  | 'execute'
  | 'control'
  | 'render'
  | 'memory'

export interface ToolContractDescriptionSpec {
  role: ToolContractRole
  summary: string
  suitable: NonEmptyToolContractList
  forbidden: NonEmptyToolContractList
  protocol?: NonEmptyToolContractList
  usage: NonEmptyToolContractList
  examples: NonEmptyToolContractList<Record<string, unknown>>
  notes: NonEmptyToolContractList
}

export interface ToolContractSurface<
  TSurfaceInput extends Record<string, unknown> = Record<string, unknown>,
  TBaseInput extends Record<string, unknown> = Record<string, unknown>,
  TContext = unknown,
> {
  description: string
  schema: z.ZodType<TSurfaceInput>
  normalize?: (input: TSurfaceInput, ctx: TContext) => TBaseInput
}

export type ToolContractExecute<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TContext = unknown,
  TResult = unknown,
> = (input: TInput, ctx: TContext) => Promise<TResult>

export interface ToolContractRuntimeSpec<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TContext = unknown,
  TResult = unknown,
  TPermission extends string = ToolPermission,
> {
  description: string
  schema: z.ZodType<TInput>
  surfaces?: Partial<Record<ToolSurfaceProfileId, ToolContractSurface<any, TInput, TContext>>>
  permissions: TPermission[]
  capabilities?: ToolCapabilitySchema
  exposure?: ToolExposurePolicy
  isAvailable?: (ctx: TContext) => boolean
  isConcurrencySafe?: (input: TInput) => boolean
  resolveToolEffect?: (input: TInput, ctx: TContext) => ToolEffectDescriptor
  execute: ToolContractExecute<TInput, TContext, TResult>
}

export interface DefineToolContractSurfaceInput<
  TSurfaceInput extends Record<string, unknown> = Record<string, unknown>,
  TBaseInput extends Record<string, unknown> = Record<string, unknown>,
  TContext = unknown,
> extends ToolContractDescriptionSpec {
  schema: z.ZodType<TSurfaceInput>
  normalize?: (input: TSurfaceInput, ctx: TContext) => TBaseInput
}

export interface DefineToolRuntimeSpecInput<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TContext = unknown,
  TResult = unknown,
  TPermission extends string = ToolPermission,
> extends ToolContractDescriptionSpec {
  name: string
  category: ToolCategoryId
  schema: z.ZodType<TInput>
  surfaces?: Partial<
    Record<ToolSurfaceProfileId, DefineToolContractSurfaceInput<any, TInput, TContext>>
  >
  permissions: TPermission[]
  capabilities?: ToolCapabilitySchema
  exposure?: ToolExposurePolicy
  isAvailable?: (ctx: TContext) => boolean
  isConcurrencySafe?: (input: TInput) => boolean
  resolveToolEffect?: (input: TInput, ctx: TContext) => ToolEffectDescriptor
  execute: ToolContractExecute<TInput, TContext, TResult>
}

export interface DefineToolContractInput<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TContext = unknown,
> extends ToolContractDescriptionSpec {
  name: string
  category: ToolCategoryId
  schema: z.ZodType<TInput>
  executeSchema?: z.ZodType<TInput>
  surfaces?: Partial<Record<ToolSurfaceProfileId, ToolContractSurface<any, TInput, TContext>>>
  permissions?: ToolPermission[]
  capabilities?: ToolCapabilitySchema
  exposure?: ToolExposurePolicy
  isAvailable?: (ctx: TContext) => boolean
  isConcurrencySafe?: (input: TInput) => boolean
  resolveToolEffect?: (input: TInput, ctx: TContext) => ToolEffectDescriptor
  execute: (input: TInput, ctx: TContext) => Promise<unknown> | unknown
}

export interface ToolContractSpec<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TContext = unknown,
> extends Omit<
    DefineToolContractInput<TInput, TContext>,
    'summary' | 'suitable' | 'forbidden' | 'protocol' | 'usage' | 'examples' | 'notes'
  > {
  descriptionSpec: ToolContractDescriptionSpec
  description: string
  examples: NonEmptyToolContractList<Record<string, unknown>>
}
