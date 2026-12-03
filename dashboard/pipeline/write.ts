// Write a file whole or not at all: the server reads these files while the
// pipeline writes them, and a reader must never see half of one.
import { renameSync, writeFileSync } from 'node:fs'

export function writeFileAtomic(path: string, text: string) {
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, path)
}
