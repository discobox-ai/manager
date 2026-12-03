// The dashboard's HTTP server: the router, and the sync that keeps the data
// current (app/sync.ts), started once the server listens.
import * as http from 'node:http'

import { createRequestListener } from 'remix/node-fetch-server'

import { PORT } from './app/config.ts'
import { router } from './app/router.ts'
import { startWatch } from './app/sync.ts'

const server = http.createServer(createRequestListener(router.fetch))

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Server listening on http://localhost:${PORT}`)
  startWatch()
})

let shuttingDown = false
function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  server.close(() => process.exit(0))
  server.closeAllConnections()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
