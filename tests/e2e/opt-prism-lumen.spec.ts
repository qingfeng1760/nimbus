import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

/**
 * Nimbus v3 · O4 Prism（三种导出 + EyeDropper 屏幕取色）与
 * O6 Lumen（下一首预加载、失败自动跳过、快捷键、封面纹样、reduced-motion）
 *
 * 运行（本地服务已启动时）：
 *   E2E_BASE_URL=http://127.0.0.1:3100 npx playwright test tests/e2e/opt-prism-lumen.spec.ts
 * 或让 playwright.config.ts 的 webServer 自动启动：
 *   npx playwright test tests/e2e/opt-prism-lumen.spec.ts
 *
 * 约束：不依赖外部网络、生产 IP 或账号。每个用例使用全新 context；Lumen 还会在
 * 初始化时清掉 4 个 localStorage 键。EyeDropper 通过 addInitScript 注入假实现，
 * 因此要求测试站点是 localhost / 127.0.0.1 这类浏览器认定的安全上下文。
 * 真实吸管、真实听感以及视觉观感属于人工验收项，不在本文件断言。
 */

const PRISM = '/projects/prism-colors/'
const LUMEN = '/projects/lumen-player/'

/** 500×90 五段纯色条经现有主色板算法提取后的颜色集合（显示用大写 HEX） */
const BAR_HEXES = ['#000000', '#0000FF', '#00FF00', '#FF0000', '#FFFFFF']

type AudioSnapshot = {
  paused: boolean
  muted: boolean
  currentTime: number
  duration: number
  volume: number
  currentSrc: string
}

type AudioConstructor = new (...args: unknown[]) => HTMLAudioElement

async function gotoPrism(page: Page) {
  await page.goto(PRISM)
  // 示例图在 init 中同步绘制，5 个主色块出现即主色板就绪
  await expect(page.locator('#prSwatches .swatch')).toHaveCount(5)
}

/**
 * 在页面里用 canvas 生成一张 500×90 的已知色块图（PNG base64），
 * 再当作真实文件交给隐藏的 #prFile。这样不依赖仓库里的图片或其他依赖。
 */
async function uploadKnownBars(page: Page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 500
    canvas.height = 90
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建 2D canvas')
    const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#000000']
    colors.forEach((color, index) => {
      ctx.fillStyle = color
      ctx.fillRect(index * 100, 0, 100, 90)
    })
    return canvas.toDataURL('image/png')
  })
  const base64 = dataUrl.split(',')[1]
  if (!base64) throw new Error('canvas 未生成 PNG')
  await page.locator('#prFile').setInputFiles({
    name: 'prism-bars.png',
    mimeType: 'image/png',
    buffer: Buffer.from(base64, 'base64'),
  })
}

/** 打开导出菜单并下载一项，返回 Download 对象（调用方负责读内容） */
async function downloadFromPrismMenu(page: Page, itemId: string) {
  const menuOpen = await page
    .locator('#prExport')
    .evaluate((el) => (el as HTMLDetailsElement).open)
  if (!menuOpen) await page.locator('#prExportBtn').click()
  await expect(page.locator(`#${itemId}`)).toBeVisible()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(`#${itemId}`).click(),
  ])
  return download
}

function trackRequests(page: Page) {
  const urls: string[] = []
  page.on('request', (request) => urls.push(request.url()))
  return urls
}

function thirdPartyRequests(urls: string[], pageUrl: string) {
  const origin = new URL(pageUrl).origin
  return urls.filter((url) => {
    if (!/^https?:\/\//.test(url)) return false
    try {
      return new URL(url).origin !== origin
    } catch {
      return false
    }
  })
}

async function audioInfo(page: Page): Promise<AudioSnapshot> {
  return page.locator('#audio').evaluate((el) => {
    const audio = el as HTMLAudioElement
    return {
      paused: audio.paused,
      muted: audio.muted,
      currentTime: audio.currentTime,
      duration: audio.duration,
      volume: audio.volume,
      currentSrc: audio.currentSrc,
    }
  })
}

/**
 * 打开 Lumen。用 addInitScript 清掉续听/音量/模式/曲目键，保证全新 context 与
 * 意外带本地状态时都从第一首、顺序播放、默认音量开始。
 */
async function gotoLumen(page: Page) {
  await page.addInitScript(() => {
    try {
      for (const key of ['lumen.volume', 'lumen.track', 'lumen.pos', 'lumen.mode']) {
        window.localStorage.removeItem(key)
      }
    } catch {
      // about:blank 等初始化文档里 localStorage 不可用；真实页面加载时可用即可
    }
  })
  await page.goto(LUMEN)
  await expect(page.locator('#song')).toHaveText('Crystal Cave')
  await expect(page.locator('#idx')).toHaveText('01 / 03')
  await expect(page.locator('#list .row')).toHaveCount(3)
}

function trackAudioRequests(page: Page) {
  const urls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/audio/')) urls.push(request.url())
  })
  return urls
}

