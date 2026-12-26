# CHANGELOG

## 2.0.0 — 2026-12-25

从「展示样张」升级为可被其他项目直接引用的组件库 + 可交互文档页。

### 新增

- `aurora-ui.css`：独立样式表，`au-` 前缀，CSS 变量 token，浅色 / 暗色（`data-aurora-theme` 与 `data-theme` 都支持），可直接 `<link>`。
- `aurora-ui.js`：无框架行为层，暴露 `window.Aurora`（`toast()` / `loading()` / `openModal()` / `closeModal()` / `init()`），自动初始化 `data-au-*`。
- 组件：Button（4 变体 × 3 尺寸 × disabled/loading）、Field（input/textarea/select + hint/error/必填）、Checkbox / Radio / Switch（原生语义）、Segmented（radio 语义 + 方向键）、Card / Badge / Tag、Tabs（roving tabindex）、Modal（原生 `<dialog>` + `showModal`）、Toast（`aria-live`）、Tooltip、Progress / Skeleton / Avatar / Menu。
- 文档页：每个组件都有可操作示例 + 「复制代码」按钮（复制对应 `<pre><code>`）、下载 CSS / JS（`download` 属性）、最小接入片段、版本与更新日期。

### 保留

- 原有视觉语言：`#F6FAFF / #171A1F` 底色、`#2563EB` 主色、16 / 22px 圆角、Inter + 系统字体栈、渐变陈列舞台。
- 原「暗色跟随系统」开关的位置与气质（现在是原生 checkbox 驱动的 Switch）。

### 变更

- 旧的 `<button role="switch" aria-checked>` 换成原生 `<input type="checkbox">` + 自定义外观，避免每处都要自己接键盘事件；`Space` 由浏览器保证。
- 次要文字色从 `#64748B` 加深到 `#5C6B80`，浅底对比度从 4.5 提到 5.2；输入框描边改用 `--au-field-border`（≥3:1）。

### 修正

- 按钮 `au-btn--sm` 视觉更小但触控高度保持 44px。
- Tag 删除按钮、Toast / Modal 关闭按钮补足 44px 热区。
- `prefers-reduced-motion` 下停掉全部非必要动效。