import type { ReactNode } from 'react'

/** Render a row that dismisses the settings menu before running the action. */
export interface EnterpriseSettingsMenuOwner {
  renderAction: (action: { label: string; icon?: ReactNode; onSelect: () => void }) => ReactNode
}

/** Optional action surface supplied by 8HCDSH Desktop. */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'desktop.settings.menu.action': {
      kind: 'list'
      scope: 'root'
      owner: EnterpriseSettingsMenuOwner
    }
  }
}
