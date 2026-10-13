import { afterEach, beforeEach, expect, it, vi } from 'vitest'

interface LoginWindowFixture {
  close(): void
  emit(event: string): void
  readonly contents: {
    getURL: ReturnType<typeof vi.fn>
    executeJavaScript: ReturnType<typeof vi.fn>
  }
}

const fixture = vi.hoisted(() => ({
  windows: [] as LoginWindowFixture[],
  clearStorage: vi.fn(),
  loadURL: vi.fn(),
  readStorage: vi.fn(),
  readCookies: vi.fn(),
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class LoginWindow extends EventEmitter {
    destroyed = false
    contents = Object.assign(new EventEmitter(), {
      isDestroyed: () => this.destroyed,
      getUserAgent: () => 'Chrome/140.0.0.0 Electron/44.0.0',
      setUserAgent: vi.fn(),
      getURL: vi.fn(() => 'https://gateway.example/dashboard'),
      setWindowOpenHandler: vi.fn(),
      executeJavaScript: fixture.readStorage,
      session: { clearStorageData: fixture.clearStorage, cookies: { get: fixture.readCookies } },
    })
    constructor() {
      super()
      fixture.windows.push(this)
    }
    get webContents() {
      if (this.destroyed) throw new Error('Object has been destroyed')
      return this.contents
    }
    isDestroyed() { return this.destroyed }
    removeMenu() {}
    loadURL = fixture.loadURL
    close() { this.destroyed = true; this.emit('closed') }
    destroy() { this.close() }
  }
  return { BrowserWindow: LoginWindow, shell: { openExternal: vi.fn(async () => {}) } }
})

import { DesktopEmbeddedBrowserService } from '../src/desktop-embedded-browser.ts'

const options = {
  url: 'https://gateway.example/login',
  allowedOrigins: ['https://gateway.example', 'https://login.dingtalk.com'],
  storageKeys: ['auth_token'],
  timeoutMs: 5_000,
}

let service: DesktopEmbeddedBrowserService
beforeEach(() => {
  vi.useFakeTimers()
  fixture.windows.length = 0
  fixture.clearStorage.mockReset().mockResolvedValue(undefined)
  fixture.loadURL.mockReset().mockResolvedValue(undefined)
  fixture.readStorage.mockReset().mockResolvedValue('{}')
  fixture.readCookies.mockReset().mockResolvedValue([{ name: 'oauth_session', value: 'test-cookie' }])
  service = new DesktopEmbeddedBrowserService()
})
afterEach(() => { service.dispose(); vi.useRealTimers() })

it('returns the session before destroying the sign-in window', async () => {
  fixture.readStorage.mockResolvedValue('{"auth_token":"test-token"}')
  await expect(service.login(options)).resolves.toEqual({
    storage: { auth_token: 'test-token' }, userAgent: 'Chrome/140.0.0.0',
    finalUrl: 'https://gateway.example/dashboard', cookieHeader: 'oauth_session=test-cookie',
  })
})

it('reports cancellation without touching destroyed webContents and permits retry', async () => {
  const pending = service.login(options)
  const rejected = expect(pending).rejects.toThrow('desktop embedded login was cancelled')
  await vi.advanceTimersByTimeAsync(0)
  fixture.windows[0]!.close()
  await vi.advanceTimersByTimeAsync(750)
  await rejected
  fixture.readStorage.mockResolvedValue('{"auth_token":"retry-token"}')
  await expect(service.login(options)).resolves.toMatchObject({ storage: { auth_token: 'retry-token' } })
})

it.each(['clear-storage', 'load-page', 'read-storage', 'read-cookies'])
  ('cancels immediately while %s is still pending', async stage => {
    const never = new Promise(() => {})
    if (stage === 'clear-storage') fixture.clearStorage.mockReturnValue(never)
    if (stage === 'load-page') fixture.loadURL.mockReturnValue(never)
    if (stage === 'read-storage') fixture.readStorage.mockReturnValue(never)
    if (stage === 'read-cookies') {
      fixture.readStorage.mockResolvedValue('{"auth_token":"test-token"}')
      fixture.readCookies.mockReturnValue(never)
    }
    const rejected = expect(service.login(options)).rejects.toThrow('desktop embedded login was cancelled')
    await vi.advanceTimersByTimeAsync(0)
    fixture.windows[0]!.close()
    await rejected
  })

it('limits the entire login including a stalled page load', async () => {
  fixture.loadURL.mockReturnValue(new Promise(() => {}))
  const rejected = expect(service.login(options)).rejects.toThrow('desktop embedded login timed out')
  await vi.advanceTimersByTimeAsync(5_000)
  await rejected
})

it('never reads a token from the DingTalk origin', async () => {
  const pending = service.login(options)
  fixture.windows[0]!.contents.getURL.mockReturnValue('https://login.dingtalk.com/oauth')
  fixture.readStorage.mockResolvedValue('{"auth_token":"foreign-token"}')
  const rejected = expect(pending).rejects.toThrow('desktop embedded browser was disposed')
  await vi.advanceTimersByTimeAsync(0)
  expect(fixture.readStorage).not.toHaveBeenCalled()
  service.dispose()
  await rejected
})
