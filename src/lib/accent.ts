/**
 * 主色（accent）派生：唯一的颜色算法。
 *
 * 两处消费：
 * 1. 服务端 / 组件（本文件的 TS 实现）；
 * 2. `<head>` 内联防闪脚本（本文件导出的 `ACCENT_SCRIPT_FN`，ES5 字符串，同一算法的手写副本）。
 *
 * 两份实现必须逐值一致：`tests/unit/accent.test.ts` 用 `new Function` 执行内联字符串
 * 与 `deriveAccentVars()` 的返回值做全量比对，任何一边改了却没同步都会被单测挡住。
 */

export const ACCENT_COOKIE = 'nimbus_accent'
export const THEME_COOKIE = 'theme'
export const GUEST_ACCENT_KEY = 'nimbus:accent'
export const GUEST_THEME_KEY = 'nimbus:guest_theme'

export type ThemeMode = 'light' | 'dark'
export type ThemeChoice = 'system' | 'light' | 'dark'

export const DEFAULT_ACCENT = '#2563EB'

/** 6 组预设：名称在 zh.ts 的 accent.preset.* 里（顺序必须与这里一致）。 */
export const ACCENT_PRESETS = [
  { id: 'sea', value: '#2563EB' },
  { id: 'iris', value: '#6D28D9' },
  { id: 'mint', value: '#0F766E' },
  { id: 'rose', value: '#BE123C' },
  { id: 'sunset', value: '#B45309' },
  { id: 'graphite', value: '#475569' },
] as const

export type AccentPresetId = (typeof ACCENT_PRESETS)[number]['id']

export const ACCENT_RE = /^#[0-9A-Fa-f]{6}$/
const MIN_CONTRAST = 4.5

/** 表面色（与 globals.css 的 token 保持一致，派生对比度时用）。 */
export const SURFACES = {
  light: { bg: '#F6FAFF', surface: '#FFFFFF', text: '#0F172A', input: '#FFFFFF' },
  dark: { bg: '#171A1F', surface: '#1E222A', text: '#F5F7FA', input: '#262B34' },
} as const

export const ACCENT_VAR_NAMES = [
  '--accent',
  '--brand-solid',
  '--brand-solid-hover',
  '--brand-text',
  '--on-brand',
  '--brand-soft',
  '--brand-50',
  '--orb1',
  '--orb2',
  '--orb1-op',
  '--orb2-op',
  '--art-bg',
  '--auth-left-bg',
  '--avatar-from',
  '--avatar-to',
] as const

export type AccentVars = Record<(typeof ACCENT_VAR_NAMES)[number], string>

/** 统一成 `#RRGGBB`（大写）；非法返回 null。 */
export function normalizeAccent(value: string | null | undefined): string | null {
  if (!value) return null
  const raw = value.trim()
  if (!ACCENT_RE.test(raw)) return null
  return `#${raw.slice(1).toUpperCase()}`
}

export function isAccent(value: string | null | undefined): boolean {
  return normalizeAccent(value) !== null
}

export function hexToRgb(hex: string): [number, number, number] {
  const normalized = normalizeAccent(hex) ?? DEFAULT_ACCENT
  return [
    Number.parseInt(normalized.slice(1, 3), 16),
    Number.parseInt(normalized.slice(3, 5), 16),
    Number.parseInt(normalized.slice(5, 7), 16),
  ]
}

export function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')
  return `#${to(r)}${to(g)}${to(b)}`.toUpperCase()
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

/** a、b 两个 `#RRGGBB` 按 amount（0–1）朝 b 混合；amount=0 返回 a。 */
export function blend(a: string, b: string, amount: number): string {
  const [ar, ag, ab] = hexToRgb(a)
  const [br, bg, bb] = hexToRgb(b)
  const t = clamp(amount, 0, 1)
  return rgbToHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t)
}

function channelLuminance(c: number): number {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex)
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b)
}

/** WCAG 对比度（1–21）。 */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const light = Math.max(la, lb)
  const dark = Math.min(la, lb)
  return (light + 0.05) / (dark + 0.05)
}

export function rgbToHsl(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255) as [number, number, number]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
  else if (max === g) h = ((b - r) / d + 2) / 6
  else h = ((r - g) / d + 4) / 6
  return [h, s, l]
}

