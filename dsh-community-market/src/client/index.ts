import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { createElement } from 'react'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { MarketLocaleKey } from './locales.js'
import { InternalMarketLauncher, MarketLauncher, MarketStoreIcon } from './MarketLauncher.js'
import { MarketOverlay } from './MarketOverlay.js'
import { MarketSettingsTab } from './MarketSettingsTab.js'
import { createMarketViewStore } from './market-view-store.js'
import { en, zh } from './locales.js'
import { installMarketStyles } from './styles.js'
export type { EnterpriseSettingsMenuOwner } from './settings-menu.js'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'community-market': MarketLocaleKey
  }
  // dsh 0.2.3 removed Settings → Built-in plugins with its tab slot; the earlier releases the market still serves declare
  // it at runtime. `slots.inject` registers the tab only where a release declares the slot, so a 0.2.3 page keeps the
  // sidebar launcher alone.
  interface SlotMap {
    'settings.plugins.tab': { kind: 'list'; scope: 'root'; owner: { children?: never } }
  }
}

export const inject = ['slots', 'locale']
export const NS = 'community-market'

export function apply(ctx: ClientContext): void {
  const marketView = createMarketViewStore()
  const readLocale = () => ctx.locale.getLocale().active
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'community-market: dictionaries')
  ctx.effect(() => installMarketStyles(), 'community-market: styles')
  ctx.slots.inject('settings.plugins.tab', () => ctx.slots.register({
    name: 'settings.plugins.tab',
    id: 'community-market',
    order: 20,
    label: () => ctx.locale.bind(NS)('tab'),
    locale: NS,
    inject: () => ({ readLocale }),
  }, MarketSettingsTab))
  const enterpriseMenu = typeof window !== 'undefined'
    && (window as Window & { dshDesktopSetup?: { enterpriseSettingsMenu?: boolean } })
      .dshDesktopSetup?.enterpriseSettingsMenu === true
  if (enterpriseMenu) {
    ctx.slots.inject('desktop.settings.menu.action', () => ctx.slots.register({
      name: 'desktop.settings.menu.action',
      id: 'community-market',
      order: 10,
      locale: NS,
      store: marketView,
    }, ({ renderAction, actions, t }) => renderAction({
      label: t('tab'), icon: createElement(MarketStoreIcon), onSelect: actions.open,
    })))
    ctx.slots.inject('desktop.settings.menu.action', () => ctx.slots.register({
      name: 'desktop.settings.menu.action',
      id: 'community-market-internal',
      order: 11,
      locale: NS,
      store: marketView,
    }, ({ renderAction, actions, t }) => renderAction({
      label: t('internalPlugins'), icon: createElement(MarketStoreIcon), onSelect: actions.openInternal,
    })))
  } else {
    ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
      name: 'sidebar.footer.action',
      id: 'community-market',
      order: 10,
      label: () => ctx.locale.bind(NS)('tab'),
      locale: NS,
      store: marketView,
    }, MarketLauncher))
    ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
      name: 'sidebar.footer.action',
      id: 'community-market-internal',
      order: 11,
      label: () => ctx.locale.bind(NS)('internalPlugins'),
      locale: NS,
      store: marketView,
    }, InternalMarketLauncher))
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'community-market',
    order: 10,
    locale: NS,
    store: marketView,
    inject: () => ({ readLocale }),
  }, MarketOverlay))
}
