/** Small CommonJS bundle writer: keep module boundaries instead of rewriting source text. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, posix } from 'node:path'

function collectModules(directory, root = directory, modules = new Map()) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name)
    if (entry.isDirectory()) {
      collectModules(filename, root, modules)
    } else if (entry.name.endsWith('.cjs') || filename === join(root, 'index.js')) {
      const moduleId = './' + relative(root, filename).replaceAll('\\', '/')
      modules.set(moduleId, readFileSync(filename, 'utf8').replace(/\r\n/g, '\n'))
    }
  }
  return modules
}

/** Local files use explicit filenames; bare imports belong to the host platform. */
function validateLocalImports(modules) {
  for (const [moduleId, source] of modules) {
    const imports = source.matchAll(/\brequire\s*\(\s*(['"])(\.[^'"]*)\1\s*\)/g)
    for (const [, , request] of imports) {
      const dependency = './' + posix.normalize(posix.join(posix.dirname(moduleId), request))
      if (!modules.has(dependency)) throw new Error(`${moduleId}: missing local module ${request}`)
    }
  }
}

export function buildClientBundle(clientDirectory, packageName) {
  const modules = collectModules(clientDirectory)
  if (!modules.has('./index.js')) throw new Error('Client entry index.js is missing')
  validateLocalImports(modules)
  const factories = [...modules].sort(([left], [right]) => left.localeCompare(right))
    .map(([moduleId, source]) => {
      const body = source.split('\n').map(line => line ? `      ${line}` : '').join('\n')
      return `    ${JSON.stringify(moduleId)}: function(module, exports, require) {\n${body}\n    }`
    }).join(',\n')

  return `/* Generated from client source modules. Run npm run build:client; do not edit. */
window.__ModuleLoader__.load({
  id: ${JSON.stringify(packageName)},
  factory: (platformRequire) => {
    var React = platformRequire('react')
    const factories = {
${factories}
    }
    const cache = Object.create(null)

    function load(moduleId) {
      if (cache[moduleId]) return cache[moduleId].exports
      if (!factories[moduleId]) throw new Error('Unknown bundled module: ' + moduleId)
      const module = { exports: {} }
      cache[moduleId] = module
      function require(request) {
        if (!request.startsWith('.')) return platformRequire(request)
        const segments = moduleId.split('/').slice(1, -1)
        for (const segment of request.split('/')) {
          if (segment === '..') segments.pop()
          else if (segment !== '.' && segment !== '') segments.push(segment)
        }
        return load('./' + segments.join('/'))
      }
      try {
        factories[moduleId](module, module.exports, require)
      } catch (error) {
        delete cache[moduleId]
        throw error
      }
      return module.exports
    }
    return load('./index.js')
  }
})
`
}
