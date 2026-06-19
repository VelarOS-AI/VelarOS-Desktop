/**
 * @test-meta
 * title: Kernel Permission Policy
 * summary: 主进程 · 智能体：验证 subject-scoped allow/ask/deny/session grant 规则。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { KernelPermissionPolicy } from '@velaros/agent-runtime'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'

test('KernelPermissionPolicy applies deny before ask and allow for every subject', () => {
  const policy = new KernelPermissionPolicy({
    fallback: 'ask',
    allow: ['bash(git status*)', 'write_file(src/**)'],
    ask: ['bash(*)'],
    deny: ['write_file(secrets/**)'],
  })

  assert.equal(
    policy.decide({ toolName: 'bash', readOnly: false, args: { command: 'git status --short' } })
      .decision,
    'ask'
  )
  assert.equal(
    policy.decide({ toolName: 'write_file', readOnly: false, args: { path: 'src/index.ts' } })
      .decision,
    'allow'
  )
  assert.equal(
    policy.decide({ toolName: 'write_file', readOnly: false, args: { path: 'secrets/key.txt' } })
      .decision,
    'deny'
  )
})

test('KernelPermissionPolicy session grants cover later matching subjects without changing deny rules', () => {
  const policy = new KernelPermissionPolicy({
    fallback: 'ask',
    deny: ['bash(rm -rf*)'],
  })

  policy.grantSession('bash', 'git status*')

  assert.equal(
    policy.decide({ toolName: 'bash', readOnly: false, args: { command: 'git status --short' } })
      .decision,
    'allow'
  )
  assert.equal(
    policy.decide({ toolName: 'bash', readOnly: false, args: { command: 'rm -rf dist' } })
      .decision,
    'deny'
  )
})

test('KernelPermissionPolicy infers read-only shell commands when no explicit rule matches', () => {
  const policy = new KernelPermissionPolicy({
    fallback: 'ask',
    deny: ['bash(rm -rf*)'],
  })

  assert.equal(
    policy.decide({ toolName: 'bash', args: { command: 'git status --short && git diff' } })
      .decision,
    'allow'
  )
  assert.equal(
    policy.decide({ toolName: 'bash', args: { command: 'git diff --output changes.patch' } })
      .decision,
    'ask'
  )
  assert.equal(
    policy.decide({ toolName: 'bash', args: { command: 'rm -rf dist' } })
      .decision,
    'deny'
  )
})

test('KernelPermissionPolicy applies abstract Edit rules to workspace edit operations', () => {
  const policy = new KernelPermissionPolicy({
    fallback: 'ask',
    allow: ['Edit(src/**)'],
    deny: ['Edit(secrets/**)'],
  })

  assert.deepEqual(
    policy.decide({
      toolName: WorkspaceKernelToolNames.commitEdit,
      args: {
        operations: [
          {
            operation: {
              type: 'replace_text',
              path: 'src/index.ts',
              oldText: 'old',
              newText: 'new',
            },
          },
        ],
      },
    }),
    { decision: 'allow', matchedRule: 'Edit(src/**)' }
  )
  assert.deepEqual(
    policy.decide({
      toolName: WorkspaceKernelToolNames.amendEdit,
      args: {
        transactionId: 'tx-1',
        operations: [
          {
            operation: {
              type: 'rename_file',
              from: 'src/index.ts',
              to: 'secrets/index.ts',
            },
          },
        ],
      },
    }),
    { decision: 'deny', matchedRule: 'Edit(secrets/**)' }
  )
  assert.equal(
    policy.decide({
      toolName: WorkspaceKernelToolNames.read,
      args: { paths: ['src/index.ts'] },
    }).decision,
    'ask'
  )
})

test('KernelPermissionPolicy applies abstract Edit rules to provider file mutation tools', () => {
  const policy = new KernelPermissionPolicy({
    fallback: 'ask',
    allow: ['Edit(src/**)'],
    deny: ['Edit(secrets/**)'],
  })

  assert.deepEqual(
    policy.decide({
      toolName: 'edit_file',
      args: { path: 'src/app.ts' },
    }),
    { decision: 'allow', matchedRule: 'Edit(src/**)' }
  )
  assert.deepEqual(
    policy.decide({
      toolName: 'move_file',
      args: { source_path: 'src/app.ts', destination_path: 'secrets/app.ts' },
    }),
    { decision: 'deny', matchedRule: 'Edit(secrets/**)' }
  )
  assert.equal(
    policy.decide({
      toolName: 'read_file',
      args: { path: 'src/app.ts' },
    }).decision,
    'ask'
  )
})

test('KernelPermissionPolicy applies abstract Bash rules to shell command tools', () => {
  const policy = new KernelPermissionPolicy({
    fallback: 'ask',
    allow: ['Bash(git status*)'],
    deny: ['Bash(rm -rf*)'],
  })

  assert.deepEqual(
    policy.decide({
      toolName: WorkspaceKernelToolNames.runCommand,
      args: { command: 'git status --short' },
    }),
    { decision: 'allow', matchedRule: 'Bash(git status*)' }
  )
  assert.deepEqual(
    policy.decide({
      toolName: 'run_command',
      args: { command: 'rm -rf dist' },
    }),
    { decision: 'deny', matchedRule: 'Bash(rm -rf*)' }
  )
  assert.equal(
    policy.decide({
      toolName: WorkspaceKernelToolNames.search,
      args: { query: 'git status' },
    }).decision,
    'ask'
  )
})

test('KernelPermissionPolicy treats Bash command-prefix grants as single-command scopes', () => {
  const policy = new KernelPermissionPolicy({
    fallback: 'ask',
    allow: ['Bash(go test:*)', 'Bash(npm run test:*)'],
  })

  assert.deepEqual(
    policy.decide({
      toolName: WorkspaceKernelToolNames.runCommand,
      args: { command: 'go test ./...' },
    }),
    { decision: 'allow', matchedRule: 'Bash(go test:*)' }
  )
  assert.deepEqual(
    policy.decide({
      toolName: 'run_command',
      args: { command: 'npm run test:unit -- --watch=false' },
    }),
    { decision: 'allow', matchedRule: 'Bash(npm run test:*)' }
  )
  assert.equal(
    policy.decide({
      toolName: WorkspaceKernelToolNames.runCommand,
      args: { command: 'go test ./... && rm -rf tmp' },
    }).decision,
    'ask'
  )
  assert.equal(
    policy.decide({
      toolName: WorkspaceKernelToolNames.runCommand,
      args: { command: 'go test ./... > result.txt' },
    }).decision,
    'ask'
  )
})

test('KernelPermissionPolicy normalizes session grants to capability families', () => {
  const policy = new KernelPermissionPolicy({
    fallback: 'ask',
    deny: ['Edit(secrets/**)', 'Bash(git push*)'],
  })

  policy.grantSession(WorkspaceKernelToolNames.commitEdit, 'src/**')
  policy.grantSession('run_command', 'git status*')

  assert.deepEqual(
    policy.decide({
      toolName: 'multi_edit',
      args: { path: 'src/app.ts' },
    }),
    { decision: 'allow', matchedRule: 'Edit(src/**)' }
  )
  assert.deepEqual(
    policy.decide({
      toolName: WorkspaceKernelToolNames.runCommand,
      args: { command: 'git status --short' },
    }),
    { decision: 'allow', matchedRule: 'Bash(git status*)' }
  )
  assert.equal(
    policy.decide({
      toolName: WorkspaceKernelToolNames.edit,
      args: {
        operations: [
          {
            operation: {
              type: 'create_file',
              path: 'secrets/new.ts',
              text: '',
            },
          },
        ],
      },
    }).decision,
    'deny'
  )
})

test('KernelPermissionPolicy supports wildcard tool rules while keeping deny precedence', () => {
  const policy = new KernelPermissionPolicy({
    fallback: 'ask',
    allow: ['*(*)'],
    deny: ['Bash(git push*)', 'mcp_*(secrets/**)'],
  })

  assert.deepEqual(
    policy.decide({
      toolName: WorkspaceKernelToolNames.read,
      args: { paths: ['src/app.ts'] },
    }),
    { decision: 'allow', matchedRule: '*(*)' }
  )
  assert.deepEqual(
    policy.decide({
      toolName: 'mcp_filesystem_read',
      args: { path: 'docs/readme.md' },
    }),
    { decision: 'allow', matchedRule: '*(*)' }
  )
  assert.deepEqual(
    policy.decide({
      toolName: 'mcp_filesystem_write',
      args: { path: 'secrets/key.txt' },
    }),
    { decision: 'deny', matchedRule: 'mcp_*(secrets/**)' }
  )
  assert.deepEqual(
    policy.decide({
      toolName: WorkspaceKernelToolNames.runCommand,
      args: { command: 'git push --force origin main' },
    }),
    { decision: 'deny', matchedRule: 'Bash(git push*)' }
  )
})
