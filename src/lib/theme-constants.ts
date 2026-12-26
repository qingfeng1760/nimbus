import { ACCENT_SCRIPT_FN, GUEST_ACCENT_KEY } from './accent'

/**
 * 主题常量：被 <head> 内联脚本（首屏防闪烁）、客户端切换组件共用。
 * 这段脚本必须在样式表之前执行：先定 light/dark，再把 accent 派生出的
 * CSS 变量写到 <html> 的内联 style 上（避免首屏闪白 + 闪错主色）。
 *
 * 首屏 accent 优先级（与 providers/AppearancePanel 的写入逻辑一致）：
 *   1. Cookie `nimbus_accent`（登录用户的账号值，NextResponse.cookies 会 URL 编码，这里解码）
 *   2. localStorage['nimbus:accent']（游客在本机选的颜色）
 *   3. 默认 #2563EB
 *
 * 脚本是 ES5、无外部依赖、约 5KB；其中的颜色算法与 src/lib/accent.ts 的
 * deriveAccentVars() 完全等价，等价性由 tests/unit/accent.test.ts 保证。
 */
export const THEME_SCRIPT = `(function(){try{var d=document.documentElement;var m=document.cookie.match(/(?:^|;\\s*)theme=(light|dark)/);var sys=window.matchMedia('(prefers-color-scheme: dark)').matches;var t=m?m[1]:(sys?'dark':'light');d.dataset.theme=t;d.style.colorScheme=t;var ac=null;var cm=document.cookie.match(/(?:^|;\\s*)nimbus_accent=([^;]+)/);if(cm){try{ac=decodeURIComponent(cm[1])}catch(e){ac=cm[1]}}if(!/^#[0-9A-Fa-f]{6}$/.test(ac||'')){try{ac=localStorage.getItem('${GUEST_ACCENT_KEY}')}catch(e){ac=null}}${ACCENT_SCRIPT_FN};var v=__nimbusAccent(ac,t);for(var k in v){d.style.setProperty(k,v[k])}}catch(e){}})()`