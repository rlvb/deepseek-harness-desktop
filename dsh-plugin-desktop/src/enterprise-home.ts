/** Host-only enterprise data boundary. Do not import this module in a renderer. */
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { ENTERPRISE_IDENTITY } from './enterprise-identity.ts'

/** Resolve existing ancestors too, so a junction or short Windows path cannot hide a shared home. */
export function canonicalEnterprisePath(path: string): string {
  const absolute = resolve(path)
  try { return realpathSync.native(absolute) } catch (cause) {
    if (!['ENOENT', 'ENOTDIR'].includes((cause as NodeJS.ErrnoException).code ?? '')) throw cause
    const parent = dirname(absolute)
    return parent === absolute ? absolute : join(canonicalEnterprisePath(parent), relative(parent, absolute))
  }
}

function overlaps(left: string, right: string): boolean {
  const normalize = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value
  const contains = (parent: string, child: string) => {
    const suffix = relative(normalize(parent), normalize(child))
    return suffix === '' || (suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix))
  }
  return contains(left, right) || contains(right, left)
}

/** Refuse public default homes, including descendants, parents and filesystem aliases. */
export function assertEnterpriseHomeIsolated(home: string, userHome: string = homedir()): void {
  if (!isAbsolute(home) || /[\0\r\n]/u.test(home)) throw new Error('8HCDSH data directory must be an absolute path without control characters')
  const target = canonicalEnterprisePath(home)
  for (const name of ['.dsh', '.dsh-beta', '.dsh-next']) {
    if (overlaps(target, canonicalEnterprisePath(join(userHome, name)))) {
      throw new Error(`8HCDSH cannot share the public DSH data directory (${name}); import a copy into a separate directory instead`)
    }
  }
}

/** Public DSH_HOME is deliberately ignored at the enterprise entry boundary. */
export function resolveEnterpriseHome(environment: NodeJS.ProcessEnv = process.env, userHome: string = homedir()): string {
  const configured = environment[ENTERPRISE_IDENTITY.homeEnvironment]?.trim()
  const home = configured || join(userHome, ENTERPRISE_IDENTITY.homeDirectoryName)
  assertEnterpriseHomeIsolated(home, userHome)
  return resolve(home)
}
