import { describe, expect, test } from 'bun:test'

import { projectCodeChunk } from '../src/artifactProjection'
import {
  appendProjectedDelta,
  projectDisplayLabel,
  projectStreamDelta,
} from '../src/messageProjection'
import { readRawString, readStringScalar } from '../src/unknownJson'

describe('unknown JSON text contracts', () => {
  test('keeps raw strings byte-for-byte, including whitespace-only chunks', () => {
    expect(readRawString('  hello\n')).toBe('  hello\n')
    expect(readRawString('   ')).toBe('   ')
    expect(readRawString(42)).toBeNull()
  })

  test('normalizes ordinary scalar fields and rejects blank values', () => {
    expect(readStringScalar('  Ready  ')).toBe('Ready')
    expect(readStringScalar(' \n ')).toBeNull()
    expect(projectDisplayLabel({ label: '  Build result  ' })).toBe('Build result')
  })
})

describe('stream and artifact projections', () => {
  test('preserves leading spaces and newlines across streamed deltas', () => {
    let text = 'const answer'
    text = appendProjectedDelta(text, { delta: ' = 42' })
    text = appendProjectedDelta(text, { delta: '\n' })
    text = appendProjectedDelta(text, { delta: '  // exact indentation' })
    expect(text).toBe('const answer = 42\n  // exact indentation')
    expect(projectStreamDelta({ delta: ' ' })).toEqual({ kind: 'delta', text: ' ' })
  })

  test('preserves code artifact chunks while rejecting non-string data', () => {
    expect(projectCodeChunk({ code: '\n  return value\n' })).toBe('\n  return value\n')
    expect(projectCodeChunk({ code: { text: 'not a string' } })).toBeNull()
  })
})
