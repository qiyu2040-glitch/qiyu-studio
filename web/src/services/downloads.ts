export type DownloadEntry = {
  id: string; name: string; time: number; dest?: string; url?: string; size?: number
  pending?: boolean; error?: string; legacy?: boolean
}

const localKey = 'qiyu.media-downloads.v1'
const transient = new Map<string, DownloadEntry>()
const notify = (detail = '') => window.dispatchEvent(new CustomEvent('studio-download', {detail}))

export async function requestDownload<T>(url: string, body?: object, direct = false): Promise<T> {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body && {'Content-Type':'application/json'}), ...(direct && {'X-Qiyu-Download':'save'}) },
    body: body && JSON.stringify(body),
    cache: 'no-store',
  })
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw Error('下载服务未更新，请关闭工作台后台后重新启动')
  }
  const result = await response.json()
  if (!response.ok) throw Error(result.error || '下载失败')
  return result
}

export function legacyEntries(): DownloadEntry[] {
  try {
    const old: DownloadEntry[] = JSON.parse(localStorage.getItem(localKey) || '[]')
    return old.filter(e => e.url && /^\/(media|exports)\//.test(e.url)).map((e, i) =>
      ({...e, id: 'legacy-' + e.time + '-' + i, legacy: true}))
  } catch { return [] }
}

export async function removeDownloads(entries: DownloadEntry[]) {
  const deleted = new Set(entries.filter(e => !e.pending).map(e => e.id))
  const ids = [...deleted].filter(id => !id.startsWith('legacy-') && !transient.has(id))
  if (ids.length) await requestDownload('/api/downloads/remove', {ids})
  const old = legacyEntries().filter(e => !deleted.has(e.id))
  if (old.length) localStorage.setItem(localKey, JSON.stringify(old))
  else localStorage.removeItem(localKey)
  deleted.forEach(id => transient.delete(id))
  notify()
}

export function currentDownloads() { return [...transient.values()] }

export async function trackDownload<T>(name: string, task: () => Promise<T>, url?: string) {
  const id = crypto.randomUUID()
  const entry = {id, name, time: Date.now(), url}
  transient.set(id, {...entry, pending: true})
  notify()
  try {
    const result = await task()
    transient.delete(id)
    notify('saved')
    return result
  } catch (err) {
    transient.set(id, {...entry, error: (err as Error).message})
    notify()
    throw err
  }
}

// During an in-place update the desktop server may still be rendering with the previous build.
export async function legacyServer() {
  return (await fetch('/api/downloads', {method:'HEAD',cache:'no-store'})).status === 404
}

export function browserSave(source: Blob | string, name: string) {
  const a = document.createElement('a')
  a.href = typeof source === 'string' ? source : URL.createObjectURL(source)
  a.download = name
  a.click()
  if (typeof source !== 'string') setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}

function report(error: Error) {
  window.dispatchEvent(new CustomEvent('studio-download-error', {detail:error.message}))
}

export async function saveJSON(name: string, blob: Blob) {
  if (await legacyServer()) return browserSave(blob, name)
  return trackDownload(name, async () =>
    requestDownload('/api/downloads/json', {name, content:await blob.text()}))
}

export async function saveLink(href: string, name = '') {
  const { pathname, search, origin } = new URL(href, location.href)
  if (origin !== location.origin) throw Error('仅支持本地工作台文件')
  const media = /^\/(media|exports)\//.test(pathname)
  const path = decodeURIComponent(pathname)
  const archive = /^\/api\/(backup\/export-zip|v2\/download\/[^/]+|expressions\/export)$/.test(pathname)
  const label = name || (media ? path.split('/').pop()! : archive ? '导出压缩包' : '导出 JSON')
  return trackDownload(label, async () => {
    if (media) {
      const entry = await requestDownload<DownloadEntry>('/api/local-download', {url:path, name})
      if (!entry.id) {
        if (!entry.dest) browserSave(href, name)
        const old = {name:entry.dest?.split(/[\\/]/).pop() || label, url:pathname, time:Date.now(), dest:entry.dest}
        localStorage.setItem(localKey, JSON.stringify([old, ...legacyEntries()]))
      }
      return entry
    }
    if (await legacyServer()) return browserSave(href, name)
    if (archive) return requestDownload(pathname + search, undefined, true)
    const res = await fetch(pathname + search, {cache:'no-store'})
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw Error('导出失败，请检查源文件')
    const disposition = res.headers.get('content-disposition') || ''
    const utf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
    const attachment = utf8 ? decodeURIComponent(utf8) : disposition.match(/filename="([^"]+)"/)?.[1]
    const filename = name || attachment || path.split('/').pop() + '.json'
    return requestDownload('/api/downloads/json', {name:filename, content:await res.text()})
  }, media ? path : undefined)
}

export function installDownloads(onError: (message:string) => void) {
  window.addEventListener('studio-download-error', e => onError((e as CustomEvent<string>).detail))
  document.addEventListener('click', event => {
    const a = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[download]') : null
    if (!a || a.dataset.saveFirst || a.origin !== location.origin ||
      !/^\/(media\/|exports\/|api\/(backup\/export|workflows\/|custom-workflows\/export|v2\/download\/|expressions\/export|local\/recipe\/))/.test(a.pathname)) return
    event.preventDefault()
    saveLink(a.href, a.download).catch(report)
  }, true)
}

export const downloadJSON = (name:string, blob:Blob) => void saveJSON(name, blob).catch(report)
export const downloadLink = (href:string, name?:string) => void saveLink(href, name).catch(report)
