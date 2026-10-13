// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

let root: Root | undefined
let container: HTMLDivElement | undefined

async function mount(): Promise<HTMLDivElement> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let component: React.ComponentType | undefined
  const context = {
    slots: {
      inject(_slot: string, register: () => void) { register() },
      register(info: { id: string }, value: React.ComponentType) {
        if (info.id === 'dsh-sub2api') component = value
      },
    },
  }
  const loaderWindow = {
    __ModuleLoader__: {
      load(entry: { factory: (require: (name: string) => unknown) => { apply: (ctx: typeof context) => void } }) {
        entry.factory(name => { if (name === 'react') return React; throw new Error(name) }).apply(context)
      },
    },
  }
  const source = readFileSync(resolve(process.cwd(), '../../dsh-sub2api/client.mjs'), 'utf8')
  new Function('window', 'fetch', source)(loaderWindow, globalThis.fetch)
  if (component === undefined) throw new Error('Sub2API settings component is not registered')
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => { root!.render(React.createElement(component!)) })
  return container
}

afterEach(async () => {
  await act(async () => { root?.unmount() })
  container?.remove(); root = undefined; container = undefined
  vi.unstubAllGlobals()
})

it('shows initialization failure, disables login, and recovers via the retry button', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(new Response('{"error":"Could not resolve yaml"}', { status: 500 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ configured: true, providers: [
      { route: 'bhctokenapi', displayName: '8号仓token工厂-openAI', apiKeyConfigured: false, models: [{ id: 'qwen3.8-27b' }] },
      { route: 'bhctokenapi-gpt', displayName: '8号仓token工厂-GPT', apiKeyConfigured: false, models: [{ id: 'gpt-6-sol' }] },
      { route: 'bhctokenapi-gptvip', displayName: '8号仓token工厂-GPTVIP工厂', apiKeyConfigured: false, models: [{ id: 'gpt-6-astra' }] },
    ] })))
  vi.stubGlobal('fetch', request)
  const node = await mount()
  expect(node.textContent).toContain('模型入口初始化失败')
  expect(node.textContent).toContain('Could not resolve yaml')
  expect(node.textContent).not.toContain('正在初始化 8号仓模型入口')
  const login = [...node.querySelectorAll('button')].find(button => button.textContent === '一键配置模型')!
  expect(login.disabled).toBe(true)
  const retry = [...node.querySelectorAll('button')].find(button => button.textContent === '重试初始化')!
  await act(async () => { retry.click() })
  expect(node.textContent).not.toContain('模型入口初始化失败')
  expect(node.querySelectorAll('section')).toHaveLength(3)
  expect(node.textContent).toContain('qwen3.8-27b')
  expect(login.disabled).toBe(false)
  expect(request).toHaveBeenCalledTimes(2)
})

it('treats an empty provider response as a failure instead of perpetual loading', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"configured":false,"providers":[]}')))
  const node = await mount()
  expect(node.textContent).toContain('本机服务没有返回默认 provider')
  expect(node.textContent).not.toContain('正在初始化 8号仓模型入口')
})
