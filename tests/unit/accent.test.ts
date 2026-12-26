import { describe, expect, it } from 'vitest'
import {
  ACCENT_PRESETS,
  ACCENT_SCRIPT_FN,
  ACCENT_VAR_NAMES,
  DEFAULT_ACCENT,
  SURFACES,
  accentAdjustment,
  contrastRatio,
  deriveAccentVars,
  normalizeAccent,
  type ThemeMode,
} from '@/lib/accent'

type InlineAccent = (accent: string, mode: string) => Record<string, string>

const MODES: ThemeMode[] = ['light', 'dark']
const EXTREMES = ['#000000', '#FFFFFF', '#808080']
const SAMPLE_COLORS = [...ACCENT_PRESETS.map((preset) => preset.value), DEFAULT_ACCENT, ...EXTREMES]

/**
 * 执行首屏内联算法。传入 window 以便脚本挂载 `window.__nimbusAccent`，
 * 同时兼容只声明 `var __nimbusAccent` 的实现。
 */
function createInlineAccent(): InlineAccent {
  const windowStub: Record<string, unknown> = {}
  const factory = new Function(
    'window',
    `${ACCENT_SCRIPT_FN}; return window.__nimbusAccent || (typeof __nimbusAccent === 'function' ? __nimbusAccent : undefined);`,
  ) as unknown as (window: Record<string, unknown>) => InlineAccent
  const fn = factory(windowStub)
  if (typeof fn !== 'function') throw new Error('ACCENT_SCRIPT_FN 未导出 __nimbusAccent')
  return fn
}

describe('normalizeAccent', () => {
  it('统一为大写 #RRGGBB，允许首尾空格', () => {
    expect(normalizeAccent('#2563eb')).toBe('#2563EB')
    expect(normalizeAccent('#AbCdEf')).toBe('#ABCDEF')
    expect(normalizeAccent('  #abcdef  ')).toBe('#ABCDEF')
  })

  it('非法输入返回 null', () => {
    for (const value of [
      '',
      null,
      undefined,
      '#',
      '#123',
      '#abcd',
      '#abcde',
      '#abcdef0',
      '2563EB',
      'red',
      '#GGGGGG',
      '#12345Z',
      'rgb(1,2,3)',
    ]) {
      expect(normalizeAccent(value as string | null | undefined)).toBeNull()
    }
  })
})

describe('deriveAccentVars 对比度', () => {
  it('预设与极端色在 light/dark 下 --brand-text 与背景 >= 4.5', () => {
    for (const mode of MODES) {
      for (const accent of SAMPLE_COLORS) {
        const vars = deriveAccentVars(accent, mode)
        expect(contrastRatio(vars['--brand-text'], SURFACES[mode].bg), `${accent} ${mode} brand-text`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('预设与极端色在 light/dark 下 --on-brand 与 --brand-solid >= 4.5', () => {
    for (const mode of MODES) {
      for (const accent of SAMPLE_COLORS) {
        const vars = deriveAccentVars(accent, mode)
        expect(contrastRatio(vars['--on-brand'], vars['--brand-solid']), `${accent} ${mode} on-brand`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('纯白 + dark：solid 会正确向黑推，--on-brand 达标（修复既有边界 bug）', () => {
    const vars = deriveAccentVars('#FFFFFF', 'dark')
    expect(vars['--brand-solid']).not.toBe('#FFFFFF')
    expect(contrastRatio(vars['--on-brand'], vars['--brand-solid'])).toBeGreaterThanOrEqual(4.5)
  })
})

describe('ACCENT_SCRIPT_FN 与 deriveAccentVars 一致性', () => {
  it('若干颜色 × 两种模式下逐变量完全一致', () => {
    const inline = createInlineAccent()
    const colors = [
      ...SAMPLE_COLORS,
      '#123456',
      '#ABCDEF',
      '#F6FAFF',
      '#0F172A',
      '#22C55E',
      '#F97316',
      '#7C3AED',
      '#0EA5E9',
    ]

    for (const mode of MODES) {
      for (const accent of colors) {
        const actual = inline(accent, mode)
        const expected = deriveAccentVars(accent, mode)
        for (const name of ACCENT_VAR_NAMES) {
          expect(actual[name], `${accent} ${mode} ${name}`).toBe(expected[name])
        }
      }
    }
  })
})

describe('accentAdjustment 对比度微调判定', () => {
  it('默认色 #2563EB 在两种模式下都不误报', () => {
    for (const mode of MODES) {
      const result = accentAdjustment(DEFAULT_ACCENT, mode)
      expect(result).toMatchObject({
        requested: DEFAULT_ACCENT,
        solid: DEFAULT_ACCENT,
        adjusted: false,
        solidAdjusted: false,
        textAdjusted: false,
      })
    }
  })

  it('浅黄 #FFFF00：light 仅微调文字色，dark 微调按钮主色', () => {
    const light = accentAdjustment('#FFFF00', 'light')
    expect(light.solid).toBe('#FFFF00')
    expect(light.solidAdjusted).toBe(false)
    expect(light.text).not.toBe('#FFFF00')
    expect(light.textAdjusted).toBe(true)
    expect(light.adjusted).toBe(true)
    expect(light.text).toBe(deriveAccentVars('#FFFF00', 'light')['--brand-text'])

    const dark = accentAdjustment('#FFFF00', 'dark')
    expect(dark.solid).not.toBe('#FFFF00')
    expect(dark.solidAdjusted).toBe(true)
    expect(dark.adjusted).toBe(true)
  })

  it('黑 / 白 / 灰在 light+dark 下标志位自洽且颜色与派生结果一致', () => {
    for (const mode of MODES) {
      for (const accent of EXTREMES) {
        const vars = deriveAccentVars(accent, mode)
        const result = accentAdjustment(accent, mode)
        expect(result.requested).toBe(accent)
        expect(result.solid).toBe(vars['--brand-solid'])
        expect(result.text).toBe(vars['--brand-text'])
        expect(result.adjusted).toBe(result.solidAdjusted || result.textAdjusted)
        expect(result.solidAdjusted).toBe(result.solid !== accent)
      }
    }
  })

  it('输入大小写规范化后再判定', () => {
    const result = accentAdjustment('#ffff00', 'light')
    expect(result.requested).toBe('#FFFF00')
    expect(result.adjusted).toBe(true)
  })
})
