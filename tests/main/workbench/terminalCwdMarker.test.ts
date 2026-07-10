import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import {
  buildTerminalCwdProbeCommand,
  scanTerminalCwdMarkers,
} from '../../../src/main/workspace/workbench/terminalCwdMarker'

const marker = (path: string): string => `\x1b]697;VELAROS_CWD=${path}\x07`

describe('scanTerminalCwdMarkers', () => {
  test('passes plain output through untouched', () => {
    const result = scanTerminalCwdMarkers('hello world\n')
    expect(result).toEqual({ text: 'hello world\n', cwd: null, carry: '' })
  })

  test('strips a complete marker and reports the cwd', () => {
    const result = scanTerminalCwdMarkers(`file.ts\n${marker('/Users/mac/OpenWorld')}`)
    expect(result.text).toBe('file.ts\n')
    expect(result.cwd).toBe('/Users/mac/OpenWorld')
    expect(result.carry).toBe('')
  })

  test('keeps the last cwd when multiple markers arrive together', () => {
    const result = scanTerminalCwdMarkers(`${marker('/a')}between${marker('/b')}`)
    expect(result.text).toBe('between')
    expect(result.cwd).toBe('/b')
  })

  test('holds a marker split across two chunks until the terminator arrives', () => {
    const first = scanTerminalCwdMarkers('out\x1b]697;VELAROS_CWD=/Users/mac/Open')
    expect(first.text).toBe('out')
    expect(first.cwd).toBeNull()
    expect(first.carry).toBe('\x1b]697;VELAROS_CWD=/Users/mac/Open')

    const second = scanTerminalCwdMarkers(`${first.carry}World\x07next`)
    expect(second.text).toBe('next')
    expect(second.cwd).toBe('/Users/mac/OpenWorld')
    expect(second.carry).toBe('')
  })

  test('holds a start sequence split mid-token', () => {
    const first = scanTerminalCwdMarkers('done\x1b]69')
    expect(first.text).toBe('done')
    expect(first.carry).toBe('\x1b]69')

    const second = scanTerminalCwdMarkers(`${first.carry}7;VELAROS_CWD=/tmp\x07`)
    expect(second.text).toBe('')
    expect(second.cwd).toBe('/tmp')
  })

  test('does not withhold an unrelated trailing escape sequence beyond one esc byte', () => {
    // A trailing ESC could be the start of our marker, so it is held for one chunk...
    const first = scanTerminalCwdMarkers('colored\x1b')
    expect(first.text).toBe('colored')
    expect(first.carry).toBe('\x1b')

    // ...but a following ANSI color sequence (ESC + '[') is not our marker and is released.
    const second = scanTerminalCwdMarkers(`${first.carry}[32mgreen`)
    expect(second.text).toBe('\x1b[32mgreen')
    expect(second.carry).toBe('')
  })
})

describe('buildTerminalCwdProbeCommand', () => {
  test('emits a printf that prints PWD wrapped in the marker and ends with a newline', () => {
    const probe = buildTerminalCwdProbeCommand()
    expect(probe.endsWith('\n')).toBe(true)
    expect(probe).toContain('VELAROS_CWD')
    expect(probe).toContain('"$PWD"')
  })
})
