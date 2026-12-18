/** Build the host-loader artifact from all hand-written client modules. */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { buildClientBundle } from './client-bundle.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const { name } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const target = join(root, 'client', 'bundle.js')
const bundle = buildClientBundle(join(root, 'client'), name)
writeFileSync(target, bundle)
console.log(`built ${target} (${Buffer.byteLength(bundle, 'utf8')} bytes)`)
