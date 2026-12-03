// Loaded before every test file (package.json `test`): the dashboard's data
// goes to a fresh temporary directory, never the real one.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DASHBOARD_DATA_DIR = mkdtempSync(join(tmpdir(), 'dashboard-test-'))
