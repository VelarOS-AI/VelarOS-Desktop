import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDataRootSchemaGuard } from '../../../../../src/main/platform/infrastructure/storage/DataRootSchemaGuard'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'velaros-generation-test-'))
  const path = join(root, 'run', 'schema-generation.json')
  const guard = createDataRootSchemaGuard({
    filePath: () => path,
    version: () => 'test',
    supportedGeneration: 2,
  })
  const write = (value: string) => {
    mkdirSync(join(root, 'run'), { recursive: true })
    writeFileSync(path, value)
  }
  return { root, path, guard, write, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

void test('read assessment creates no marker; migration completion writes atomically and only once', () => {
  const f = fixture()
  try {
    assert.equal(f.guard.isWritable(), false)
    assert.deepEqual(f.guard.evaluate(), { blocked: false })
    assert.equal(f.guard.isWritable(), true)
    assert.equal(existsSync(join(f.root, 'run')), false)
    f.guard.commit()
    assert.deepEqual(JSON.parse(readFileSync(f.path, 'utf8')), {
      generation: 2,
      writerVersion: 'test',
    })
    assert.deepEqual(readdirSync(join(f.root, 'run')), ['schema-generation.json'])
    const original = readFileSync(f.path, 'utf8')
    f.guard.commit()
    assert.equal(readFileSync(f.path, 'utf8'), original)
  } finally {
    f.cleanup()
  }
})

void test('corrupt and future markers latch the blocked assessment without changing the file', () => {
  for (const content of [
    '{',
    'null',
    '[]',
    '{"generation":0}',
    '{"generation":2.5}',
    '{"generation":3,"writerVersion":"future"}',
  ]) {
    const f = fixture()
    try {
      f.write(content)
      const assessment = f.guard.evaluate()
      assert.equal(assessment.blocked, true)
      assert.equal(f.guard.isWritable(), false)
      assert.throws(() => f.guard.commit(), /prevents writes/)
      assert.equal(readFileSync(f.path, 'utf8'), content)
      rmSync(f.path)
      assert.deepEqual(f.guard.evaluate(), assessment)
      assert.throws(() => f.guard.commit(), /prevents writes/)
      assert.equal(existsSync(f.path), false)
    } finally {
      f.cleanup()
    }
  }
})

void test('commit rechecks marker changes after initial admission', () => {
  for (const content of ['{', '{"generation":99,"writerVersion":"future"}']) {
    const f = fixture()
    try {
      assert.deepEqual(f.guard.evaluate(), { blocked: false })
      f.write(content)
      assert.throws(() => f.guard.commit(), /prevents writes/)
      assert.equal(f.guard.isWritable(), false)
      assert.equal(readFileSync(f.path, 'utf8'), content)
    } finally {
      f.cleanup()
    }
  }
})

void test('older generation advances after migration while the same generation is untouched', () => {
  for (const generation of [1, 2]) {
    const f = fixture()
    try {
      const original = JSON.stringify({ generation, writerVersion: 'previous' })
      f.write(original)
      assert.deepEqual(f.guard.evaluate(), { blocked: false })
      f.guard.commit()
      if (generation === 2) assert.equal(readFileSync(f.path, 'utf8'), original)
      else
        assert.deepEqual(JSON.parse(readFileSync(f.path, 'utf8')), {
          generation: 2,
          writerVersion: 'test',
        })
    } finally {
      f.cleanup()
    }
  }
})

void test('failed atomic writes propagate and remain retryable', () => {
  const f = fixture()
  try {
    let obstructWrite = true
    const guard = createDataRootSchemaGuard({
      filePath: () => f.path,
      version: () => {
        // 通过真实文件系统在标记读取后阻断原子写入的父目录创建。
        if (obstructWrite) writeFileSync(join(f.root, 'run'), 'file')
        return 'test'
      },
      supportedGeneration: 1,
    })
    assert.deepEqual(guard.evaluate(), { blocked: false })
    assert.throws(() => guard.commit(), /EEXIST|ENOTDIR/)
    assert.equal(readFileSync(join(f.root, 'run'), 'utf8'), 'file')
    rmSync(join(f.root, 'run'))
    obstructWrite = false
    guard.commit()
    assert.deepEqual(JSON.parse(readFileSync(f.path, 'utf8')), {
      generation: 1,
      writerVersion: 'test',
    })
  } finally {
    f.cleanup()
  }
})
