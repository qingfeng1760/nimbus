# Aurora UI v2.0.0

一套零依赖、圆润克制的组件库。一个 CSS 负责外观，一个 JS 负责键盘行为，无构建步骤、无外部请求（无 CDN、无外链字体、无外链图片）。

- 版本：`2.0.0`
- 更新日期：`2026-12-25`
- 演示与文档：`index.html`（同源打开即可，页面里的每个示例都是真实可交互的）
- 文件：`aurora-ui.css`、`aurora-ui.js`

## 快速开始

```html
<link rel="stylesheet" href="aurora-ui.css">
<script src="aurora-ui.js" defer></script>

<button class="au-btn au-btn--primary" type="button" data-au-toast="已保存">保存</button>
```

样式表可以单独使用（不引 JS 也有完整外观）；JS 只增强行为，缺失时按钮、输入框、原生开关仍可用。

## 主题

```html
<!-- 整页暗色 -->
<html lang="zh-CN" data-aurora-theme="dark">

<!-- 只让某块区域暗色 -->
<div data-aurora-theme="dark">…</div>
```

`data-theme="dark"` 与 `data-aurora-theme="dark"` 等价，两种写法都支持（方便复用你已有的主题切换逻辑）。所有外观都走 CSS 变量，换主色只需覆盖 `--au-brand` / `--au-brand-text`。

常用 token：`--au-bg`、`--au-surface`、`--au-surface-2`、`--au-text`、`--au-muted`、`--au-border`、`--au-field-border`、`--au-brand`、`--au-brand-hover`、`--au-brand-text`、`--au-brand-soft`、`--au-danger`、`--au-radius-md`、`--au-shadow-card`。

## 组件

| 组件 | 类名 / API | 键盘 |
| --- | --- | --- |
| Button | `.au-btn` + `--primary` / `--secondary` / `--ghost` / `--danger`，`--sm` / `--lg` / `--block` | `Tab` 聚焦，`Enter` / `Space` 触发 |
| Field | `.au-field` / `.au-label` / `.au-input` / `.au-textarea` / `.au-select` / `.au-hint` / `.au-error` | 原生控件 |
| Checkbox | `.au-check` + `.au-check__input` | `Space` 切换 |
| Radio | `.au-check` + `.au-check__input.au-radio__input` | 组内方向键切换 |
| Switch | `.au-switch` + `.au-switch__input` + `.au-switch__track` | `Space` 切换 |
| Segmented | `.au-seg` + `.au-seg__item`（`role=radiogroup/radio`） | `←` `→` `Home` `End` |
| Card | `.au-card` + `__head/__title/__body/__foot/__kicker/__metric`，`--accent` | — |
| Badge | `.au-badge` + `--brand/success/warn/danger/neutral`，`--dot` | — |
| Tag | `.au-tag` + `--brand/--line`，`__remove` | `Tab` + `Enter` |
| Tabs | `.au-tabs` + `role=tablist/tab/tabpanel` | `←` `→` `Home` `End` |
| Modal | `dialog.au-modal` + `data-au-modal-open` / `data-au-modal-close` | `Esc` 关闭、焦点圈定 |
| Toast | `Aurora.toast()` / `data-au-toast` | 关闭按钮可聚焦 |
| Tooltip | `data-au-tooltip="说明"` | `focus` 即显示 |
| Progress | `.au-progress` + `__bar`，`role=progressbar` | — |
| Skeleton | `.au-skeleton`（`--circle`） | — |
| Avatar | `.au-avatar`（`--lg`） | — |
| Menu | `.au-menu` + `data-au-menu` | `↓` 打开、方向键移动、`Esc` 关闭 |

## JS API

```js
Aurora.version;                                  // '2.0.0'
Aurora.toast('消息', { title, tone: 'info'|'success'|'error'|'warning', duration: 4000 });
Aurora.loading(el, true | false);                // 设置/清除 aria-busy；期间点击被拦截
Aurora.openModal('dialog-id');                   // 等价于 showModal + 焦点进入
Aurora.closeModal('dialog-id');
Aurora.init();                                   // 手动初始化（一般不需要，脚本会自初始化）
```

自动初始化由 `data-au-*` 属性驱动，页面里不写任何内联事件处理器：

- `data-au-modal-open="id"` / `data-au-modal-close` / `data-au-modal-autofocus`
- `data-au-toast="文案"`，可选 `data-au-toast-title`、`data-au-toast-tone`、`data-au-toast-duration`
- `data-au-copy="#code-id"`（复制目标 `<pre><code>` 的纯文本，复制后按钮文案变成「已复制 ✓」）
- `data-au-tooltip="文案"`（自动生成 `role="tooltip"` 并建立 `aria-describedby`）
- `data-au-tag-remove`、`data-au-tabs`、`data-au-seg`、`data-au-menu`、`data-au-theme-toggle`、`data-au-form`

## 可访问性

- 全部交互可键盘完成：`Tab` / `Enter` / `Space` / `Esc` / 方向键 / `Home` / `End`。
- 焦点用 `:focus-visible` 画 2px 实线环（`--au-focus`），不依赖颜色单独传意：错误状态同时有图标 + 文案 + `aria-invalid`，Tabs / Segmented 同时改 `aria-selected` / `aria-checked` 与视觉。
- `aria-busy` 期间点击在捕获阶段被拦截，loading 不会重复提交。
- 触控目标：按钮、输入框、开关、复选/单选、Tabs、菜单项均 ≥44px（Tag 的删除按钮视觉 20px，热区补到 44px）。
- 表单错误通过 `aria-describedby` 关联，`aria-invalid="true"` 同步。
- Toast 容器常驻 `aria-live="polite"`，提示文本用 `textContent` 写入（不接受 HTML）。
- 尊重 `prefers-reduced-motion: reduce`：停掉转圈、滑入、扫光与过渡。
- 对比度：正文、次要文字、按钮、输入框、Tabs 选中态在浅色与暗色下均 ≥ 4.5:1（输入框描边 ≥ 3:1）。

## 浏览器支持

现代浏览器（Chrome / Edge / Safari / Firefox 近两年版本）。用到的特性：CSS 变量、`color-mix()`、原生 `<dialog>`、`appearance: none`、`navigator.clipboard`（不可用时回退 `execCommand`）。

## 目录

```
public/projects/aurora-ui/
├── index.html      文档 + 实时演示（822 行）
├── aurora-ui.css   样式（1392 行，全部 au- 前缀）
├── aurora-ui.js    行为层（935 行，无依赖）
├── README.md       本文件
└── CHANGELOG.md    版本记录
```

## 更新记录

见 `CHANGELOG.md`。
