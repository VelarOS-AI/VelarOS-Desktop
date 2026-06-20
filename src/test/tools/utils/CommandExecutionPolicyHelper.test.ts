/**
 * @test-meta
 * title: 命令执行策略辅助逻辑
 * summary: 工具 · 辅助：验证命令执行策略辅助逻辑的核心行为与回归场景。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
  isParallelCommandExecutionSafe,
  isShellCommandLikelyMutating,
  isShellCommandReadOnly,
  shouldReapForegroundProcessGroupAfterExit,
} from '@velaros/core/utils/CommandExecutionPolicy'

test('analyzeCommandExecution marks dangerous commands for confirmation', () => {
  const plan = analyzeCommandExecution('sudo rm -rf /tmp/demo')

  assert.equal(plan.isDangerous, true)
  assert.equal(plan.shouldRequestConfirmation, true)
  assert.match(plan.dangerousReason ?? '', /sudo|高风险|提权/)
})

test('analyzeCommandExecution treats destructive git and rm commands as high risk', () => {
  const resetPlan = analyzeCommandExecution('git reset HEAD')
  const switchPlan = analyzeCommandExecution('git switch feature/safety')
  const checkoutPlan = analyzeCommandExecution('git checkout main')
  const removePlan = analyzeCommandExecution('rm -rf dist')
  const absoluteMutationPlan = analyzeCommandExecution('rm /tmp/outside-workspace.txt')

  assert.equal(resetPlan.isDangerous, true)
  assert.equal(resetPlan.shouldRequestConfirmation, true)
  assert.match(resetPlan.dangerousReason ?? '', /Git|重置/)
  assert.equal(switchPlan.isDangerous, true)
  assert.equal(switchPlan.shouldRequestConfirmation, true)
  assert.match(switchPlan.dangerousReason ?? '', /Git|分支|切换/)
  assert.equal(checkoutPlan.isDangerous, true)
  assert.equal(checkoutPlan.shouldRequestConfirmation, true)
  assert.match(checkoutPlan.dangerousReason ?? '', /Git|分支|切换/)
  assert.equal(removePlan.isDangerous, true)
  assert.equal(removePlan.shouldRequestConfirmation, true)
  assert.match(removePlan.dangerousReason ?? '', /递归删除/)
  assert.equal(absoluteMutationPlan.isDangerous, true)
  assert.equal(absoluteMutationPlan.shouldRequestConfirmation, true)
  assert.match(absoluteMutationPlan.dangerousReason ?? '', /绝对路径/)
})

test('analyzeCommandExecution detects long-running background commands and ports', () => {
  const plan = analyzeCommandExecution('npm run dev -- --port 3000')
  const message = buildBackgroundCommandConfirmationMessage(
    'npm run dev -- --port 3000',
    plan,
    '当前工作区',
    true
  )

  assert.equal(plan.shouldStartInBackground, true)
  assert.equal(plan.shouldRequestConfirmation, true)
  assert.deepEqual(plan.ports, [3000])
  assert.match(message, /3000/)
  assert.match(message, /长期驻留/)
})

test('analyzeCommandExecution detects arity-style development task wrappers', () => {
  const denoPlan = analyzeCommandExecution('deno task dev --port 8000')
  const turboPlan = analyzeCommandExecution('turbo run dev --filter app')
  const wrappedPackagePlan = analyzeCommandExecution('time bun run dev --port 5173')

  assert.equal(denoPlan.shouldStartInBackground, true)
  assert.equal(denoPlan.shouldRequestConfirmation, true)
  assert.deepEqual(denoPlan.ports, [8000])
  assert.match(denoPlan.reason ?? '', /开发服务器|前端开发服务/)
  assert.equal(turboPlan.shouldStartInBackground, true)
  assert.equal(turboPlan.shouldRequestConfirmation, true)
  assert.equal(wrappedPackagePlan.shouldStartInBackground, true)
  assert.equal(wrappedPackagePlan.shouldRequestConfirmation, true)
  assert.deepEqual(wrappedPackagePlan.ports, [5173])
})

test('analyzeCommandExecution does not treat stderr redirection as a background operator', () => {
  const plan = analyzeCommandExecution('bun run scripts:run typecheck:node 2>&1 | head -80')

  assert.equal(plan.shouldStartInBackground, false)
  assert.equal(plan.shouldRequestConfirmation, false)
  assert.equal(plan.reason, null)
})

test('analyzeCommandExecution still detects a standalone trailing background operator', () => {
  const plan = analyzeCommandExecution('echo ok > /tmp/velaros.log 2>&1 &')

  assert.equal(plan.shouldStartInBackground, true)
  assert.equal(plan.shouldRequestConfirmation, true)
  assert.match(plan.reason ?? '', /后台执行操作符/)
})

test('shouldReapForegroundProcessGroupAfterExit preserves explicit keepalive commands only', () => {
  assert.equal(shouldReapForegroundProcessGroupAfterExit('sleep 60 >/dev/null 2>&1 &'), true)
  assert.equal(shouldReapForegroundProcessGroupAfterExit('nohup sleep 60 >/dev/null 2>&1 &'), false)
  assert.equal(shouldReapForegroundProcessGroupAfterExit('setsid sleep 60 >/dev/null 2>&1 &'), false)
  assert.equal(shouldReapForegroundProcessGroupAfterExit('sleep 60 >/dev/null 2>&1 & disown'), false)
  assert.equal(shouldReapForegroundProcessGroupAfterExit('sleep 60'), false)
})

test('isParallelCommandExecutionSafe requires an explicit short safe command', () => {
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'bun run scripts:run typecheck:node',
      parallel: true,
    }),
    true
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'bun run scripts:run typecheck:node',
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'npm run dev -- --port 3000',
      parallel: true,
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'sudo echo ok',
      parallel: true,
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'echo ok',
      background: true,
      parallel: true,
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'touch generated.txt',
      parallel: true,
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'git diff --output changes.patch',
      parallel: true,
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'find . -name "*.tmp" -delete',
      parallel: true,
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'find . -name "*.go" | xargs gofmt -w',
      parallel: true,
    }),
    false
  )
  assert.equal(
    isParallelCommandExecutionSafe({
      command: 'rg --files | xargs rm',
      parallel: true,
    }),
    false
  )
})

test('isShellCommandLikelyMutating classifies command-side writes without argument false positives', () => {
  assert.equal(isShellCommandLikelyMutating('echo ok>prompt.txt'), true)
  assert.equal(isShellCommandLikelyMutating('python -c "open(\'prompt.txt\', \'w\').write(\'ok\')"'), true)
  assert.equal(isShellCommandLikelyMutating('npm install'), true)
  assert.equal(isShellCommandLikelyMutating('echo ok | tee prompt.txt'), true)
  assert.equal(isShellCommandLikelyMutating('sudo rm generated.txt'), true)
  assert.equal(isShellCommandLikelyMutating('git diff --output changes.patch'), true)
  assert.equal(isShellCommandLikelyMutating('sort -o sorted.txt input.txt'), true)
  assert.equal(isShellCommandLikelyMutating('go env -w GOPROXY=https://proxy.golang.org,direct'), true)
  assert.equal(isShellCommandLikelyMutating('find . -name "*.tmp" -delete'), true)
  assert.equal(isShellCommandLikelyMutating('find . -name "*.go" | xargs gofmt -w'), true)
  assert.equal(isShellCommandLikelyMutating('rg --files | xargs rm'), true)
  assert.equal(isShellCommandLikelyMutating('printf "%s\\n" 123 | xargs gh pr checkout'), true)
  assert.equal(isShellCommandLikelyMutating('awk \'BEGIN{system("touch /tmp/reasonix-awk-test")}\' input.txt'), true)
  assert.equal(isShellCommandLikelyMutating('awk \'BEGIN{print "evil" > "/tmp/reasonix-awk-test"}\' input.txt'), true)
  assert.equal(isShellCommandLikelyMutating('git archive --output repo.tar HEAD'), true)
  assert.equal(isShellCommandLikelyMutating('git bundle create repo.bundle HEAD'), true)
  assert.equal(isShellCommandLikelyMutating('time touch generated.txt'), true)
  assert.equal(isShellCommandLikelyMutating('timeout 10s touch generated.txt'), true)
  assert.equal(isShellCommandLikelyMutating('nice touch generated.txt'), true)
  assert.equal(isShellCommandLikelyMutating('cargo add tokio'), true)
  assert.equal(isShellCommandLikelyMutating('pip install requests'), true)
  assert.equal(isShellCommandLikelyMutating('poetry add requests'), true)
  assert.equal(isShellCommandLikelyMutating('docker image prune'), true)
  assert.equal(isShellCommandLikelyMutating('kubectl rollout restart deploy/api'), true)
  assert.equal(isShellCommandLikelyMutating('gh pr checkout 123'), true)
  assert.equal(isShellCommandLikelyMutating('go test ./internal/agent'), false)
  assert.equal(isShellCommandLikelyMutating('echo install'), false)
  assert.equal(isShellCommandLikelyMutating('rg --files | xargs wc -l'), false)
  assert.equal(isShellCommandLikelyMutating('awk \'{print ($1 > 0)}\' input.txt'), false)
})

test('isShellCommandReadOnly distinguishes inspection commands from hidden writes', () => {
  assert.equal(isShellCommandReadOnly('git status --short'), true)
  assert.equal(isShellCommandReadOnly('git status --short && git diff'), true)
  assert.equal(isShellCommandReadOnly('cat package.json | head -20'), true)
  assert.equal(isShellCommandReadOnly('command -v bun'), true)
  assert.equal(isShellCommandReadOnly('time git status --short'), true)
  assert.equal(isShellCommandReadOnly('timeout 10s git status --short'), true)
  assert.equal(isShellCommandReadOnly('find . -name "*.ts"'), true)
  assert.equal(isShellCommandReadOnly('grep -rn "needle" missing 2>&1 | head -20'), true)
  assert.equal(
    isShellCommandReadOnly(
      'find / -type f -name "*.ts" -o -name "*.js" 2>/dev/null | xargs grep -l "serializeToolResultForModel"'
    ),
    true
  )
  assert.equal(isShellCommandReadOnly('rg --files | xargs wc -l'), true)
  assert.equal(isShellCommandReadOnly('gh pr view 123 --json title'), true)
  assert.equal(isShellCommandReadOnly('docker container ls'), true)
  assert.equal(isShellCommandReadOnly('git status --short\nrm -rf tmp'), false)
  assert.equal(isShellCommandReadOnly('find . -name "*.ts" 2>errors.log'), false)
  assert.equal(isShellCommandReadOnly('git diff --output changes.patch'), false)
  assert.equal(isShellCommandReadOnly('git branch feature/new'), false)
  assert.equal(isShellCommandReadOnly('sort -o sorted.txt input.txt'), false)
  assert.equal(isShellCommandReadOnly('go env -w GOPROXY=https://proxy.golang.org,direct'), false)
  assert.equal(isShellCommandReadOnly('find . -name "*.tmp" -delete'), false)
  assert.equal(isShellCommandReadOnly('find . -name "*.tmp" | xargs rm'), false)
  assert.equal(isShellCommandReadOnly('cat package.json > copy.json'), false)
  assert.equal(isShellCommandReadOnly('ls $(touch generated.txt)'), false)
})

test('analyzeCommandExecution exposes the shared read-only command decision', () => {
  const readOnlyPlan = analyzeCommandExecution('git show HEAD')
  const writeLikePlan = analyzeCommandExecution('git show --output=changes.patch HEAD')

  assert.equal(readOnlyPlan.isReadOnly, true)
  assert.equal(writeLikePlan.isReadOnly, false)
})

test('analyzeCommandExecution requires confirmation for world-writable chmod', () => {
  const plan = analyzeCommandExecution('chmod 777 script.sh')

  assert.equal(plan.isDangerous, true)
  assert.equal(plan.shouldRequestConfirmation, true)
  assert.match(plan.dangerousReason ?? '', /777|权限|可写/)
})

test('analyzeCommandExecution requires confirmation for gh branch checkouts', () => {
  const plan = analyzeCommandExecution('gh pr checkout 123')

  assert.equal(plan.isDangerous, true)
  assert.equal(plan.shouldRequestConfirmation, true)
  assert.match(plan.dangerousReason ?? '', /GitHub|分支|工作区/)
})
