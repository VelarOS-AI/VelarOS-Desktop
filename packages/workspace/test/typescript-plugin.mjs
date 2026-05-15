import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { test } from 'bun:test';

import { createWorkspace, typescriptPlugin } from '../dist/index.js';

test('typescript plugin resolves methods and replaces symbols with AST ranges', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-ts-'));
  try {
    await writeFile(path.join(root, 'auth.ts'), `import { verify } from "./jwt";\n\nexport class AuthService {\n  loginUser(name: string) {\n    return name;\n  }\n\n  refreshToken(token: string) {\n    return verify(token);\n  }\n}\n`);
    const ws = await createWorkspace({ root, plugins: [typescriptPlugin()] });
    const symbols = await ws.listSymbols('auth.ts');
    assert.ok(symbols.some((s) => s.name === 'refreshToken' && s.container === 'AuthService'));
    const resolved = await ws.resolveTarget({ path: 'auth.ts', target: { symbol: { kind: 'method', container: 'AuthService', name: 'refreshToken' } }, expectedMatches: 1 });
    assert.equal(resolved.status, 'resolved');
    const tx = await ws.prepareEdit({ operations: [{ targetId: resolved.target.targetId, operation: { type: 'replace_symbol', replacement: `refreshToken(token: string) {\n    if (!token) return "";\n    return verify(token);\n  }` } }] });
    assert.ok(tx.diff.includes('if (!token)'));
    await ws.applyEdit({ transactionId: tx.transactionId });
    const validation = await ws.validate({ paths: ['auth.ts'], checks: ['typescript.syntax'] });
    assert.equal(validation.ok, true);
    const next = await readFile(path.join(root, 'auth.ts'), 'utf8');
    assert.ok(next.includes('if (!token)'));
    assert.ok(next.includes('loginUser'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('typescript plugin can add named imports', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-ts-import-'));
  try {
    await writeFile(path.join(root, 'index.ts'), `import { a } from "lib";\n\nexport const value = a;\n`);
    const ws = await createWorkspace({ root, plugins: [typescriptPlugin()] });
    const tx = await ws.prepareEdit({ operations: [{ operation: { type: 'add_import', path: 'index.ts', module: 'lib', named: ['b'] } }] });
    await ws.applyEdit({ transactionId: tx.transactionId });
    const next = await readFile(path.join(root, 'index.ts'), 'utf8');
    assert.ok(next.includes('import { a, b } from "lib";'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
