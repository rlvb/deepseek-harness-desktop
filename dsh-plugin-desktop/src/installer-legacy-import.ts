/** Installed Node entry used by the interactive Windows installer. */
import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importEnterpriseHome } from './enterprise-home-import.ts'
import { resolveEnterpriseHome } from './enterprise-home.ts'
import { ENTERPRISE_IDENTITY } from './enterprise-identity.ts'

function pathInfo(path: string) {
  return lstatSync(path, { throwIfNoEntry: false })
}

/** Offer the old shared Home only when the default enterprise Home is unused. */
export function installerLegacyImportPaths(userHome: string, appData: string, environment: NodeJS.ProcessEnv) {
  if (environment[ENTERPRISE_IDENTITY.homeEnvironment]?.trim()) return undefined
  if (pathInfo(join(appData, ENTERPRISE_IDENTITY.productName, 'data-directory', 'state.json'))) return undefined
  const source = join(userHome, '.dsh')
  const sourceInfo = pathInfo(source)
  if (!sourceInfo?.isDirectory() || sourceInfo.isSymbolicLink()
    || relative(realpathSync.native(userHome), realpathSync.native(source)) !== '.dsh') return undefined
  const hasData = ['settings.yaml', '.credentials.yaml', 'cordis.patch.yml'].some(name => pathInfo(join(source, name))?.isFile())
    || ['profiles', 'sessions'].some(name => {
      const path = join(source, name)
      const info = pathInfo(path)
      return info?.isDirectory() && !info.isSymbolicLink() && readdirSync(path).length > 0
    })
  if (!hasData) return undefined
  const target = resolveEnterpriseHome({}, userHome)
  const targetInfo = pathInfo(target)
  if (targetInfo && (!targetInfo.isDirectory() || targetInfo.isSymbolicLink() || readdirSync(target).length > 0)) return undefined
  return { source, target }
}

function run(mode: string | undefined): number {
  if (mode !== '--check' && mode !== '--copy') return 1
  if (process.platform !== 'win32' || !process.env.APPDATA) return 2
  const paths = installerLegacyImportPaths(homedir(), process.env.APPDATA, process.env)
  if (!paths) return 2
  if (mode === '--copy') importEnterpriseHome(paths.source, paths.target, true)
  return 0
}

if (process.argv[1] && relative(fileURLToPath(import.meta.url), process.argv[1]) === '') {
  try { process.exitCode = run(process.argv[2]) }
  catch { process.exitCode = 1 }
}
