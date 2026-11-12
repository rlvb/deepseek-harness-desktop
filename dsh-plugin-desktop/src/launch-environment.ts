import type { LaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { ENTERPRISE_IDENTITY } from './enterprise-identity.ts'

export function withDesktopDshHome(
  environment: LaunchEnvironmentSnapshot,
  homeDir: string,
): LaunchEnvironmentSnapshot {
  const entry = Object.freeze({ value: homeDir, source: 'process' as const })
  const isHome = (name: string) => ['DSH_HOME', ENTERPRISE_IDENTITY.homeEnvironment].includes(name.toUpperCase())
  return Object.freeze({
    get: (name: string) => isHome(name) ? entry : environment.get(name),
    getFrom: (name: string, sources: Parameters<LaunchEnvironmentSnapshot['getFrom']>[1]) => {
      return isHome(name) && sources.includes('process')
        ? entry
        : environment.getFrom(name, sources)
    },
  })
}
