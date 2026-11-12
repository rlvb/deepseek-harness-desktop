import { createRequire } from 'node:module'
import { win32 } from 'node:path'
import type { BrowserWindow } from 'electron'

const GW_HWNDNEXT = 2
const GW_OWNER = 4
const KEEP_POSITION_AND_FOCUS = 0x0001 | 0x0002 | 0x0010 | 0x0200

function loadWindowApi() {
  const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi').default
  const user = koffi.load('user32.dll')
  const kernel = koffi.load('kernel32.dll')
  return {
    top: user.func('uintptr_t __stdcall GetTopWindow(uintptr_t)'),
    related: user.func('uintptr_t __stdcall GetWindow(uintptr_t, uint32_t)'),
    visible: user.func('bool __stdcall IsWindowVisible(uintptr_t)'),
    className: user.func('int __stdcall GetClassNameW(uintptr_t, void *, int)'),
    text: user.func('int __stdcall GetWindowTextW(uintptr_t, void *, int)'),
    rect: user.func('bool __stdcall GetWindowRect(uintptr_t, void *)'),
    processId: user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, _Out_ uint32_t *)'),
    place: user.func('bool __stdcall SetWindowPos(uintptr_t, uintptr_t, int, int, int, int, uint32_t)'),
    openProcess: kernel.func('uintptr_t __stdcall OpenProcess(uint32_t, bool, uint32_t)'),
    processImage: kernel.func('bool __stdcall QueryFullProcessImageNameW(uintptr_t, uint32_t, void *, _Inout_ uint32_t *)'),
    close: kernel.func('bool __stdcall CloseHandle(uintptr_t)'),
  }
}

type WindowApi = ReturnType<typeof loadWindowApi>

function isDingTalkConfirmation(api: WindowApi, handle: number): boolean {
  if (!api.visible(handle) || api.related(handle, GW_OWNER)) return false
  const text = Buffer.alloc(256)
  const classLength = api.className(handle, text, text.length / 2)
  if (!/^Qt\d+QWindowToolSaveBits$/u.test(text.toString('utf16le', 0, classLength * 2))) return false
  const titleLength = api.text(handle, text, text.length / 2)
  if (text.toString('utf16le', 0, titleLength * 2) !== 'DingTalk') return false
  const rect = Buffer.alloc(16)
  if (!api.rect(handle, rect)) return false
  const width = rect.readInt32LE(8) - rect.readInt32LE(0)
  const height = rect.readInt32LE(12) - rect.readInt32LE(4)
  // The observed native 400×500 window scales with the display DPI.
  if (width < 300 || width > 1000 || Math.abs(width / height - 0.8) > 0.05) return false
  const pid = [0]
  if (!api.processId(handle, pid) || !pid[0]) return false
  const process = api.openProcess(0x1000, false, pid[0])
  if (!process) return false
  try {
    const image = Buffer.alloc(32768 * 2)
    const length = [image.length / 2]
    return api.processImage(process, 0, image, length)
      && win32.basename(image.toString('utf16le', 0, (length[0] ?? 0) * 2)).toLowerCase() === 'dingtalk.exe'
  } finally {
    api.close(process)
  }
}

/** Keep an observed native confirmation above our own windows, without activating it. */
export function createWindowsDingTalkConfirmationHandoff(): (windows: readonly BrowserWindow[]) => void {
  const api = loadWindowApi()
  let handled = 0
  return windows => {
    const own = windows.filter(window => !window.isDestroyed() && window.isVisible() && !window.isMinimized())
      .map(window => {
        const handle = window.getNativeWindowHandle()
        return handle.length === 8 ? Number(handle.readBigUInt64LE()) : handle.readUInt32LE()
      })
    if (own.length === 0) return
    const above = new Set<number>()
    let handle = api.top(0) as number
    for (let index = 0; handle && index < 512; index++) {
      if (own.includes(handle)) above.add(handle)
      if (above.size > 0 && handle !== handled && isDingTalkConfirmation(api, handle)) {
        // Owners go first. Insert each affected child immediately above its
        // owner and below the confirmation. Never reorder a DingTalk HWND.
        const moved = own.filter(window => above.has(window)).every(window =>
          api.place(window, handle, 0, 0, 0, 0, KEEP_POSITION_AND_FOCUS))
        if (moved) handled = handle
        return
      }
      handle = api.related(handle, GW_HWNDNEXT) as number
    }
  }
}
