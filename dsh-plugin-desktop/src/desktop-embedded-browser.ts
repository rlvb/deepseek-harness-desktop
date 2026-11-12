/** Desktop-owned authenticated browser window for trusted Host integrations. */

import { BrowserWindow, shell } from 'electron'
import { createWindowsDingTalkConfirmationHandoff } from './windows-dingtalk-confirmation.ts'

export interface DesktopEmbeddedBrowserLoginOptions {
  readonly url: string
  readonly allowedOrigins: readonly string[]
  readonly storageKeys: readonly string[]
  readonly title?: string
  readonly width?: number
  readonly height?: number
  readonly timeoutMs?: number
}

export interface DesktopEmbeddedBrowserLoginResult {
  readonly storage: Readonly<Record<string, string>>
  readonly userAgent: string
  readonly finalUrl: string
  /** Cookies applicable to the Sub2API API session, serialized for Node fetch. */
  readonly cookieHeader: string
}

export interface DesktopEmbeddedBrowser {
  login(options: DesktopEmbeddedBrowserLoginOptions): Promise<DesktopEmbeddedBrowserLoginResult>
  dispose(): void
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000
const DEFAULT_WIDTH = 520
const DEFAULT_HEIGHT = 860
const STORAGE_POLL_MS = 750
const MAX_ORIGINS = 16
const MAX_STORAGE_KEYS = 16

function normalizeOrigins(values: readonly string[]): ReadonlySet<string> {
  if (values.length === 0 || values.length > MAX_ORIGINS) {
    throw new Error('desktop embedded browser requires a bounded origin allowlist')
  }
  const origins = new Set<string>()
  for (const value of values) {
    const url = new URL(value)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:')
      || url.origin !== value
      || url.username !== ''
      || url.password !== '') {
      throw new Error(`desktop embedded browser origin is invalid: ${value}`)
    }
    origins.add(url.origin)
  }
  return origins
}

function assertLoginUrl(value: string, origins: ReadonlySet<string>): URL {
  const url = new URL(value)
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !origins.has(url.origin)) {
    throw new Error('desktop embedded browser login URL is outside the allowlist')
  }
  return url
}

function readStorageExpression(keys: readonly string[], origin: string): string {
  const encoded = JSON.stringify(keys)
  return `location.origin === ${JSON.stringify(origin)} ? JSON.stringify(Object.fromEntries(${encoded}.map((key) => [key, localStorage.getItem(key) || '']))) : '{}'`
}

function parseStorage(value: unknown, keys: readonly string[]): Readonly<Record<string, string>> {
  if (typeof value !== 'string') return {}
  let parsed: unknown
  try { parsed = JSON.parse(value) as unknown } catch { return {} }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const result: Record<string, string> = {}
  for (const key of keys) {
    const item = (parsed as Record<string, unknown>)[key]
    if (typeof item === 'string' && item.length > 0) result[key] = item
  }
  return result
}

function hasAuthValue(storage: Readonly<Record<string, string>>): boolean {
  return Object.values(storage).some(value => value.length > 0)
}

function showLoginWindow(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.moveTop()
  window.focus()
}

/** Settle on window close even if Electron is still awaiting navigation or script execution. */
function awaitBrowserOperation<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const aborted = (): void => { reject(signal.reason) }
    signal.addEventListener('abort', aborted, { once: true })
    task.then(value => {
      signal.removeEventListener('abort', aborted)
      if (!signal.aborted) resolve(value)
    }, cause => {
      signal.removeEventListener('abort', aborted)
      reject(signal.aborted ? signal.reason : cause)
    })
    if (signal.aborted) aborted()
  })
}

/** Owns one short-lived login window at a time. */
export class DesktopEmbeddedBrowserService implements DesktopEmbeddedBrowser {
  private window: BrowserWindow | undefined
  private disposed = false
  private loginTask: Promise<DesktopEmbeddedBrowserLoginResult> | undefined

  constructor(private readonly getParent: () => BrowserWindow | undefined = () => undefined) {}

