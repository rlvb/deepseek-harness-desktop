import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { isAbsolute, join, normalize } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { assertEnterpriseHomeIsolated } from './enterprise-home.ts'
import { planEnterpriseSessionImport, publishImportFiles, storedSessionId } from './enterprise-session-import.ts'

type JsonRecord = Record<string, unknown>
type WorkspaceDocument = JsonRecord & {
  global: JsonRecord & { workspaceIds: string[] }
  tables: JsonRecord & { workspaces: JsonRecord }
}

const projectOnlyMarker = '.8hcdsh-workspaces-imported'
const historyMarker = '.8hcdsh-project-history-imported'
const unit = { name: 'workspace', version: 2 }
const writeOptions = { mode: 0o600, dirMode: 0o700 }
const info = (path: string) => lstatSync(path, { throwIfNoEntry: false })
const record = (value: unknown): value is JsonRecord => value !== null && typeof value === 'object' && !Array.isArray(value)
const strings = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((entry): entry is string => typeof entry === 'string') : []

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
  if (info(join(enterpriseHome, historyMarker)) || info(join(enterpriseHome, '.8hcdsh-import.json'))) return undefined
  const includeProjects = !info(join(enterpriseHome, projectOnlyMarker))
  const sourceHome = join(userHome, '.dsh')
  const source = readWorkspaceDocument(sourceHome)
  if (source === undefined) return undefined
  const file = join(enterpriseHome, 'storages', 'workspace.json')
  const existing = readWorkspaceDocument(enterpriseHome)
  // Leave an interrupted registry mutation for the SDK to recover at boot.
  if (existing === undefined && info(file)) return undefined
  const priorWorkspace = existing === undefined ? undefined : JSON.stringify(existing)
  const target: WorkspaceDocument = existing ?? {
    unit,
    global: { initialized: false, workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: [] },
    tables: { workspaces: {} },
  }
  const sessions = planEnterpriseSessionImport(sourceHome, enterpriseHome)
  const paths = new Map<string, JsonRecord>()
  const accounted = new Set<string>()
  for (const row of Object.values(target.tables.workspaces)) {
    if (!record(row) || typeof row.path !== 'string') continue
    paths.set(pathKey(row.path), row)
    for (const id of strings(row.sessionIds)) accounted.add(id)
  }
  const assigned = new Set<string>()
  let count = 0
  for (const id of source.global.workspaceIds) {
    if (!Object.hasOwn(source.tables.workspaces, id)) continue
    const row = source.tables.workspaces[id]
    if (!record(row) || typeof row.path !== 'string' || !isAbsolute(row.path) || /[\0\r\n]/u.test(row.path)
      || typeof row.title !== 'string' || typeof row.createdAt !== 'string' || typeof row.updatedAt !== 'string') continue
    const key = pathKey(row.path)
    let destination = paths.get(key)
    if (destination === undefined) {
      if (!includeProjects) continue
      const newId = randomUUID()
      destination = {
        path: row.path, title: row.title, createdAt: row.createdAt, updatedAt: row.updatedAt, sessionIds: [],
      }
      target.tables.workspaces[newId] = destination
      target.global.workspaceIds.push(newId)
      paths.set(key, destination)
      count++
    }
    const imported = []
    for (const session of strings(row.sessionIds)) {
      if (!sessions.available.has(storedSessionId(session)) || accounted.has(session)) continue
      accounted.add(session)
      assigned.add(session)
      imported.push(session)
    }
    if (imported.length > 0) destination.sessionIds = [...strings(destination.sessionIds), ...imported]
  }
  if (count === 0 && assigned.size === 0 && sessions.logs.length === 0) return undefined
  const archived = strings(target.global.archivedSessionIds)
  const pinned = strings(target.global.pinnedSessionIds)
  const archivedSet = new Set(archived)
  const pinnedSet = new Set(pinned)
  for (const id of strings(source.global.archivedSessionIds)) {
    if (assigned.has(id) && !pinnedSet.has(id) && !archivedSet.has(id)) {
      archivedSet.add(id)
      archived.push(id)
    }
  }
  for (const id of strings(source.global.pinnedSessionIds)) {
    if (assigned.has(id) && !archivedSet.has(id) && !pinnedSet.has(id)) {
      pinnedSet.add(id)
      pinned.push(id)
    }
  }
  target.global.archivedSessionIds = archived
  target.global.pinnedSessionIds = pinned
  return { file, target, priorWorkspace, count, sessionCount: assigned.size, sourceHome, sessions }
}

/** Run before the enterprise Host starts, after the user confirms the preview. */
export async function importEnterpriseWorkspaces(userHome: string, enterpriseHome: string): Promise<void> {
  const plan = planEnterpriseWorkspaceImport(userHome, enterpriseHome)
  if (plan === undefined) return
  await publishImportFiles(plan.sourceHome, enterpriseHome, plan.sessions.attachments)
  await publishImportFiles(plan.sourceHome, enterpriseHome, plan.sessions.logs)
  const current = readWorkspaceDocument(enterpriseHome)
  if ((current === undefined && info(plan.file)) || JSON.stringify(current) !== plan.priorWorkspace) {
    throw new Error('Enterprise workspaces changed during import')
  }
  await writeFileAtomic(plan.file, JSON.stringify(plan.target), writeOptions)
  await writeFileAtomic(join(enterpriseHome, historyMarker), new Date().toISOString(), writeOptions)
}
