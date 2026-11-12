/** Administrator-operated migration; preview unless --apply is explicitly supplied. */
import { importEnterpriseHome } from '../src/enterprise-home-import.ts'

const args = process.argv.slice(2)
try {
  let source: string | undefined
  let target: string | undefined
  let apply = false
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--apply') apply = true
    else if (arg === '--from' || arg === '--to') {
      const value = args[++index]
      if (!value || value.startsWith('--')) throw new Error(`Missing ${arg} path`)
      if (arg === '--from') source = value
      else target = value
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  if (source === undefined) throw new Error('Usage: node scripts/import-enterprise-home.ts --from <legacy-home> [--to <empty-enterprise-home>] [--apply]')
  console.log(JSON.stringify(importEnterpriseHome(source, target, apply), null, 2))
} catch (cause) {
  console.error(cause instanceof Error ? cause.message : String(cause))
  process.exitCode = 1
}