export function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 1) + 1) % 1
  if (s === 0) {
    const v = Math.round(l * 255)
    return rgbToHex(v, v, v)
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const channel = (tRaw: number) => {
    let t = tRaw
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return rgbToHex(channel(hue + 1 / 3) * 255, channel(hue) * 255, channel(hue - 1 / 3) * 255)
}

/** 只转色相（保留饱和度/亮度），用于次级氛围色。 */
export function hueShift(hex: string, degrees: number): string {
  const [h, s, l] = rgbToHsl(hex)
  return hslToHex(h + degrees / 360, s, l)
}

/** 朝目标色混合直到对比度达标（最多 50 步，步长 0.02）。 */
function ensureContrast(fg: string, bg: string, toward: string): string {
  if (contrastRatio(fg, bg) >= MIN_CONTRAST) return fg
  let out = fg
  for (let i = 1; i <= 50; i += 1) {
    out = blend(fg, toward, i * 0.02)
    if (contrastRatio(out, bg) >= MIN_CONTRAST) return out
  }
  return blend(fg, toward, 1)
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r},${g},${b},${alpha})`
}

/**
 * accent → 主站 CSS 变量。
 * - `--brand-text` 与页面背景至少 4.5:1；
 * - `--on-brand` 按 solid 亮度选深/浅字，两者都不够时把 solid 朝黑/白推；
 * - `--brand-solid` 尽量保留所选色相（只有对比度不达标才挪动）；
 * - 语义色（danger/success）不动。
 */
export function deriveAccentVars(accentInput: string, mode: ThemeMode): AccentVars {
  const accent = normalizeAccent(accentInput) ?? DEFAULT_ACCENT
  const surf = SURFACES[mode]
  const isLight = mode === 'light'

  // 1) solid：先看白字还是深字更合适；都不达标就把 solid 往暗/亮推
  let solid = accent
  let onBrand = contrastRatio('#FFFFFF', solid) >= contrastRatio(surf.text, solid) ? '#FFFFFF' : surf.text
  if (contrastRatio(onBrand, solid) < MIN_CONTRAST) {
    // 按 onBrand 的亮度决定推色方向：亮色字向黑推 solid，暗色字向白推。
    // （按字面颜色判断会在 dark + 近白实色时推错方向，导致 on-brand 对比度不达标）
    const toward = relativeLuminance(onBrand) > 0.5 ? '#000000' : '#FFFFFF'
    for (let i = 1; i <= 50; i += 1) {
      solid = blend(accent, toward, i * 0.02)
      if (contrastRatio(onBrand, solid) >= MIN_CONTRAST) break
    }
  }
  const solidHover = isLight ? blend(solid, '#000000', 0.12) : blend(solid, '#FFFFFF', 0.12)

  // 2) text：对比度不足时朝背景的反方向推
  const textToward = isLight ? '#000000' : '#FFFFFF'
  const brandText = ensureContrast(isLight ? solid : blend(solid, '#FFFFFF', 0.2), surf.bg, textToward)

  // 3) 柔和底色：按 accent 强度 9%（light）/ 18%（dark）与表面混合
  const softBase = isLight ? surf.bg : surf.surface
  const soft = blend(softBase, accent, isLight ? 0.09 : 0.18)

  // 4) 装饰渐变：主色 + 轻量色相偏移
  const orb1Inner = isLight ? blend(accent, '#FFFFFF', 0.55) : blend(accent, '#FFFFFF', 0.12)
  const orb1Mid = isLight ? blend(accent, '#FFFFFF', 0.18) : blend(accent, '#000000', 0.2)
  const orb2Inner = isLight ? hueShift(blend(accent, '#FFFFFF', 0.6), 16) : hueShift(blend(accent, '#FFFFFF', 0.1), 14)
  const orb2Mid = isLight ? hueShift(blend(accent, '#FFFFFF', 0.22), 24) : hueShift(blend(accent, '#000000', 0.22), 20)
  // 渐变字符串去掉分隔逗号后的空格，与首屏内联脚本的输出逐字节一致。
  const orb1 = `radial-gradient(circle at 32% 30%,${orb1Inner} 0%,${orb1Mid} 46%,${rgba(orb1Mid, 0)} 70%)`
  const orb2 = `radial-gradient(circle at 40% 40%,${orb2Inner} 0%,${orb2Mid} 50%,${rgba(orb2Mid, 0)} 72%)`

  const artBg = isLight
    ? `linear-gradient(150deg,${blend(surf.bg, accent, 0.1)} 0%,#F7FAFF 46%,${blend(surf.bg, accent, 0.16)} 100%)`
    : `linear-gradient(150deg,${blend(surf.bg, accent, 0.16)} 0%,${surf.bg} 46%,${blend(surf.bg, accent, 0.2)} 100%)`

  const authLeftBg = isLight
    ? `linear-gradient(155deg,${blend(surf.bg, accent, 0.16)} 0%,${blend(surf.bg, accent, 0.08)} 48%,${blend(surf.bg, accent, 0.24)} 100%)`
    : `linear-gradient(155deg,${blend(surf.bg, accent, 0.18)} 0%,${blend(surf.bg, accent, 0.1)} 50%,${blend(surf.bg, accent, 0.26)} 100%)`

  const avatarFrom = blend(accent, '#FFFFFF', isLight ? 0.48 : 0.3)
  const avatarTo = isLight ? solid : blend(solid, '#FFFFFF', 0.06)

  return {
    '--accent': accent,
    '--brand-solid': solid,
    '--brand-solid-hover': solidHover,
    '--brand-text': brandText,
    '--on-brand': onBrand,
    '--brand-soft': soft,
    '--brand-50': soft,
    '--orb1': orb1,
    '--orb2': orb2,
    '--orb1-op': isLight ? '0.85' : '0.48',
    '--orb2-op': isLight ? '0.6' : '0.36',
    '--art-bg': artBg,
    '--auth-left-bg': authLeftBg,
    '--avatar-from': avatarFrom,
    '--avatar-to': avatarTo,
  }
}

