import { Bool, DataType, Field, Schema } from 'apache-arrow'

type ScalarIndexKind = 'btree' | 'bitmap'

interface ScalarIndexDescriptor {
  name: string
  indexType: string
  columns: string[]
}

function hasBooleanArchivedField(schema: Schema): boolean {
  const archivedField = schema.fields.find((field) => field.name === 'archived')
  return !!archivedField && DataType.isBool(archivedField.type)
}

function buildBooleanArchivedSchema(schema: Schema): Schema {
  return new Schema(
    schema.fields.map((field) =>
      field.name === 'archived'
        ? new Field(field.name, new Bool(), field.nullable, field.metadata)
        : field
    ),
    schema.metadata
  )
}

function normalizeArchivedScalarValue(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value
  }

  if (typeof value === 'number') {
    return value !== 0
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === '1' || normalized === 'true') {
      return true
    }

    if (normalized === '0' || normalized === 'false' || normalized.isBlank) {
      return false
    }
  }

  return !!value
}

function normalizeVectorValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => Number(item))
  }

  if (value && typeof value === 'object' && 'toArray' in value && typeof value.toArray === 'function') {
    return Array.from(value.toArray(), (item) => Number(item))
  }

  return value
}

function normalizeArchivedRows<T extends Record<string, unknown>>(rows: T[]): T[] {
  return rows.map((row) => ({
    ...row,
    archived: normalizeArchivedScalarValue(row.archived),
    vector: normalizeVectorValue(row.vector),
  }))
}

function findSingleColumnIndex(
  indices: ScalarIndexDescriptor[],
  column: string,
): ScalarIndexDescriptor | null {
  return indices.find((index) => index.columns.length === 1 && index.columns[0] === column) ?? null
}

function isMatchingScalarIndexType(
  actual: string,
  expected: ScalarIndexKind,
): boolean {
  return actual.trim().toLowerCase() === (expected === 'btree' ? 'btree' : 'bitmap')
}

export {
  buildBooleanArchivedSchema,
  findSingleColumnIndex,
  hasBooleanArchivedField,
  isMatchingScalarIndexType,
  normalizeArchivedRows,
  normalizeArchivedScalarValue,
  normalizeVectorValue,
}
export type { ScalarIndexDescriptor, ScalarIndexKind }
