/** Settings menu entry for the Desktop's existing interactive update flow. */

import { useState } from 'react'
import { MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type { DesktopSettingsApi } from './desktop-settings-api.ts'

/** Native updater capability passed to the sidebar registration. */
export interface DesktopUpdateLauncherInjected {
  readonly api: Pick<DesktopSettingsApi, 'checkForUpdates'>
}

/** Props supplied by the Desktop settings namespace. */
export type DesktopUpdateLauncherProps = PropsLocale<'desktop.settings'> & InjectFace<DesktopUpdateLauncherInjected>

type UpdateActionState = 'idle' | 'busy' | 'failed'

/** Start the same confirmation, download, verification, and install flow as the tray. */
export function DesktopUpdateLauncher({ api, t }: DesktopUpdateLauncherProps) {
  const [state, setState] = useState<UpdateActionState>('idle')
  const label = state === 'busy'
    ? t('updateActionBusy')
    : state === 'failed' ? t('updateActionFailed') : t('updateAction')

  const checkForUpdates = async (): Promise<void> => {
    if (state === 'busy') return
    setState('busy')
    try {
      await api.checkForUpdates()
      setState('idle')
    } catch {
      setState('failed')
    }
  }

  return (
    <MenuItemButton disabled={state === 'busy'} onSelect={() => { void checkForUpdates() }} icon={
      <svg
        width={16}
        height={16}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3v12m0 0 4-4m-4 4-4-4" />
        <path d="M4 17v4h16v-4" />
      </svg>
    }>
      {label}
    </MenuItemButton>
  )
}