export type AccentAdjustment = {
  requested: string
  solid: string
  text: string
  adjusted: boolean
  solidAdjusted: boolean
  textAdjusted: boolean
}

/**
 * 对比度微调检测：派生算法可能在对比度不足时移动按钮主色（`--brand-solid`）或
 * 按钮文字色（`--brand-text`）。只新增检测；`deriveAccentVars` 仅在 v3 顺带修复了
 * on-brand 推色方向的既有边界 bug（见上）。
 *
 * 文字色基线取安全修正前的值：light 为规范化 accent，dark 为 accent 与白 20% 混合。
 * （light 下若 solid 已被移动，文字色自然会随之变化，此时 solidAdjusted 已能覆盖。）
 */
export function accentAdjustment(accentInput: string, mode: ThemeMode): AccentAdjustment {
  const requested = normalizeAccent(accentInput) ?? DEFAULT_ACCENT
  const vars = deriveAccentVars(requested, mode)
  const solid = vars['--brand-solid']
  const text = vars['--brand-text']
  const textBaseline = mode === 'light' ? requested : blend(requested, '#FFFFFF', 0.2)
  const solidAdjusted = solid !== requested
  const textAdjusted = text !== textBaseline
  return {
    requested,
    solid,
    text,
    adjusted: solidAdjusted || textAdjusted,
    solidAdjusted,
    textAdjusted,
  }
}

/** 变量 → `k:v;k:v`（可直接塞进 style 或 documentElement 上批量 setProperty）。 */
export function accentVarsToStyle(vars: AccentVars): string {
  return ACCENT_VAR_NAMES.map((name) => `${name}:${vars[name]}`).join(';')
}

/**
 * 内联首屏脚本里的同一算法（ES5，无模板字符串、无箭头函数）。
 * 挂到 `window.__nimbusAccent(accent, mode)`，返回 CSS 变量对象。
 * 与 `deriveAccentVars()` 的等价性由单测保证。
 */
