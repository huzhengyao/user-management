/** Resolve a host-owned login URL without reading private tokens or files. */
export function createHostEntryResolver(ctx, legacyBuilder = () => null) {
  return (origin) => {
    const entries = []
    const web = typeof ctx.get === 'function' ? ctx.get('webServer') : ctx.webServer
    // dsh 0.3 publishes authenticated entries through this synchronous event.
    if (web && typeof ctx.emit === 'function') {
      ctx.emit(web, 'webserver/entry-url', origin, entries)
    }
    const candidates = entries.map(entry => entry.url)
    const legacy = legacyBuilder()
    if (typeof legacy === 'function') candidates.push(legacy(origin))
    for (const candidate of candidates) {
      try {
        const url = new URL(candidate)
        // Credentials may only be exchanged with the configured upstream.
        if (url.origin === new URL(origin).origin && url.pathname === '/' &&
            url.searchParams.getAll('token').length === 1 && url.searchParams.get('token')) {
          return url.href
        }
      } catch { /* Ignore unrelated or malformed entry contributions. */ }
    }
    return null
  }
}
