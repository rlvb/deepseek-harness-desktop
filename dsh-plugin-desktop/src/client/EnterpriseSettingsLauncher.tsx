import { useEffect, useState } from 'react'
import { IconSettingsOutlineMedium, Menu, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { EnterpriseSettingsMenuOwner } from 'dsh-community-market/client'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'desktop.settings.menu.action': { kind: 'list'; scope: 'root'; owner: EnterpriseSettingsMenuOwner }
  }
}

type SettingsLauncherProps = PropsRuntime<'settings.launcher'>
  & PropsRenderSlots<'desktop.settings.menu.action'>
  & PropsLocale<'desktop.settings'>

/** Desktop's lower-left launcher in both the expanded sidebar and compact rail. */
export function EnterpriseSettingsLauncher({
  wide, settingsOpen, openSettings, settingsShortcut, renderSlot, t,
}: SettingsLauncherProps) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  useEffect(() => {
    if (settingsOpen) setOpen(false)
  }, [settingsOpen])
  const label = t('settingsMenu')
  return (
    <Menu
      open={open && !settingsOpen}
      onClose={close}
      side="top"
      portal
      autoFocus
      anchor={<button
        type="button"
        className="dshEnterpriseSettingsLauncher"
        data-wide={wide}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open && !settingsOpen}
        title={wide ? undefined : label}
        onClick={() => setOpen(value => !value)}
      >
        <IconSettingsOutlineMedium />
        {wide && <span>{label}</span>}
      </button>}
    >
      {renderSlot('desktop.settings.menu.action', {
        renderAction: ({ label, icon, onSelect }) => <MenuItemButton icon={icon} onSelect={() => {
          close()
          onSelect()
        }}>{label}</MenuItemButton>,
      })}
      <MenuItemButton icon={<IconSettingsOutlineMedium />} shortcut={settingsShortcut} separatorBefore onSelect={() => {
        close()
        openSettings()
      }}>{label}</MenuItemButton>
    </Menu>
  )
}
