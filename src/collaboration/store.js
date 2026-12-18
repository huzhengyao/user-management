/** Persistence only: one atomic JSON document and one write queue per session. */
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { emptyDocument, requireId } from './model.js'

export function createCollaborationStore(directory) {
  const writeQueues = new Map()

  function documentPath(sessionId) {
    const digest = createHash('sha256').update(requireId(sessionId)).digest('hex')
    return join(directory, `${digest}.json`)
  }

  async function read(sessionId) {
    try {
      return JSON.parse(await fs.readFile(documentPath(sessionId), 'utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return emptyDocument(sessionId)
    }
  }

  async function save(document) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 })
    const target = documentPath(document.sessionId)
    const temporary = `${target}.${randomUUID()}.tmp`
    try {
      await fs.writeFile(temporary, JSON.stringify(document), { mode: 0o600 })
      await fs.rename(temporary, target)
    } finally {
      await fs.rm(temporary, { force: true })
    }
  }

  /** Failed writes do not publish a new version; the next queued update may still proceed. */
  async function update(sessionId, changeDocument) {
    requireId(sessionId)
    const previous = writeQueues.get(sessionId) || Promise.resolve()
    const pending = previous.catch(() => {}).then(async () => {
      const document = await read(sessionId)
      await changeDocument(document)
      document.version++
      await save(document)
      return structuredClone(document)
    })
    writeQueues.set(sessionId, pending)
    try {
      return await pending
    } finally {
      if (writeQueues.get(sessionId) === pending) writeQueues.delete(sessionId)
    }
  }

  return { read, update }
}