/** 生成一段 5 秒 8kHz 单声道 PCM WAV，用来验证“本地文件”真实播放链路 */
function makeToneWav(seconds = 5, rate = 8000) {
  const samples = Math.floor(seconds * rate)
  const dataSize = samples * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20) // PCM
  buffer.writeUInt16LE(1, 22) // 单声道
  buffer.writeUInt32LE(rate, 24)
  buffer.writeUInt32LE(rate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < samples; i++) {
    const value = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 0.2 * 32767)
    buffer.writeInt16LE(value, 44 + i * 2)
  }
  return { name: 'lumen-tone.wav', mimeType: 'audio/wav', buffer }
}

test.describe('O4 Prism · 导出与屏幕取色', () => {
  test('上传已知色块图：主色板、取色按钮与历史计数回归正常', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))

    await gotoPrism(page)
    await uploadKnownBars(page)
    await expect(page.locator('#prBadge')).toHaveText('本地 500×90')
    await expect
      .poll(async () =>
        (await page.locator('#prSwatches .shex').allTextContents()).slice().sort().join(','),
      )
      .toBe([...BAR_HEXES].sort().join(','))

    await expect(page.locator('#prGrab')).toBeEnabled()
    await expect(page.locator('#prFrame')).toHaveAttribute('aria-disabled', 'false')

    // 取色按钮取的是默认中心点 (250, 45)，位于蓝色块内
    await page.locator('#prGrab').click()
    await expect(page.locator('#prHistCount')).toHaveText('1 / 12')
    await expect(page.locator('#prHistory .h-item')).toHaveCount(1)
    await expect(page.locator('#prHistory .h-hex')).toHaveText('#0000FF')
    await expect(page.locator('#prHistory .h-xy')).toHaveText('(250, 45)')
    await expect(page.locator('#prHistEmpty')).toBeHidden()

    // 同一坐标/颜色再次取色按现有规则去重，仍只有一条
    await page.locator('#prGrab').click()
    await expect(page.locator('#prHistory .h-item')).toHaveCount(1)
    await expect(page.locator('#prHistCount')).toHaveText('1 / 12')

    expect(pageErrors).toEqual([])
  })

  test('导出 CSS / Tailwind / JSON：文件名、内容、顺序与当前主色板一致，无第三方请求', async ({
    page,
  }) => {
    const requests = trackRequests(page)
    await gotoPrism(page)
    await uploadKnownBars(page)
    await expect(page.locator('#prBadge')).toHaveText('本地 500×90')
    await expect
      .poll(async () =>
        (await page.locator('#prSwatches .shex').allTextContents()).slice().sort().join(','),
      )
      .toBe([...BAR_HEXES].sort().join(','))

    // 以页面当前主色板为唯一事实来源，避免把提取顺序写死在测试里
    const swatches = await page.locator('#prSwatches .swatch').evaluateAll((nodes) =>
      nodes.map((node) => {
        const root = node as HTMLElement
        return {
          name: (root.querySelector('.sname')?.textContent ?? '').trim(),
          hex: (root.querySelector('.shex')?.textContent ?? '').trim().toUpperCase(),
        }
      }),
    )
    expect(swatches).toHaveLength(5)
    expect(swatches.map((item) => item.hex).sort()).toEqual([...BAR_HEXES].sort())

    // ---------- CSS ----------
    const cssDownload = await downloadFromPrismMenu(page, 'prExportCss')
    expect(cssDownload.suggestedFilename()).toBe('prism-palette.css')
    const cssFile = await cssDownload.path()
    if (!cssFile) throw new Error('CSS 下载文件不存在')
    const cssText = await readFile(cssFile, 'utf8')
    expect(cssText.startsWith(':root {')).toBe(true)
    const cssVars = Array.from(cssText.matchAll(/--prism-(\d+):\s*(#[0-9A-F]{6});/g)).map(
      (match) => ({ index: Number(match[1]), hex: match[2] }),
    )
    expect(cssVars).toEqual(swatches.map((item, index) => ({ index: index + 1, hex: item.hex })))

    // ---------- Tailwind ----------
    const tailwindDownload = await downloadFromPrismMenu(page, 'prExportTailwind')
    expect(tailwindDownload.suggestedFilename()).toBe('prism-palette.tailwind.js')
    const tailwindFile = await tailwindDownload.path()
    if (!tailwindFile) throw new Error('Tailwind 下载文件不存在')
    const tailwindText = await readFile(tailwindFile, 'utf8')
    expect(tailwindText).toContain('module.exports = {')
    expect(tailwindText).toContain('prism: {')
    const tailwindPairs = Array.from(
      tailwindText.matchAll(/(\d+):\s*'(#[0-9A-F]{6})'/g),
    ).map((match) => ({ index: Number(match[1]), hex: match[2] }))
    expect(tailwindPairs).toEqual(
      swatches.map((item, index) => ({ index: index + 1, hex: item.hex })),
    )

    // ---------- JSON ----------
    const jsonDownload = await downloadFromPrismMenu(page, 'prExportJson')
    expect(jsonDownload.suggestedFilename()).toBe('prism-palette.json')
    const jsonFile = await jsonDownload.path()
    if (!jsonFile) throw new Error('JSON 下载文件不存在')
    const jsonText = await readFile(jsonFile, 'utf8')
    const parsed = JSON.parse(jsonText) as {
      palette?: Array<{ name?: string; hex?: string; manual?: boolean }>
    }
    const palette = parsed.palette ?? []
    expect(Array.isArray(parsed.palette)).toBe(true)
    expect(palette).toHaveLength(swatches.length)
    expect(palette.map((item) => (item.hex ?? '').toUpperCase())).toEqual(
      swatches.map((item) => item.hex),
    )
    expect(palette.map((item) => item.name ?? '')).toEqual(swatches.map((item) => item.name))
    for (const item of palette) {
      expect(item.hex ?? '').toMatch(/^#[0-9A-F]{6}$/)
    }

    expect(thirdPartyRequests(requests, page.url())).toEqual([])
  })

  test('屏幕取色成功：历史来源“屏幕取色”、可复制、可加入主色板且重复取色去重', async ({
    page,
    context,
  }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __eyeOpenCount: number }
      w.__eyeOpenCount = 0
      Object.defineProperty(window, 'EyeDropper', {
        configurable: true,
        writable: true,
        value: class {
          open() {
            w.__eyeOpenCount += 1
            return Promise.resolve({ sRGBHex: '#123456' })
          }
        },
      })
    })
    await gotoPrism(page)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await expect(page.locator('#prScreenNote')).toBeHidden()
    await expect(page.locator('#prScreenPick')).toBeEnabled()

    await page.locator('#prScreenPick').click()
    await expect(page.locator('#prHistCount')).toHaveText('1 / 12')
    await expect(page.locator('#prHistory .h-item')).toHaveCount(1)
    await expect(page.locator('#prHistory .h-hex')).toHaveText('#123456')
    await expect(page.locator('#prHistory .h-xy')).toHaveText('屏幕取色')
    await expect(page.locator('#prHistory .h-main')).toHaveAttribute('aria-label', /来源 屏幕取色/)

    // 再取同一色只保留一条
    await page.locator('#prScreenPick').click()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const w = window as unknown as { __eyeOpenCount?: number }
          return w.__eyeOpenCount ?? 0
        }),
      )
      .toBe(2)
    await expect(page.locator('#prHistory .h-item')).toHaveCount(1)
    await expect(page.locator('#prHistCount')).toHaveText('1 / 12')

    // 可复制：状态区、toast、aria-live 与剪贴板都更新
    await page.locator('#prHistory .h-main').click()
    await expect(page.locator('#prTip')).toHaveText('已复制 #123456')
    await expect(page.locator('#prToast')).toHaveText('已复制 #123456')
    await expect(page.locator('#prLive')).toHaveText('已复制 #123456')
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('#123456')

    // 可加入主色板（示例图已有 5 色，加入后应为 6 色，手动颜色追加在末尾）
    await expect
      .poll(async () => (await page.locator('#prSwatches .shex').allTextContents()).includes('#123456'))
      .toBe(false)
    await page.locator('#prHistory .h-add').click()
    await expect(page.locator('#prSwatches .swatch')).toHaveCount(6)
    await expect(page.locator('#prCount')).toContainText('6 个颜色')
    const lastSwatch = page.locator('#prSwatches .swatch').last()
    await expect(lastSwatch.locator('.shex')).toHaveText('#123456')
    await expect(lastSwatch.locator('.sname')).toHaveText('取色 01')
    await expect(lastSwatch.locator('.share')).toHaveText('屏幕取色')
  })

  test('屏幕取色取消静默结束（无错误 toast/announce），其他异常给出错误提示', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __eyeMode: string; __eyeOpenCount: number }
      w.__eyeMode = 'abort'
      w.__eyeOpenCount = 0
      Object.defineProperty(window, 'EyeDropper', {
        configurable: true,
        writable: true,
        value: class {
          open() {
            w.__eyeOpenCount += 1
            if (w.__eyeMode === 'error') return Promise.reject(new Error('screen pick failed'))
            return Promise.reject(new DOMException('cancel', 'AbortError'))
          }
        },
      })
    })
    await gotoPrism(page)
    await page.locator('#prScreenPick').click()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const w = window as unknown as { __eyeOpenCount?: number }
          return w.__eyeOpenCount ?? 0
        }),
      )
      .toBe(1)
    await page.waitForTimeout(150)

    await expect(page.locator('#prToast')).toHaveText('')
    await expect(page.locator('#prToast')).not.toHaveClass(/is-on/)
    await expect(page.locator('#prLive')).toHaveText('')
    await expect(page.locator('#prNotice')).toHaveText('')
    await expect(page.locator('#prHistCount')).toHaveText('0 / 12')
    await expect(page.locator('#prScreenPick')).toBeEnabled()

    // 非取消异常（普通 Error）按现状给普通错误提示
    await page.evaluate(() => {
      const w = window as unknown as { __eyeMode?: string }
      w.__eyeMode = 'error'
    })
    await page.locator('#prScreenPick').click()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const w = window as unknown as { __eyeOpenCount?: number }
          return w.__eyeOpenCount ?? 0
        }),
      )
      .toBe(2)
    await expect(page.locator('#prToast')).toHaveText('屏幕取色失败，请重试')
    await expect(page.locator('#prToast')).toHaveClass(/is-on/)
    await expect(page.locator('#prLive')).toHaveText('屏幕取色失败')
    await expect(page.locator('#prHistCount')).toHaveText('0 / 12')
  })

  test('浏览器不支持 EyeDropper：按钮禁用并显示说明', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'EyeDropper', {
        configurable: true,
        writable: true,
        value: undefined,
      })
    })
    await gotoPrism(page)
    await expect(page.locator('#prScreenPick')).toBeDisabled()
    await expect(page.locator('#prScreenNote')).toBeVisible()
    await expect(page.locator('#prScreenNote')).toContainText('当前浏览器不支持屏幕取色')
    await expect(page.locator('#prScreenPick')).toHaveAttribute('aria-describedby', 'prScreenNote')
  })
})