export const ACCENT_SCRIPT_FN = `var __nimbusAccent=function(accent,mode){var S={light:{bg:'#F6FAFF',surface:'#FFFFFF',text:'#0F172A'},dark:{bg:'#171A1F',surface:'#1E222A',text:'#F5F7FA'}};var surf=S[mode==='dark'?'dark':'light'];var isLight=mode!=='dark';var ACC='#2563EB';function cl(v,a,b){return v<a?a:v>b?b:v}function px(h){var n=/^#[0-9A-Fa-f]{6}$/.test(h||'')?h:ACC;return [parseInt(n.substr(1,2),16),parseInt(n.substr(3,2),16),parseInt(n.substr(5,2),16)]}function hx(r,g,b){function t(v){var s=cl(Math.round(v),0,255).toString(16);return s.length<2?'0'+s:s}return ('#'+t(r)+t(g)+t(b)).toUpperCase()}function bl(a,b,am){var A=px(a),B=px(b),t=cl(am,0,1);return hx(A[0]+(B[0]-A[0])*t,A[1]+(B[1]-A[1])*t,A[2]+(B[2]-A[2])*t)}function ch(c){var s=c/255;return s<=0.03928?s/12.92:Math.pow((s+0.055)/1.055,2.4)}function lum(h){var c=px(h);return 0.2126*ch(c[0])+0.7152*ch(c[1])+0.0722*ch(c[2])}function cr(a,b){var x=lum(a),y=lum(b),hi=Math.max(x,y),lo=Math.min(x,y);return (hi+0.05)/(lo+0.05)}function hsl(h){var c=px(h),r=c[0]/255,g=c[1]/255,b=c[2]/255,mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/2;if(mx===mn)return [0,0,l];var d=mx-mn,s=l>0.5?d/(2-mx-mn):d/(mx+mn),hu;if(mx===r)hu=((g-b)/d+(g<b?6:0))/6;else if(mx===g)hu=((b-r)/d+2)/6;else hu=((r-g)/d+4)/6;return [hu,s,l]}function fromHsl(hu,s,l){hu=((hu%1)+1)%1;if(s===0){var v=Math.round(l*255);return hx(v,v,v)}var q=l<0.5?l*(1+s):l+s-l*s,p=2*l-q;function cc(t){if(t<0)t+=1;if(t>1)t-=1;if(t<1/6)return p+(q-p)*6*t;if(t<1/2)return q;if(t<2/3)return p+(q-p)*(2/3-t)*6;return p}return hx(cc(hu+1/3)*255,cc(hu)*255,cc(hu-1/3)*255)}function hue(h,dg){var v=hsl(h);return fromHsl(v[0]+dg/360,v[1],v[2])}function ec(fg,bg,tw){if(cr(fg,bg)>=4.5)return fg;var out=fg;for(var i=1;i<=50;i++){out=bl(fg,tw,i*0.02);if(cr(out,bg)>=4.5)return out}return bl(fg,tw,1)}function rg(h,a){var c=px(h);return 'rgba('+c[0]+','+c[1]+','+c[2]+','+a+')'}var acc=/^#[0-9A-Fa-f]{6}$/.test(accent||'')?'#'+accent.substr(1).toUpperCase():ACC;var solid=acc,onBrand=cr('#FFFFFF',solid)>=cr(surf.text,solid)?'#FFFFFF':surf.text;if(cr(onBrand,solid)<4.5){var tw=lum(onBrand)>0.5?'#000000':'#FFFFFF';solid=acc;for(var j=1;j<=50;j++){solid=bl(acc,tw,j*0.02);if(cr(onBrand,solid)>=4.5)break}}var solidHover=isLight?bl(solid,'#000000',0.12):bl(solid,'#FFFFFF',0.12);var brandText=ec(isLight?solid:bl(solid,'#FFFFFF',0.2),surf.bg,isLight?'#000000':'#FFFFFF');var soft=bl(isLight?surf.bg:surf.surface,acc,isLight?0.09:0.18);var o1i=isLight?bl(acc,'#FFFFFF',0.55):bl(acc,'#FFFFFF',0.12);var o1m=isLight?bl(acc,'#FFFFFF',0.18):bl(acc,'#000000',0.2);var o2i=isLight?hue(bl(acc,'#FFFFFF',0.6),16):hue(bl(acc,'#FFFFFF',0.1),14);var o2m=isLight?hue(bl(acc,'#FFFFFF',0.22),24):hue(bl(acc,'#000000',0.22),20);return{'--accent':acc,'--brand-solid':solid,'--brand-solid-hover':solidHover,'--brand-text':brandText,'--on-brand':onBrand,'--brand-soft':soft,'--brand-50':soft,'--orb1':'radial-gradient(circle at 32% 30%,'+o1i+' 0%,'+o1m+' 46%,'+rg(o1m,0)+' 70%)','--orb2':'radial-gradient(circle at 40% 40%,'+o2i+' 0%,'+o2m+' 50%,'+rg(o2m,0)+' 72%)','--orb1-op':isLight?'0.85':'0.48','--orb2-op':isLight?'0.6':'0.36','--art-bg':isLight?'linear-gradient(150deg,'+bl(surf.bg,acc,0.1)+' 0%,#F7FAFF 46%,'+bl(surf.bg,acc,0.16)+' 100%)':'linear-gradient(150deg,'+bl(surf.bg,acc,0.16)+' 0%,'+surf.bg+' 46%,'+bl(surf.bg,acc,0.2)+' 100%)','--auth-left-bg':isLight?'linear-gradient(155deg,'+bl(surf.bg,acc,0.16)+' 0%,'+bl(surf.bg,acc,0.08)+' 48%,'+bl(surf.bg,acc,0.24)+' 100%)':'linear-gradient(155deg,'+bl(surf.bg,acc,0.18)+' 0%,'+bl(surf.bg,acc,0.1)+' 50%,'+bl(surf.bg,acc,0.26)+' 100%)','--avatar-from':bl(acc,'#FFFFFF',isLight?0.48:0.3),'--avatar-to':isLight?solid:bl(solid,'#FFFFFF',0.06)}};`
