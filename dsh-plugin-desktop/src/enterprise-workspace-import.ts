import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { isAbsolute, join, normalize } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { assertEnterpriseHomeIsolated } from './enterprise-home.ts'

type JsonRecord = Record<string, unknown>
type WorkspaceDocument = JsonRecord & {
  global: JsonRecord & { workspaceIds: string[] }
  tables: JsonRecord & { workspaces: JsonRecord }
}

const marker = '.8hcdsh-workspaces-imported'
const unit = { name: 'workspace', version: 2 }
const writeOptions = { mode: 0o600, dirMode: 0o700 }
const info = (path: string) => lstatSync(path, { throwIfNoEntry: false })
const record = (value: unknown): value is JsonRecord => value !== null && typeof value === 'object' && !Array.isArray(value)

function readWorkspaceDocument(home: string): WorkspaceDocument | undefined {
  const storage = join(home, 'storages')
  for (const directory of [home, storage]) {
    const entry = info(directory)
    if (entry === undefined) return undefined
    if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('Workspace storage must be an ordinary directory')
  }
  const file = join(storage, 'workspace.json')
  const entry = info(file)
  if (entry === undefined) return undefined
  if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('Workspace storage must be a regular file')
  const document: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!record(document) || !record(document.unit) || document.unit.name !== unit.name || document.unit.version !== unit.version
    || !record(document.global) || !Array.isArray(document.global.workspaceIds)
    || document.global.workspaceIds.some(id => typeof id !== 'string')
    || !record(document.tables) || !record(document.tables.workspaces)) {
    throw new Error('Unsupported Workspace storage format')
  }
  if (document.global.pendingMutation !== undefined) return undefined
  return document as WorkspaceDocument
}

function pathKey(path: string): string {
  const key = normalize(path)
  return process.platform === 'win32' ? key.toLowerCase() : key
}

export function planEnterpriseWorkspaceImport(userHome: string, enterpriseHome: string) {
  assertEnterpriseHomeIsolated(enterpriseHome, userHome)
  if (info(join(enterpriseHome, marker)) || info(join(enterpriseHome, '.8hcdsh-import.json'))) return undefined
  const source = readWorkspaceDocument(join(userHome, '.dsh'))
  if (source === undefined) return undefined
  const file = join(enterpriseHome, 'storages', 'workspace.json')
  const existing = readWorkspaceDocument(enterpriseHome)
  // Leave an interrupted registry mutation for the SDK to recover at boot.
  if (existing === undefined && info(file)) return undefined
  const target: WorkspaceDocument = existing ?? {
    unit,
    global: { initialized: false, workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: [] },
    tables: { workspaces: {} },
  }
  const paths = new Set(Object.values(target.tables.workspaces).flatMap(row =>
    record(row) && typeof row.path === 'string' ? [pathKey(row.path)] : []))
  let count = 0
  for (const id of source.global.workspaceIds) {
    if (!Object.hasOwn(source.tables.workspaces, id)) continue
    const row = source.tables.workspaces[id]
    if (!record(row) || typeof row.path !== 'string' || !isAbsolute(row.path) || /[\0\r\n]/u.test(row.path)
      || typeof row.title !== 'string' || typeof row.createdAt !== 'string' || typeof row.updatedAt !== 'string') continue
    const key = pathKey(row.path)
    if (paths.has(key)) continue
    paths.add(key)
    const newId = randomUUID()
    target.tables.workspaces[newId] = {
      path: row.path, title: row.title, createdAt: row.createdAt, updatedAt: row.updatedAt, sessionIds: [],
    }
    target.global.workspaceIds.push(newId)
    count++
  }
  return count > 0 ? { file, target, count } : undefined
}

/** Run before the enterprise Host starts, after the user confirms the preview. */
export async function importEnterpriseWorkspaces(userHome: string, enterpriseHome: string): Promise<number> {
  const plan = planEnterpriseWorkspaceImport(userHome, enterpriseHome)
  if (plan === undefined) return 0
  await writeFileAtomic(plan.file, JSON.stringify(plan.target), writeOptions)
  await writeFileAtomic(join(enterpriseHome, marker), new Date().toISOString(), writeOptions)
  return plan.count
}