test.describe('O6 Lumen · 预加载/自动跳过/快捷键/封面/reduced-motion', () => {
  test.describe.configure({ timeout: 60_000 })

  test('初始加载：三首封面纹样与主色不同、装饰 aria-hidden、正常过渡与 reduced-motion', async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    const requests = trackRequests(page)
    await gotoLumen(page)

    // 快捷键提示可见
    await expect(page.locator('#shortcuts')).toBeVisible()
    await expect(page.locator('#shortcuts')).toContainText('空格 播放/暂停')
    await expect(page.locator('#shortcuts')).toContainText('←/→ 上一首/下一首')
    await expect(page.locator('#shortcuts')).toContainText('M 静音')
    await expect(page.locator('#shortcuts')).toContainText('/ 搜索')

    // 装饰层不进读屏
    await expect(page.locator('.disc')).toHaveAttribute('aria-hidden', 'true')
    await expect(page.locator('#motif')).toHaveAttribute('aria-hidden', 'true')
    await expect(page.locator('#eq')).toHaveAttribute('aria-hidden', 'true')
    const motifAria = await page
      .locator('.motif-art')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-hidden')))
    expect(motifAria).toEqual(['true', 'true', 'true'])

    const readCover = () =>
      page.locator('#cover').evaluate((el) => ({
        motif: el.getAttribute('data-motif') ?? '',
        accent: getComputedStyle(el).getPropertyValue('--accent').trim().toUpperCase(),
      }))

    const covers = [await readCover()]
    await expect(page.locator('#cover')).toHaveAttribute('data-motif', 'rings')

    await page.locator('#list .row[data-id="cyberpunk-moonlight"]').click()
    await expect(page.locator('#song')).toHaveText('Cyberpunk Moonlight Sonata')
    await expect(page.locator('#cover')).toHaveAttribute('data-motif', 'wave')
    covers.push(await readCover())

    await page.locator('#list .row[data-id="8bit-bossa"]').click()
    await expect(page.locator('#song')).toHaveText('8bit Bossa')
    await expect(page.locator('#cover')).toHaveAttribute('data-motif', 'grid')
    covers.push(await readCover())

    expect(new Set(covers.map((cover) => cover.motif)).size).toBe(3)
    expect(new Set(covers.map((cover) => cover.accent)).size).toBe(3)

    // 正常模式下封面过渡约 0.28s（≤300ms），转动唱片有动画
    const normalTransition = await page
      .locator('.motif-art')
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration)
    expect(Number.parseFloat(normalTransition)).toBeGreaterThan(0)
    expect(Number.parseFloat(normalTransition)).toBeLessThanOrEqual(0.3)
    const normalDiscAnimation = await page
      .locator('.disc')
      .evaluate((el) => getComputedStyle(el).animationName)
    expect(normalDiscAnimation).toBe('spin')

    await page.emulateMedia({ reducedMotion: 'reduce' })
    const reducedMotif = await page
      .locator('.motif-art')
      .first()
      .evaluate((el) => {
        const style = getComputedStyle(el)
        return { animationName: style.animationName, transitionDuration: style.transitionDuration }
      })
    expect(reducedMotif.animationName).toBe('none')
    expect(Number.parseFloat(reducedMotif.transitionDuration)).toBeLessThanOrEqual(0.01)

    const reducedDisc = await page.locator('.disc').evaluate((el) => {
      const style = getComputedStyle(el)
      return { animationName: style.animationName, animationDuration: style.animationDuration }
    })
    expect(reducedDisc.animationName).toBe('none')
    expect(Number.parseFloat(reducedDisc.animationDuration)).toBeLessThanOrEqual(0.01)

    expect(thirdPartyRequests(requests, page.url())).toEqual([])
    expect(pageErrors).toEqual([])
  })

  test('快捷键：Space/←→/↑↓/M// 生效；焦点在搜索框时空格与字母不触发播放器', async ({ page }) => {
    await gotoLumen(page)

    // 给用户激活（用于随后的键盘起播），再把焦点清回 body。
    // 不点 #player 的圆角边缘：圆角外会落到父级 .stage 上导致点击被拦截。
    await page.locator('#shortcuts').click()
    await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null
      active?.blur()
    })

    await page.keyboard.press('Space')
    await expect.poll(async () => (await audioInfo(page)).paused, { timeout: 8000 }).toBe(false)
    await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Space')
    await expect.poll(async () => (await audioInfo(page)).paused).toBe(true)
    await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false')

    await page.keyboard.press('ArrowRight')
    await expect(page.locator('#song')).toHaveText('Cyberpunk Moonlight Sonata')
    await expect(page.locator('#idx')).toHaveText('02 / 03')
    await expect(page.locator('#cover')).toHaveAttribute('data-motif', 'wave')
    await page.keyboard.press('ArrowLeft')
    await expect(page.locator('#song')).toHaveText('Crystal Cave')
    await expect(page.locator('#idx')).toHaveText('01 / 03')

    await expect(page.locator('#vol')).toHaveValue('80')
    await page.keyboard.press('ArrowUp')
    await expect(page.locator('#vol')).toHaveValue('85')
    await expect(page.locator('#volVal')).toHaveText('85')
    await expect.poll(async () => (await audioInfo(page)).volume).toBeCloseTo(0.85, 2)
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('#vol')).toHaveValue('80')
    await expect(page.locator('#volVal')).toHaveText('80')

    await page.keyboard.press('m')
    await expect.poll(async () => (await audioInfo(page)).muted).toBe(true)
    await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#mute')).toHaveAttribute('aria-label', '取消静音')
    await page.keyboard.press('M')
    await expect.poll(async () => (await audioInfo(page)).muted).toBe(false)
    await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('#mute')).toHaveAttribute('aria-label', '静音')

    // / 聚焦搜索框并全选已有文字
    const q = page.locator('#q')
    await q.fill('Crystal')
    await q.evaluate((el) => (el as HTMLInputElement).blur())
    await page.keyboard.press('/')
    await expect(q).toBeFocused()
    const selection = await q.evaluate((el) => {
      const input = el as HTMLInputElement
      return {
        value: input.value,
        start: input.selectionStart ?? -1,
        end: input.selectionEnd ?? -1,
      }
    })
    expect(selection.value).toBe('Crystal')
    expect(selection.start).toBe(0)
    expect(selection.end).toBe(7)

    // 输入框内按空格：不能开始播放，当前进度不变
    await q.fill('')
    const before = await audioInfo(page)
    await page.keyboard.press('Space')
    await page.waitForTimeout(200)
    let after = await audioInfo(page)
    expect(after.paused).toBe(true)
    expect(after.currentTime).toBe(before.currentTime)

    // 输入框内按 m：输入字母，不切换静音
    await q.fill('')
    await page.keyboard.press('m')
    await expect(q).toHaveValue('m')
    after = await audioInfo(page)
    expect(after.muted).toBe(false)
    expect(after.paused).toBe(true)
  })

  test('首曲加载失败：约 2 秒后自动切到下一首并播放，不无限重试', async ({ page }) => {
    let failedHits = 0
    await page.route('**/audio/song18-crystal-cave.mp3', async (route) => {
      failedHits += 1
      // 稍等一下再断：让测试的点击用户激活发生在加载失败之前，接近真实用户点播放的场景
      await new Promise((resolve) => setTimeout(resolve, 800))
      await route.abort()
    })
    await gotoLumen(page)
    // 点非交互的快捷键说明提供用户激活（不切换播放/暂停），确保 2 秒后的自动切歌能出声
    await page.locator('#shortcuts').click()
    await expect(page.locator('#song')).toHaveText('Cyberpunk Moonlight Sonata', { timeout: 9000 })
    await expect(page.locator('#idx')).toHaveText('02 / 03')
    await expect(page.locator('#cover')).toHaveAttribute('data-motif', 'wave')
    await expect.poll(async () => (await audioInfo(page)).paused, { timeout: 8000 }).toBe(false)

    // 稳定等待：没有循环回第一首，也没有停掉
    await page.waitForTimeout(2000)
    await expect(page.locator('#song')).toHaveText('Cyberpunk Moonlight Sonata')
    await expect(page.locator('#idx')).toHaveText('02 / 03')
    await expect.poll(async () => (await audioInfo(page)).paused).toBe(false)
    expect(failedHits).toBeGreaterThan(0)
  })

  test('全部音频失败：停在错误态并显示重试，手动重试可再次请求并恢复播放', async ({ page }) => {
    const audioRequests = trackAudioRequests(page)
    await page.route('**/audio/*.mp3', (route) => route.abort())
    await gotoLumen(page)

    await expect(page.locator('#retry')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('#statusError')).toContainText('加载失败')
    await expect(page.locator('#song')).toHaveText('8bit Bossa')

    // 3 秒后仍是错误态、曲目不再变化，说明没有无限循环
    const hitsAtError = audioRequests.length
    await page.waitForTimeout(3000)
    await expect(page.locator('#retry')).toBeVisible()
    await expect(page.locator('#song')).toHaveText('8bit Bossa')
    expect(audioRequests.length).toBe(hitsAtError)

    // 放开音频路由后点重试：应有新的资源请求并进入播放
    await page.unroute('**/audio/*.mp3')
    const beforeRetry = audioRequests.length
    await page.locator('#retry').click()
    await expect
      .poll(() => audioRequests.slice(beforeRetry).some((url) => url.includes('8bit-bossa.mp3')))
      .toBe(true)
    await expect(page.locator('#retry')).toBeHidden({ timeout: 8000 })
    await expect.poll(async () => (await audioInfo(page)).paused, { timeout: 8000 }).toBe(false)
  })

  test('下一首预加载：剩余 ≤8s 时请求下一首，暂停后释放预加载元素', async ({ page }) => {
    const audioRequests = trackAudioRequests(page)
    // 测试钩子：只记录页面 new Audio() 创建的元素，不读取页面闭包内部变量
    await page.addInitScript(() => {
      const created: HTMLAudioElement[] = []
      const w = window as unknown as { __lumenAudios?: HTMLAudioElement[] }
      w.__lumenAudios = created
      const NativeAudio = window.Audio
      const target = window as unknown as Record<string, unknown>
      target.Audio = new Proxy(NativeAudio, {
        construct(proxyTarget, args) {
          const Ctor = proxyTarget as unknown as AudioConstructor
          const instance = new Ctor(...args)
          created.push(instance)
          return instance
        },
      })
    })
    await gotoLumen(page)

    // 等元数据就绪，先把当前曲目放到结尾前 5 秒，再开始播放触发预加载
    await expect
      .poll(async () => {
        const duration = (await audioInfo(page)).duration
        return Number.isFinite(duration) && duration > 8
      })
      .toBe(true)
    await page.evaluate(() => {
      const audio = document.querySelector('#audio') as HTMLAudioElement
      audio.currentTime = audio.duration - 5
    })
    const nextRequestsBefore = audioRequests.filter((url) =>
      url.includes('cyberpunk-moonlight-sonata.mp3'),
    ).length
    await page.locator('#play').click()
    await expect.poll(async () => (await audioInfo(page)).paused, { timeout: 8000 }).toBe(false)

    await expect
      .poll(() =>
        audioRequests.filter((url) => url.includes('cyberpunk-moonlight-sonata.mp3')).length,
      )
      .toBeGreaterThan(nextRequestsBefore)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const w = window as unknown as { __lumenAudios?: HTMLAudioElement[] }
          const list = w.__lumenAudios ?? []
          return list.some((audio) =>
            (audio.getAttribute('src') ?? '').includes('cyberpunk-moonlight-sonata.mp3'),
          )
        }),
      )
      .toBe(true)
    await expect(page.locator('#song')).toHaveText('Crystal Cave')

    // 暂停应释放预加载：记录到的预加载元素 src 被清空
    await page.evaluate(() => {
      const audio = document.querySelector('#audio') as HTMLAudioElement
      audio.pause()
    })
    await expect.poll(async () => (await audioInfo(page)).paused).toBe(true)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const w = window as unknown as { __lumenAudios?: HTMLAudioElement[] }
          const list = w.__lumenAudios ?? []
          return list.length > 0 && list.every((audio) => (audio.getAttribute('src') ?? '') === '')
        }),
      )
      .toBe(true)
  })

  test('回归：真实播放推进、音量/进度、搜索不打断、列表切歌、Range 206 与自动下一首', async ({
    page,
  }) => {
    const audioResponses: number[] = []
    page.on('response', (response) => {
      if (response.url().includes('/audio/')) audioResponses.push(response.status())
    })
    await gotoLumen(page)

    expect((await audioInfo(page)).paused).toBe(true)
    await page.locator('#play').click()
    await expect.poll(async () => (await audioInfo(page)).paused, { timeout: 8000 }).toBe(false)
    await expect.poll(async () => (await audioInfo(page)).currentTime).toBeGreaterThan(0.2)

    // 播放确实在推进
    const beforeProgress = (await audioInfo(page)).currentTime
    await page.waitForTimeout(300)
    expect((await audioInfo(page)).currentTime).toBeGreaterThan(beforeProgress)

    // 本地 standalone 服务对音频 Range 请求返回 206
    await expect.poll(() => audioResponses.some((status) => status === 206), { timeout: 8000 }).toBe(
      true,
    )

    const duration = (await audioInfo(page)).duration
    expect(Number.isFinite(duration)).toBe(true)
    expect(duration).toBeGreaterThan(5)

    // 音量滑杆
    await page.locator('#vol').evaluate((el) => {
      const input = el as HTMLInputElement
      input.value = '55'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await expect(page.locator('#volVal')).toHaveText('55')
    await expect.poll(async () => (await audioInfo(page)).volume).toBeCloseTo(0.55, 2)

    // 拖动进度到 30%
    await page.locator('#seek').evaluate((el) => {
      const input = el as HTMLInputElement
      input.value = '300'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await expect
      .poll(async () => (await audioInfo(page)).currentTime)
      .toBeGreaterThan(duration * 0.2)

    // 点击列表切歌，且保持播放
    await page.locator('#list .row[data-id="cyberpunk-moonlight"]').click()
    await expect(page.locator('#song')).toHaveText('Cyberpunk Moonlight Sonata')
    await expect(page.locator('#idx')).toHaveText('02 / 03')
    await expect(page.locator('#cover')).toHaveAttribute('data-motif', 'wave')
    await expect.poll(async () => (await audioInfo(page)).paused, { timeout: 8000 }).toBe(false)

    // 搜索过滤列表，但不打断当前正在播放的曲目
    const q = page.locator('#q')
    await q.fill('bossa')
    await expect(page.locator('#list .row')).toHaveCount(1)
    await expect(page.locator('#song')).toHaveText('Cyberpunk Moonlight Sonata')
    await expect.poll(async () => (await audioInfo(page)).paused).toBe(false)
    await q.fill('')
    await expect(page.locator('#list .row')).toHaveCount(3)

    // 自然播放到结尾后自动切下一首（顺序模式：Cyberpunk → 8bit Bossa）
    const duration2 = (await audioInfo(page)).duration
    expect(Number.isFinite(duration2)).toBe(true)
    await page.evaluate(() => {
      const audio = document.querySelector('#audio') as HTMLAudioElement
      audio.currentTime = Math.max(0, audio.duration - 0.4)
    })
    await expect(page.locator('#song')).toHaveText('8bit Bossa', { timeout: 10_000 })
    await expect(page.locator('#idx')).toHaveText('03 / 03')
    await expect.poll(async () => (await audioInfo(page)).paused, { timeout: 8000 }).toBe(false)
  })

  test('本地文件回归：添加 WAV、真实播放、移除当前本地曲目后回到列表曲目', async ({ page }) => {
    await gotoLumen(page)
    await page.locator('#file').setInputFiles(makeToneWav())
    await expect(page.locator('#list .row-item')).toHaveCount(4)

    const localRow = page.locator('#list .row').filter({ hasText: 'lumen-tone.wav' })
    await expect(localRow).toHaveCount(1)
    await localRow.click()
    await expect(page.locator('#song')).toHaveText('lumen-tone.wav')
    await expect(page.locator('#idx')).toHaveText('04 / 04')
    await expect(page.locator('#chipLocal')).toBeVisible()
    await expect.poll(async () => (await audioInfo(page)).currentSrc.startsWith('blob:')).toBe(true)
    await expect.poll(async () => (await audioInfo(page)).paused, { timeout: 8000 }).toBe(false)
    await expect.poll(async () => (await audioInfo(page)).currentTime).toBeGreaterThan(0.1)

    await page.locator('.row-del').click()
    await expect(page.locator('#list .row-item')).toHaveCount(3)
    await expect(localRow).toHaveCount(0)
    await expect(page.locator('#song')).toHaveText('8bit Bossa')
    await expect(page.locator('#idx')).toHaveText('03 / 03')
    await expect(page.locator('#chipLocal')).toBeHidden()
  })
})
