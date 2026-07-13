import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  buildTerminalCwdProbeCommand,
  scanTerminalCwdMarkers,
  TERMINAL_CWD_MARKER_END,
  TERMINAL_CWD_MARKER_START,
} from './terminalCwdMarker'

void describe('Workbench terminal cwd marker', () => {
  void test('uses a POSIX probe for macOS and Linux shells', () => {
    assert.match(buildTerminalCwdProbeCommand('darwin'), /printf/)
    assert.match(buildTerminalCwdProbeCommand('linux'), /\$PWD/)
  })

  void test('uses a UTF-8 PowerShell probe when the session shell is cmd.exe', () => {
    const probe = buildTerminalCwdProbeCommand('win32')

    assert.equal(probe.startsWith('@powershell.exe'), true)
    assert.match(probe, /\[System\.Text\.UTF8Encoding\]::new\(\$false\)/)
    assert.match(probe, /\(Get-Location\)\.Path/)
    assert.doesNotMatch(probe, /printf/)
    assert.doesNotMatch(probe, /\$PWD/)
    assert.equal(probe.endsWith('\r\n'), true)
  })

  void test('extracts Windows paths without changing their separators or casing', () => {
    const path = 'C:\\Users\\测试用户\\VelarOS'
    const scan = scanTerminalCwdMarkers(
      `before${TERMINAL_CWD_MARKER_START}${path}${TERMINAL_CWD_MARKER_END}after`
    )

    assert.deepEqual(scan, { text: 'beforeafter', cwd: path, carry: '' })
  })
})
