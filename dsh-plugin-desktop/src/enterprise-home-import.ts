/** Explicit, copy-only import from a legacy DSH home into an empty enterprise home. */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { assertEnterpriseHomeIsolated, canonicalEnterprisePath, resolveEnterpriseHome } from './enterprise-home.ts'

export interface EnterpriseImportReport {
  source: string
  target: string
  files: number
  bytes: number
  skipped: number
  applied: boolean
}

/** Preview by default. Never overwrite a populated target, follow links, or mutate the source. */
export function importEnterpriseHome(sourcePath: string, targetPath = resolveEnterpriseHome(), apply = false): EnterpriseImportReport {
  const source = realpathSync.native(resolve(sourcePath))
  const requestedTarget = resolve(targetPath)
  try {
    if (lstatSync(requestedTarget).isSymbolicLink()) throw new Error('Import target must be absent or an empty ordinary directory')
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
  }
  const target = canonicalEnterprisePath(requestedTarget)
  assertEnterpriseHomeIsolated(target)
  if (!lstatSync(source).isDirectory()) throw new Error('Import source must be a directory')
  const normalize = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value
  const contains = (parent: string, child: string) => {
    const suffix = relative(normalize(parent), normalize(child))
    return suffix === '' || (suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix))
  }
  if (contains(source, target) || contains(target, source)) throw new Error('Import source and target must be separate')
  const assertEmptyTarget = () => {
    if (!existsSync(target)) return
    const info = lstatSync(target)
    if (!info.isDirectory() || info.isSymbolicLink() || readdirSync(target).length !== 0) {
      throw new Error('Import target must be absent or an empty ordinary directory')
    }
  }
  assertEmptyTarget()
  const report: EnterpriseImportReport = { source, target, files: 0, bytes: 0, skipped: 0, applied: false }
  const staging = join(dirname(target), `.${basename(target)}.import-${randomUUID()}`)
  const scan = (input: string, output: string | undefined) => {
    for (const entry of readdirSync(input, { withFileTypes: true })) {
      const from = join(input, entry.name)
      if (entry.isSymbolicLink() || ['node_modules', '.dsh-module-fallback', '.git', 'dsh-acl-locks', 'node-compile-cache'].includes(entry.name)
        || /\.(?:pid|sock|lock)$/u.test(entry.name)) { report.skipped++; continue }
      const info = lstatSync(from)
      if (info.isSymbolicLink()) { report.skipped++; continue }
      const to = output === undefined ? undefined : join(output, entry.name)
      if (info.isDirectory()) {
        if (to !== undefined) mkdirSync(to, { mode: 0o700 })
        scan(from, to)
      } else if (info.isFile()) {
        report.files++
        report.bytes += info.size
        if (to !== undefined) copyFileSync(from, to)
      } else throw new Error('Import source contains an unsupported special file')
    }
  }
  if (!apply) { scan(source, undefined); return report }
  // This exact random sibling is owned by this import; cleanup never touches source or target.
  mkdirSync(staging, { mode: 0o700 })
  try {
    scan(source, staging)
    writeFileSync(join(staging, '.8hcdsh-import.json'), JSON.stringify({ source, importedAt: new Date().toISOString() }), { mode: 0o600 })
    assertEmptyTarget()
    if (existsSync(target)) rmdirSync(target)
    renameSync(staging, target)
    report.applied = true
    return report
  } catch (cause) {
    rmSync(staging, { recursive: true, force: true })
    throw cause
  }
}
