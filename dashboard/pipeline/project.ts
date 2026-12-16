// project.ts: every open item of the Factory project with its Status, while
// manager.yaml says the project is the source of status (app/project.ts).
// A few GraphQL pages of 100. Writes <data>/project.json, which only this
// writes, so app/sync.ts can tell what moved since its last read.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { DATA_DIR, PROJECT } from '../app/config.ts'
import { fetchProjectStatuses, projectFile } from '../app/project.ts'

export function writeProjectStatuses(items: ReturnType<typeof fetchProjectStatuses>) {
  mkdirSync(DATA_DIR, { recursive: true })
  const dest = projectFile()
  writeFileSync(
    dest + '.tmp',
    JSON.stringify({ collectedAt: new Date().toISOString(), project: PROJECT, items }),
  )
  renameSync(dest + '.tmp', dest)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!PROJECT) console.log('project: status is read from labels; nothing to read')
  else {
    const items = fetchProjectStatuses(PROJECT)
    writeProjectStatuses(items)
    console.log(`project: ${Object.keys(items).length} open items`)
  }
}
