import { randomUUID } from 'node:crypto'
import { lstatSync, readdirSync } from 'node:fs'
import { copyFile, link, mkdir, rm } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'

export interface ImportFile { source: string; target: string }
type Compression = 'zstd' | 'none'
type SessionArtifact = { project: string; id: string; name: string; version: number; compression: Compression }
const generationName = /^session(?:\.v([1-9][0-9]*))?\.jsonl(\.zstd)?$/u
const objectStores = new Set(['objects', 'file-objects', 'files', 'request-images'])

export function importDirectoryExists(path: string): boolean {
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (entry === undefined) return false
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('Import storage must be an ordinary directory')
  return true
}

const entries = (path: string) => importDirectoryExists(path) ? readdirSync(path, { withFileTypes: true }) : []
const directoryNames = (path: string) => entries(path).filter(entry => entry.isDirectory() && !entry.isSymbolicLink())
  .map(entry => entry.name)
const idKey = (id: string) => process.platform === 'win32' ? id.toLowerCase() : id

function sessionArtifacts(home: string): Map<string, SessionArtifact[]> {
  const root = join(home, 'sessions')
  const artifacts = new Map<string, SessionArtifact[]>()
  for (const project of directoryNames(root)) {
    for (const id of directoryNames(join(root, project))) {
      for (const entry of entries(join(root, project, id))) {
        const match = generationName.exec(entry.name)
        if (match === null || !entry.isFile() || entry.isSymbolicLink()) continue
        const version = Number(match[1] ?? 0)
        if (!Number.isSafeInteger(version)) continue
        const key = idKey(id)
        const artifact: SessionArtifact = { project, id, name: entry.name, version, compression: match[2] ? 'zstd' : 'none' }
        const sameId = artifacts.get(key)
        if (sameId === undefined) artifacts.set(key, [artifact])
        else sameId.push(artifact)
      }
    }
  }
  return artifacts
}

function attachmentFiles(source: string, target: string): ImportFile[] {
  const root = join(source, 'attachments')
  const files: ImportFile[] = []
  if (!importDirectoryExists(root)) return files
  const collect = (path: string): void => {
    for (const entry of entries(path)) {
      if (entry.isSymbolicLink()) continue
      const input = join(path, entry.name)
      if (entry.isDirectory()) collect(input)
      else if (entry.isFile() && !entry.name.endsWith('.tmp')) {
        files.push({ source: input, target: join(target, 'attachments', relative(root, input)) })
      }
    }
  }
  for (const name of directoryNames(join(root, 'v1'))) {
    if (objectStores.has(name)) collect(join(root, 'v1', name))
  }
  return files
}

export function planEnterpriseSessionImport(source: string, target: string) {
  const old = sessionArtifacts(source)
  const existing = sessionArtifacts(target)
  const targetEncodings = new Set([...existing.values()].flatMap(artifacts => artifacts.map(artifact => artifact.compression)))
  const compression = targetEncodings.size === 1 ? [...targetEncodings][0] : 'zstd'
  const logs: ImportFile[] = []
  const available = new Set<string>()
  for (const [id, artifacts] of old) {
    // A directory is the unit of identity. Import its latest complete generation
    // and leave duplicate IDs or mixed encodings to the original installation.
    if (new Set(artifacts.map(artifact => artifact.project)).size !== 1
      || new Set(artifacts.map(artifact => artifact.compression)).size !== 1) continue
    const latest = artifacts.reduce((a, b) => a.version > b.version ? a : b)
    if (latest.version > SESSION_FORMAT_VERSION || latest.compression !== compression || targetEncodings.size > 1) continue
    const alreadyPresent = existing.get(id)
    if (alreadyPresent === undefined) {
      const path = ['sessions', latest.project, latest.id, latest.name]
      logs.push({ source: join(source, ...path), target: join(target, ...path) })
    } else if (alreadyPresent.some(artifact => idKey(artifact.project) !== idKey(latest.project))) {
      continue
    }
    available.add(latest.id)
  }
  // Attachments are content-addressed and shared by logs, including fork ancestors.
  return { logs, available, attachments: available.size > 0 ? attachmentFiles(source, target) : [] }
}

export function storedSessionId(id: string): string {
  if (id === '.' || id === '..') return id.replaceAll('.', '~002E')
  return id.replace(/[^A-Za-z0-9._-]/g, character => '~' + character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'))
}

/** Copy to a sibling, then publish a complete file without replacing any existing object. */
export async function publishImportFiles(sourceHome: string, targetHome: string, files: readonly ImportFile[]): Promise<void> {
  for (const file of files) {
    let sourceDirectory = sourceHome
    for (const segment of relative(sourceHome, dirname(file.source)).split(sep)) {
      sourceDirectory = join(sourceDirectory, segment)
      if (!importDirectoryExists(sourceDirectory)) throw new Error('Old DSH history changed during import')
    }
    let targetDirectory = targetHome
    for (const segment of ['', ...relative(targetHome, dirname(file.target)).split(sep)]) {
      targetDirectory = join(targetDirectory, segment)
      if (!importDirectoryExists(targetDirectory)) await mkdir(targetDirectory, { recursive: true, mode: 0o700 })
    }
    const current = lstatSync(file.target, { throwIfNoEntry: false })
    if (current?.isFile() && !current.isSymbolicLink()) continue
    if (current !== undefined) throw new Error('Enterprise history destination is not a regular file')
    const before = lstatSync(file.source)
    if (!before.isFile() || before.isSymbolicLink()) throw new Error('Old DSH history changed during import')
    const staging = join(targetDirectory, `.8hcdsh-history-${randomUUID()}.tmp`)
    try {
      await copyFile(file.source, staging)
      const after = lstatSync(file.source)
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ino !== before.ino) {
        throw new Error('Old DSH history changed during import')
      }
      await link(staging, file.target)
    } finally {
      await rm(staging, { force: true })
    }
  }
}
