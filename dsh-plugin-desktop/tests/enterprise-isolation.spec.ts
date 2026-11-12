import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { assertEnterpriseHomeIsolated, resolveEnterpriseHome } from '../src/enterprise-home.ts'
import { importEnterpriseHome } from '../src/enterprise-home-import.ts'
import { installerLegacyImportPaths } from '../src/installer-legacy-import.ts'
import { importEnterpriseWorkspaces, planEnterpriseWorkspaceImport } from '../src/enterprise-workspace-import.ts'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
function fixture() { const root = mkdtempSync(join(tmpdir(), '8hcdsh-import-')); roots.push(root); return root }

describe('enterprise data isolation', () => {
  it('ignores public DSH_HOME even when the public home has real data', () => {
    const user = fixture()
    mkdirSync(join(user, '.dsh'))
    writeFileSync(join(user, '.dsh', 'settings.yaml'), 'public: true')
    expect(resolveEnterpriseHome({ DSH_HOME: join(user, '.dsh') }, user)).toBe(resolve(user, '.8hcdsh'))
    expect(readFileSync(join(user, '.dsh', 'settings.yaml'), 'utf8')).toBe('public: true')
  })
  it('accepts the dedicated override but blocks shared homes and their descendants', () => {
    const user = fixture()
    expect(resolveEnterpriseHome({ H8CDSH_HOME: join(user, 'enterprise') }, user)).toBe(join(user, 'enterprise'))
    for (const name of ['.dsh', '.dsh-beta', '.dsh-next']) {
      expect(() => assertEnterpriseHomeIsolated(join(user, name, 'profiles'), user)).toThrow('cannot share')
    }
    expect(() => assertEnterpriseHomeIsolated(user, user)).toThrow('cannot share')
  })
  it('rejects a filesystem alias to the public home', () => {
    const user = fixture()
    mkdirSync(join(user, '.dsh'))
    symlinkSync(join(user, '.dsh'), join(user, 'alias'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(() => assertEnterpriseHomeIsolated(join(user, 'alias'), user)).toThrow('cannot share')
  })
})

describe('explicit enterprise import', () => {
  it('offers missing legacy projects even after the enterprise workspace storage was initialized', async () => {
    const user = fixture(), source = join(user, '.dsh'), target = join(user, '.8hcdsh')
    const workspaceFile = (home: string) => join(home, 'storages', 'workspace.json')
    const workspace = (path: string, title: string, sessionIds: string[]) => ({
      path, title, sessionIds, createdAt: '2026-11-12T00:00:00.000Z', updatedAt: '2026-11-12T00:00:00.000Z',
    })
    const shared = workspace(join(user, 'shared'), 'Enterprise title', ['enterprise-session'])
    const legacy = workspace(join(user, 'old-project'), 'Legacy project', ['legacy-session'])
    const snapshot = (workspaces: Record<string, ReturnType<typeof workspace>>) => ({
      unit: { name: 'workspace', version: 2 },
      global: { initialized: true, workspaceIds: Object.keys(workspaces), archivedSessionIds: [], pinnedSessionIds: [] },
      tables: { workspaces },
    })
    const sourceContent = JSON.stringify(snapshot({ shared, legacy }))
    const targetContent = JSON.stringify(snapshot({ shared }))
    for (const home of [source, target]) mkdirSync(join(home, 'storages'), { recursive: true })
    writeFileSync(workspaceFile(source), sourceContent)
    writeFileSync(workspaceFile(target), targetContent)
    writeFileSync(join(target, '.credentials.yaml'), 'fixture credential')
    expect(planEnterpriseWorkspaceImport(user, target)?.count).toBe(1)
    expect(readFileSync(workspaceFile(target), 'utf8')).toBe(targetContent)
    await importEnterpriseWorkspaces(user, target)
    const imported = JSON.parse(readFileSync(workspaceFile(target), 'utf8'))
    expect(imported.global.workspaceIds).toHaveLength(2)
    expect(imported.tables.workspaces.shared).toEqual(shared)
    expect(imported.tables.workspaces[imported.global.workspaceIds[1]]).toEqual({ ...legacy, sessionIds: [] })
    expect(readFileSync(workspaceFile(source), 'utf8')).toBe(sourceContent)
    expect(readFileSync(join(target, '.credentials.yaml'), 'utf8')).toBe('fixture credential')
    expect(planEnterpriseWorkspaceImport(user, target)).toBeUndefined()
  })

  it('backfills session history and attachments after a projects-only import', async () => {
    const user = fixture(), source = join(user, '.dsh'), target = join(user, '.8hcdsh')
    const workspaceFile = (home: string) => join(home, 'storages', 'workspace.json')
    const snapshot = (id: string, title: string, sessionIds: string[], archivedSessionIds: string[], pinnedSessionIds: string[]) => ({
      unit: { name: 'workspace', version: 2 },
      global: { initialized: true, workspaceIds: [id], archivedSessionIds, pinnedSessionIds },
      tables: { workspaces: { [id]: {
        path: join(user, 'shared'), title, sessionIds, createdAt: '2026-11-12T00:00:00.000Z', updatedAt: '2026-11-12T00:00:00.000Z',
      } } },
    })
    const put = (home: string, path: string[], content: string) => {
      mkdirSync(join(home, ...path.slice(0, -1)), { recursive: true })
      writeFileSync(join(home, ...path), content)
    }
    const log = (id: string, version = 4) => ['sessions', '--shared--', id, `session.v${version}.jsonl.zstd`]
    const attachment = ['attachments', 'v1', 'files', '12', 'digest', 'report.pdf']
    const sourceIndex = JSON.stringify(snapshot('original', 'Old title', ['old', 'common', 'old-pinned', 'missing'], ['old'], ['old-pinned']))
    const targetIndex = JSON.stringify(snapshot('enterprise', 'Current title', ['common'], [], ['common']))
    put(source, ['storages', 'workspace.json'], sourceIndex)
    put(target, ['storages', 'workspace.json'], targetIndex)
    put(target, ['.8hcdsh-workspaces-imported'], 'old marker')
    put(source, log('old', 3), 'obsolete generation')
    put(source, log('old'), 'latest history')
    put(source, log('old-pinned'), 'already published history')
    put(target, log('old-pinned'), 'already published history')
    put(source, log('common'), 'original common history')
    put(target, log('common'), 'enterprise common history')
    put(source, log('subagent'), 'referenced history')
    put(source, attachment, 'attachment bytes')
    put(source, ['attachments', 'v1', 'tmp', 'upload.tmp'], 'incomplete attachment')

    expect(planEnterpriseWorkspaceImport(user, target)).toMatchObject({ count: 0, sessionCount: 2 })
    expect(readFileSync(workspaceFile(target), 'utf8')).toBe(targetIndex)
    await importEnterpriseWorkspaces(user, target)
    expect(readFileSync(workspaceFile(source), 'utf8')).toBe(sourceIndex)
    expect(readFileSync(join(target, ...log('old')), 'utf8')).toBe('latest history')
    expect(readFileSync(join(target, ...log('common')), 'utf8')).toBe('enterprise common history')
    expect(readFileSync(join(target, ...log('subagent')), 'utf8')).toBe('referenced history')
    expect(readFileSync(join(target, ...attachment), 'utf8')).toBe('attachment bytes')
    expect(existsSync(join(target, ...log('old', 3)))).toBe(false)
    expect(existsSync(join(target, 'attachments', 'v1', 'tmp'))).toBe(false)
    expect(JSON.parse(readFileSync(workspaceFile(target), 'utf8'))).toEqual(
      snapshot('enterprise', 'Current title', ['common', 'old', 'old-pinned'], ['old'], ['common', 'old-pinned']),
    )
    expect(planEnterpriseWorkspaceImport(user, target)).toBeUndefined()
  })

  it('offers installer migration only for detected legacy data and an unused enterprise home', () => {
    const user = fixture(), source = join(user, '.dsh'), target = join(user, '.8hcdsh'), appData = join(user, 'AppData')
    mkdirSync(source)
    expect(installerLegacyImportPaths(user, appData, {})).toBeUndefined()
    writeFileSync(join(source, 'settings.yaml'), 'private: true')
    expect(installerLegacyImportPaths(user, appData, { DSH_HOME: source })).toEqual({ source, target })
    expect(installerLegacyImportPaths(user, appData, { H8CDSH_HOME: join(user, 'custom') })).toBeUndefined()
    const dataDirectoryState = join(appData, '8HCDSH Desktop', 'data-directory')
    mkdirSync(dataDirectoryState, { recursive: true })
    writeFileSync(join(dataDirectoryState, 'state.json'), '{}')
    expect(installerLegacyImportPaths(user, appData, {})).toBeUndefined()
    importEnterpriseHome(source, target, true)
    expect(installerLegacyImportPaths(user, join(user, 'unused'), {})).toBeUndefined()
  })
  it('rejects a target alias without changing its destination', () => {
    const root = fixture(), source = join(root, 'legacy'), destination = join(root, 'empty'), target = join(root, 'alias')
    mkdirSync(source)
    mkdirSync(destination)
    writeFileSync(join(source, 'settings.yaml'), 'private: true')
    symlinkSync(destination, target, process.platform === 'win32' ? 'junction' : 'dir')
    expect(() => importEnterpriseHome(source, target, true)).toThrow('ordinary directory')
    expect(existsSync(join(destination, 'settings.yaml'))).toBe(false)
  })
  it('previews without writes and copies credentials/data without runtime modules or source changes', () => {
    const root = fixture(), source = join(root, 'legacy'), target = join(root, 'enterprise')
    mkdirSync(join(source, 'profiles', 'desktop', 'node_modules'), { recursive: true })
    writeFileSync(join(source, '.credentials.yaml'), 'TEST_KEY: example')
    writeFileSync(join(source, 'profiles', 'desktop', 'node_modules', 'old.js'), 'old runtime')
    const preview = importEnterpriseHome(source, target)
    expect(preview).toMatchObject({ applied: false, files: 1, skipped: 1 })
    expect(existsSync(target)).toBe(false)
    expect(importEnterpriseHome(source, target, true).applied).toBe(true)
    expect(readFileSync(join(target, '.credentials.yaml'), 'utf8')).toBe('TEST_KEY: example')
    expect(existsSync(join(target, 'profiles', 'desktop', 'node_modules'))).toBe(false)
    expect(readFileSync(join(source, '.credentials.yaml'), 'utf8')).toBe('TEST_KEY: example')
    expect(() => importEnterpriseHome(source, target, true)).toThrow('empty')
    expect(() => importEnterpriseHome(source, join(source, 'nested'), true)).toThrow('separate')
  })
})
