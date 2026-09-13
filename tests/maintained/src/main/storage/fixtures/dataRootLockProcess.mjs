import { mock } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
const root = process.env.VELAR_LOCK_PROBE_ROOT;
if (!root?.includes("velaros-dataroot-lock-"))
  throw Error("isolated lock probe root required");
const repository = resolve(import.meta.dirname, "../../../../../.."), mode = process.env.VELAR_LOCK_PROBE_MODE ?? "hold", group = process.env.VELAR_LOCK_PROBE_GROUP;

const sqliteOperations = [];
class ProbeDatabase {
  open = !0;
  database;
  constructor(path) {
    this.database = new Database(path);
    this.database.exec("PRAGMA busy_timeout = 0");
  }
  exec(sql) {
    try {
      this.database.exec(sql);
      sqliteOperations.push({ sql, result: "ok" });
    } catch (error) {
      sqliteOperations.push({ sql, error: error.code });
      throw error;
    }
  }
  close() {
    this.database.close();
    this.open = !1;
  }
}
mock.module("better-sqlite3", () => ({ default: ProbeDatabase }));
mock.module("electron", () => ({ app: { getVersion: () => "probe", getLocale: () => "en-US" } }));
mock.module(resolve(repository, "src/main/storage/core/PathService.ts"), () => ({
  storagePathService: { getDataRootDir: () => root }
}));
const { dataRootLock } = await import(resolve(repository, "src/main/storage/core/DataRootLock.ts")), { buildDataRootLockedDialog } = await import(resolve(repository, "src/main/bootstrap/StartupDialogCopy.ts")), metadataPath = join(root, "run/velaros.lock"), databasePath = join(root, "run/velaros-lock.sqlite"), resultPath = join(root, `result-${process.pid}.json`), pause = new Int32Array(new SharedArrayBuffer(4)), waitFor = (predicate) => {
  const deadline = Date.now() + 1e4;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw Error("lock probe barrier timed out");
    Atomics.wait(pause, 0, 0, 5);
  }
};
if (group) {
  const read = dataRootLock.readLockRecord.bind(dataRootLock);
  let first = !0;
  dataRootLock.readLockRecord = (path) => {
    const record = read(path);
    if (first) {
      first = !1;
      writeFileSync(join(root, `read-${group}-${process.pid}`), JSON.stringify(record));
      waitFor(() => existsSync(join(root, `continue-${group}`)));
    }
    return record;
  };
}
try {
  if (mode === "write-failure")
    dataRootLock.writeLockRecord = () => {
      throw Error("probe metadata write failure");
    };
  const acquisition = dataRootLock.acquire();
  let extra = {};
  if (mode === "reentrant" && acquisition.acquired) {
    const original = readFileSync(metadataPath, "utf8"), second = dataRootLock.acquire(), stableOwner = readFileSync(metadataPath, "utf8") === original;
    dataRootLock.release();
    const metadataRemoved = !existsSync(metadataPath), lockDatabasePreserved = existsSync(databasePath), third = dataRootLock.acquire();
    extra = { second, stableOwner, metadataRemoved, lockDatabasePreserved, third };
  }
  if (mode === "foreign-metadata" && acquisition.acquired) {
    const record = JSON.parse(readFileSync(metadataPath, "utf8"));
    writeFileSync(metadataPath, JSON.stringify({ ...record, ownerId: "another-owner" }));
    dataRootLock.release();
    extra = { foreignMetadataPreserved: existsSync(metadataPath) };
  }
  const result = { pid: process.pid, sqliteOperations, ...acquisition, ...extra };
  if (!acquisition.acquired) result.dialog = buildDataRootLockedDialog(acquisition.heldBy);
  writeFileSync(resultPath, JSON.stringify(result));
  if (mode === "hold")
    waitFor(() => existsSync(join(root, `release-${process.pid}`)));
  dataRootLock.release();
} catch (error) {
  writeFileSync(resultPath, JSON.stringify({ error: {
    code: error.code,
    message: String(error)
  } }));
  dataRootLock.release();
}
