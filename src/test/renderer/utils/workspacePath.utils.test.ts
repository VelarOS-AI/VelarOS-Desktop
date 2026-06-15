/**
 * @test-meta
 * title: 路径工具函数
 * summary: 渲染层 · 工具函数工具函数：路径的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

import {
  findWorkspaceRootForPath,
  formatWorkspacePathForDisplay,
  resolveWorkspacePath,
} from '../../../renderer/src/utils/workspace/workspacePath.utils'

test('resolveWorkspacePath joins relative paths to the active workspace root', () => {
  assert.equal(
    resolveWorkspacePath('assets/chennuo_love_bgm.mp4', '/Users/mac/project'),
    '/Users/mac/project/assets/chennuo_love_bgm.mp4'
  )
})

test('resolveWorkspacePath leaves absolute paths unchanged', () => {
  assert.equal(resolveWorkspacePath('/tmp/demo.mp4', '/Users/mac/project'), '/tmp/demo.mp4')
  assert.equal(resolveWorkspacePath('C:\\tmp\\demo.mp4', 'C:\\project'), 'C:\\tmp\\demo.mp4')
})

test('resolveWorkspacePath falls back to the original path without a workspace root', () => {
  assert.equal(resolveWorkspacePath('assets/demo.mp4', null), 'assets/demo.mp4')
  assert.equal(platformCompatibility.isAbsolutePathText('assets/demo.mp4'), false)
})

test('resolveWorkspacePath does not join shell command text to the workspace root', () => {
  assert.equal(
    resolveWorkspacePath(
      'cd /Users/mac/VelarOS-Desktop/.data/storage/sessions/session-bf873a49ec3e && node recorder.js',
      '/Users/mac/VelarOS-Desktop/.data/storage/sessions/session-bf873a49ec3e'
    ),
    'cd /Users/mac/VelarOS-Desktop/.data/storage/sessions/session-bf873a49ec3e && node recorder.js'
  )
})

test('resolveWorkspacePath restores compact paths from known candidates', () => {
  assert.equal(
    resolveWorkspacePath(
      '~/.../sessions/session-bf873a49ec3e/love_confession.mp4',
      '/Users/mac/VelarOS-Desktop',
      [
        '/Users/mac/Library/Application Support/VelarOS-Desktop/storage/sessions/session-bf873a49ec3e/love_confession.mp4',
      ]
    ),
    '/Users/mac/Library/Application Support/VelarOS-Desktop/storage/sessions/session-bf873a49ec3e/love_confession.mp4'
  )
})

test('resolveWorkspacePath restores compact paths from the active workspace root', () => {
  assert.equal(
    resolveWorkspacePath(
      '~/.../sessions/session-bf873a49ec3e/love_confession.mp4',
      '/Users/mac/Library/Application Support/VelarOS-Desktop/storage/sessions/session-bf873a49ec3e'
    ),
    '/Users/mac/Library/Application Support/VelarOS-Desktop/storage/sessions/session-bf873a49ec3e/love_confession.mp4'
  )
})

test('resolveWorkspacePath keeps unresolved home compact paths unchanged', () => {
  assert.equal(
    resolveWorkspacePath('~/.../sessions/session-bf873a49ec3e/love_confession.mp4', null),
    '~/.../sessions/session-bf873a49ec3e/love_confession.mp4'
  )
})

test('formatWorkspacePathForDisplay shows project workspace paths with workspace name prefix', () => {
  assert.equal(
    formatWorkspacePathForDisplay('/Users/mac/project/src/App.tsx', [
      {
        path: '/Users/mac/project',
        active: true,
        exists: true,
        removable: true,
        source: 'project',
      },
    ]),
    'project/src/App.tsx'
  )
})

test('formatWorkspacePathForDisplay leaves hidden system paths unchanged when they are not public roots', () => {
  const path =
    '/Users/mac/Library/Application Support/VelarOS-Desktop/storage/sessions/session-bf873a49ec3e/love_confession.mp4'

  assert.equal(formatWorkspacePathForDisplay(path, []), path)
})

test('formatWorkspacePathForDisplay only uses public project roots for internal-looking paths', () => {
  const path = '/Users/mac/project/.velaros/session/file.txt'

  assert.equal(
    formatWorkspacePathForDisplay(path, [
      {
        path: '/Users/mac/project',
        active: false,
        exists: true,
        removable: true,
        source: 'project',
      },
    ]),
    'project/.velaros/session/file.txt'
  )
})

test('formatWorkspacePathForDisplay prefixes the longest matching project root', () => {
  assert.equal(
    formatWorkspacePathForDisplay('/Users/mac/project/packages/app/src/main.ts', [
      {
        path: '/Users/mac/project',
        active: false,
        exists: true,
        removable: true,
        source: 'project',
      },
      {
        path: '/Users/mac/project/packages/app',
        active: true,
        exists: true,
        removable: true,
        source: 'project',
      },
    ]),
    'app/src/main.ts'
  )
})

test('formatWorkspacePathForDisplay prefixes inactive project workspace paths with workspace name', () => {
  assert.equal(
    formatWorkspacePathForDisplay('/Users/mac/project/src/App.tsx', [
      {
        path: '/Users/mac/project',
        active: false,
        exists: true,
        removable: true,
        source: 'project',
      },
      {
        path: '/Users/mac/other-project',
        active: true,
        exists: true,
        removable: true,
        source: 'project',
      },
    ]),
    'project/src/App.tsx'
  )
})

test('formatWorkspacePathForDisplay prefixes inactive workspace root paths with workspace name only', () => {
  assert.equal(
    formatWorkspacePathForDisplay('/Users/mac/project', [
      {
        path: '/Users/mac/project',
        active: false,
        exists: true,
        removable: true,
        source: 'project',
      },
      {
        path: '/Users/mac/other-project',
        active: true,
        exists: true,
        removable: true,
        source: 'project',
      },
    ]),
    'project'
  )
})

test('findWorkspaceRootForPath returns the most specific existing project root', () => {
  const roots = [
    {
      path: '/Users/mac/project',
      active: false,
      exists: true,
      removable: true,
      source: 'project' as const,
    },
    {
      path: '/Users/mac/project/packages/app',
      active: true,
      exists: true,
      removable: true,
      source: 'project' as const,
    },
    {
      path: '/Users/mac/project/packages/missing',
      active: false,
      exists: false,
      removable: true,
      source: 'project' as const,
    },
  ]

  assert.equal(
    findWorkspaceRootForPath('/Users/mac/project/packages/app/src/main.ts', roots)?.path,
    '/Users/mac/project/packages/app'
  )
  assert.equal(
    findWorkspaceRootForPath('/Users/mac/project/packages/missing/src/main.ts', roots)?.path,
    '/Users/mac/project'
  )
  assert.equal(findWorkspaceRootForPath('src/main.ts', roots), null)
  assert.equal(findWorkspaceRootForPath('/Users/mac/other/src/main.ts', roots), null)
})

test('formatWorkspacePathForDisplay uses the most specific workspace name for nested roots', () => {
  assert.equal(
    formatWorkspacePathForDisplay('/Users/mac/project/packages/app/src/main.ts', [
      {
        path: '/Users/mac/project',
        active: true,
        exists: true,
        removable: true,
        source: 'project',
      },
      {
        path: '/Users/mac/project/packages/app',
        active: false,
        exists: true,
        removable: true,
        source: 'project',
      },
    ]),
    'app/src/main.ts'
  )
})

test('formatWorkspacePathForDisplay replaces workspace roots embedded in command text', () => {
  assert.equal(
    formatWorkspacePathForDisplay(
      resolveWorkspacePath(
        'cd /Users/mac/project && node recorder.js',
        '/Users/mac/project'
      ),
      [
        {
          path: '/Users/mac/project',
          active: true,
          exists: true,
          removable: true,
          source: 'project',
        },
      ]
    ),
    'cd project && node recorder.js'
  )
})

test('formatWorkspacePathForDisplay removes shell line-continuation slashes after formatting command text', () => {
  assert.equal(
    formatWorkspacePathForDisplay(
      'cd /Users/mac/project && \\\nnode recorder.js',
      [
        {
          path: '/Users/mac/project',
          active: true,
          exists: true,
          removable: true,
          source: 'project',
        },
      ]
    ),
    'cd project && node recorder.js'
  )

  assert.equal(
    formatWorkspacePathForDisplay(
      'cd /Users/mac/project && \\ node recorder.js',
      [
        {
          path: '/Users/mac/project',
          active: true,
          exists: true,
          removable: true,
          source: 'project',
        },
      ]
    ),
    'cd project && node recorder.js'
  )
})

test('formatWorkspacePathForDisplay formats commands that begin with absolute workspace paths as command text', () => {
  assert.equal(
    formatWorkspacePathForDisplay(
      '/Users/mac/project/record.sh && echo ok',
      [
        {
          path: '/Users/mac/project',
          active: true,
          exists: true,
          removable: true,
          source: 'project',
        },
      ]
    ),
    'project/record.sh && echo ok'
  )
})

test('formatWorkspacePathForDisplay replaces project paths embedded in command text', () => {
  assert.equal(
    formatWorkspacePathForDisplay(
      'node /Users/mac/project/scripts/build.js --out /Users/mac/project/dist',
      [
        {
          path: '/Users/mac/project',
          active: true,
          exists: true,
          removable: true,
          source: 'project',
        },
      ]
    ),
    'node project/scripts/build.js --out project/dist'
  )
})

test('formatWorkspacePathForDisplay replaces shell-escaped workspace roots in command text', () => {
  assert.equal(
    formatWorkspacePathForDisplay(
      'cat /Users/mac/Project\\ Root/file.txt',
      [
        {
          path: '/Users/mac/Project Root',
          active: true,
          exists: true,
          removable: true,
          source: 'project',
        },
      ]
    ),
    'cat Project Root/file.txt'
  )
})
