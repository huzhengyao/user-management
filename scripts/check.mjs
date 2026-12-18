/** Check every hand-written JavaScript module, including files added under feature directories. */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

function checkDirectory(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name)
    if (entry.isDirectory()) checkDirectory(filename)
    else if (/\.(js|cjs|mjs)$/.test(entry.name)) {
      const result = spawnSync(process.execPath, ['--check', filename], { stdio: 'inherit' })
      if (result.status !== 0) process.exit(result.status || 1)
    }
  }
}

const root = fileURLToPath(new URL('../', import.meta.url))
for (const directory of ['src', 'client', 'scripts']) checkDirectory(join(root, directory))