  login(options: DesktopEmbeddedBrowserLoginOptions): Promise<DesktopEmbeddedBrowserLoginResult> {
    if (this.disposed) return Promise.reject(new Error('desktop embedded browser is disposed'))
    if (this.loginTask !== undefined) return Promise.reject(new Error('a desktop embedded login is already active'))
    if (options.storageKeys.length === 0
      || options.storageKeys.length > MAX_STORAGE_KEYS
      || options.storageKeys.some(key => !/^[A-Za-z0-9_.-]{1,80}$/u.test(key))) {
      return Promise.reject(new Error('desktop embedded browser storage keys are invalid'))
    }
    const origins = normalizeOrigins(options.allowedOrigins)
    assertLoginUrl(options.url, origins)
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > DEFAULT_TIMEOUT_MS) {
      return Promise.reject(new Error('desktop embedded browser timeout is invalid'))
    }
    const task = this.runLogin({ ...options, allowedOrigins: [...origins], timeoutMs }).finally(() => {
      if (this.loginTask === task) this.loginTask = undefined
    })
    this.loginTask = task
    return task
  }

  dispose(): void {
    this.disposed = true
    const window = this.window
    this.window = undefined
    if (window !== undefined && !window.isDestroyed()) window.destroy()
  }

  private async runLogin(options: DesktopEmbeddedBrowserLoginOptions): Promise<DesktopEmbeddedBrowserLoginResult> {
    const origins = new Set(options.allowedOrigins)
    const loginUrl = assertLoginUrl(options.url, origins)
    const parent = this.getParent()
    const window = new BrowserWindow({
      title: options.title ?? 'DSH Sub2API 登录',
      width: options.width ?? DEFAULT_WIDTH,
      height: options.height ?? DEFAULT_HEIGHT,
      minWidth: 420,
      minHeight: 600,
      show: false,
      // The owner keeps this above Desktop. Global topmost would cover
      // the native confirmation window opened by the separate DingTalk app.
      ...(parent !== undefined && !parent.isDestroyed() ? { parent } : {}),
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
        partition: 'persist:dsh-sub2api',
      },
    })
    this.window = window
    // Electron destroys the BrowserWindow getter before its closed event. Capture
    // both objects once, and never access window.webContents during teardown.
    const webContents = window.webContents
    const browserSession = webContents.session
    const controller = new AbortController()
    const closed = (): void => controller.abort(new Error(this.disposed
      ? 'desktop embedded browser was disposed'
      : 'desktop embedded login was cancelled'))
    window.once('closed', closed)
    const timeout = setTimeout(() => {
      controller.abort(new Error('desktop embedded login timed out'))
    }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const chromeLikeUserAgent = webContents.getUserAgent().replace(/\sElectron\/\S+/u, '')
    webContents.setUserAgent(chromeLikeUserAgent)
    window.removeMenu()
    const isAllowed = (value: string): boolean => {
      try {
        const target = new URL(value)
        return (target.protocol === 'https:' || target.protocol === 'http:') && origins.has(target.origin)
      } catch {
        return false
      }
    }
    const navigate = (event: Electron.Event, value: string): void => {
      if (isAllowed(value)) return
      event.preventDefault()
      try {
        const target = new URL(value)
        if (target.protocol === 'https:' || target.protocol === 'http:' || target.protocol === 'mailto:') {
          void shell.openExternal(target.href).catch(() => {})
        }
      } catch {
        // Reject malformed or unsupported navigation.
      }
    }
    webContents.on('will-navigate', navigate)
    webContents.on('will-redirect', navigate)
    const popups = new Set<BrowserWindow>()
    const trackPopups = (opener: BrowserWindow, contents: Electron.WebContents): void => {
      contents.setWindowOpenHandler(({ url }) => isAllowed(url) ? {
        action: 'allow',
        overrideBrowserWindowOptions: { parent: opener, show: false, alwaysOnTop: false, autoHideMenuBar: true },
      } : { action: 'deny' })
      contents.on('did-create-window', child => {
        popups.add(child)
        child.once('closed', () => { popups.delete(child) })
        trackPopups(child, child.webContents)
        showLoginWindow(child)
      })
    }
    trackPopups(window, webContents)
    let handoff: ReturnType<typeof createWindowsDingTalkConfirmationHandoff> | undefined
    const confirmationWatch = process.platform === 'win32' ? setInterval(() => {
      try {
        const loginWindows = [window, ...popups]
        const dingTalk = loginWindows.some(candidate => !candidate.isDestroyed()
          && candidate.webContents.getURL().startsWith('https://login.dingtalk.com/'))
        if (!dingTalk) return
        handoff ??= createWindowsDingTalkConfirmationHandoff()
        handoff(parent === undefined ? loginWindows : [parent, ...loginWindows])
      } catch {
        // Native window support is optional; browser login and cancellation continue.
        clearInterval(confirmationWatch)
      }
    }, 300) : undefined
    const cleanup = (): void => {
      clearInterval(confirmationWatch)
      clearTimeout(timeout)
      window.off('closed', closed)
      if (!webContents.isDestroyed()) {
        webContents.off('will-navigate', navigate)
        webContents.off('will-redirect', navigate)
      }
      if (this.window === window) this.window = undefined
      for (const popup of popups) if (!popup.isDestroyed()) popup.destroy()
      if (!window.isDestroyed()) window.destroy()
    }
    const assertOpen = (): void => {
      if (this.disposed || window.isDestroyed() || webContents.isDestroyed()) closed()
      controller.signal.throwIfAborted()
    }
    try {
      showLoginWindow(window)
      await awaitBrowserOperation(browserSession.clearStorageData({
        origin: loginUrl.origin, storages: ['localstorage', 'cookies'],
      }), controller.signal)
      assertOpen()
      await awaitBrowserOperation(window.loadURL(loginUrl.href), controller.signal)
      let finalUrl = loginUrl.href
      while (true) {
        assertOpen()
        finalUrl = webContents.getURL() || finalUrl
        try {
          // OAuth pages are navigable, but only the gateway origin may supply credentials.
          if (new URL(finalUrl).origin === loginUrl.origin) {
            const raw = await awaitBrowserOperation(webContents.executeJavaScript(
              readStorageExpression(options.storageKeys, loginUrl.origin), true,
            ), controller.signal)
            assertOpen()
            const storage = parseStorage(raw, options.storageKeys)
            if (hasAuthValue(storage)) {
              const cookies = await awaitBrowserOperation(browserSession.cookies.get({
                url: new URL('/api/v1/auth/me', loginUrl.origin).href,
              }), controller.signal)
              assertOpen()
              return Object.freeze({
                storage,
                userAgent: chromeLikeUserAgent,
                finalUrl,
                cookieHeader: cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
              })
            }
          }
        } catch {
          // Navigation may temporarily invalidate script execution; close/timeout is terminal.
          controller.signal.throwIfAborted()
        }
        let pollTimer: ReturnType<typeof setTimeout> | undefined
        try {
          await awaitBrowserOperation(new Promise<void>(resolve => {
            pollTimer = setTimeout(resolve, STORAGE_POLL_MS)
          }), controller.signal)
        } finally {
          clearTimeout(pollTimer)
        }
      }
    } catch (cause) {
      if (controller.signal.aborted) throw controller.signal.reason
      throw cause
    } finally {
      cleanup()
    }
  }
}

export default DesktopEmbeddedBrowserService
