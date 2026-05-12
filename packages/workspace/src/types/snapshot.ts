export interface FileSnapshot {
  path: string;
  absPath: string;
  exists: boolean;
  isDirectory: boolean;
  isBinary: boolean;
  content?: string;
  size: number;
  encoding?: "utf8" | "binary";
  mime?: string;
  sha256: string;
  revision: string;
  mtimeMs: number;
  adapterIds: string[];
}

export interface WorkspaceSnapshot {
  root: string;
  revision: string;
  files: Array<Pick<FileSnapshot, "path" | "size" | "sha256" | "revision" | "mtimeMs" | "isBinary" | "adapterIds">>;
  createdAt: number;
}
