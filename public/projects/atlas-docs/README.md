# Atlas 文档站（工作台版）

`public/projects/atlas-docs/` 从“教你怎么用 Atlas”的教程页，改成了浏览器里真正能用的文档工作台：
写 Markdown、实时预览、多文档管理、导入 `.md`、导出能离线打开的整套静态站。

纯静态、零外部请求；数据都存在本机。

## 文件

| 文件 | 作用 |
| --- | --- |
| `index.html` | 工作台外壳（工具栏 / 侧栏 / 编辑 | 预览） |
| `atlas.css` | 全部样式：沿用原页面配色与字体栈，工作台与导出站共用 |
| `app.js` | 多文档状态、自动保存、导入、导出（ZIP 用 STORE + CRC32 在浏览器内生成） |
| `vendor/md.js` | 自研 Markdown 渲染器 + 白名单净化器（见 `vendor/README.md`） |
| `README.md` | 本文件 |

## 数据

- `localStorage["nimbus:atlas:docs"]`：文档数组，每项 `{ id, title, body, locked, updatedAt }`。
- `localStorage["nimbus:atlas:current"]`：当前选中文档的 `id`（可选，缺失时取第一篇）。
- 首次打开没有数据时写入三篇预置文档（旧教程页的“快速开始 / 写作 / 部署”，已改成 Markdown）。
- 编辑防抖 **500ms** 落盘；`Ctrl/Cmd+S`、切换文档、页面隐藏/卸载时会立即落盘。
- `locked` 为 `false` 时，标题跟随正文里第一个 `# 一级标题`；在标题框里手动改过一次即 `locked = true`，
  之后标题不再被正文覆盖。导入的文档以文件名为标题（同样 `locked = true`）。

## 操作

- 侧栏：搜索（标题 + 正文）、文档列表、「+ 新建」、「导入 .md」、「导出」。
- 标题栏：直接改标题（即重命名）；「删除」会先弹确认框，至少保留一篇。
- 编辑区：`textarea`，右栏实时预览；移动端顶部有「编辑 / 预览」分段切换。
- 预览：代码块右上角「复制」，二级/三级标题自动进侧栏目录，标题尾部 `#` 是锚点链接。
- 导入：按钮选择或把文件拖到工作台上，可一次多个 `.md`，重名自动加 `(2)`、`(3)`。
- 导出：整套静态站 ZIP / 当前文档单文件 HTML（样式脚本内联）/ 项目数据 JSON。

## 导出的 ZIP 结构

```
index.html            首页：文档卡片列表
d-<slug>.html         每篇文档一页（侧栏互链、上下篇、本文目录）
atlas.css             站点样式（与工作台同一份）
atlas.js              复制按钮/表格滚动的运行时（由工作台生成）
README.txt            打开方式说明
```

- 文件名只由 `[a-z0-9-]` 组成，加 `d-` 前缀；不含 `/`、`..`、控制字符，也不会撞上 `index.html`。
- 文档正文在导出前重新过一遍与预览完全相同的净化函数。
- 解压后双击 `index.html` 即可离线浏览，页面之间相对链接可互相跳转，没有任何外部请求。

## 安全

- Markdown 里的原始 HTML 一律按文字显示（转义后才进 DOM），不执行。
- 渲染结果统一走 `AtlasMD.sanitize()`：标签、属性、URL scheme 三层白名单；
  `javascript:` / `data:` 等链接被降级成文字并标注“链接已忽略”。
- 外链只允许 `http(s)`，补 `rel="noopener noreferrer"`。
- 图片不加载：`http(s)` / `data:` 图片都渲染成占位块（`http(s)` 额外给“打开原图”链接），
  保证离线打开时页面不发起远程请求。
- 用户文字一律走 `textContent` / DOM API；唯一使用 `innerHTML` 的地方是净化后的预览。

## 自动化测试可用的钩子

`#app`、`#stage`、`#doc-list`、`#doc-search`、`#btn-new`、`#btn-import`、`#file-input`、
`#export-menu`（`<details>`）、`#menu-zip`、`#menu-single`、`#menu-json`、`#doc-title`、
`#btn-delete`、`#confirm-dialog`、`#confirm-text`、`#confirm-yes`、`#confirm-no`、
`#editor`、`#preview`、`#preview-empty`、`#save-state`、`#toast`、`#toc`、`#doc-count`。

## 已知限制

- Markdown 子集自研（见 `vendor/README.md`），不追求 CommonMark 全兼容。
- 不做版本历史/撤销栈：删除文档不可恢复（有确认框兜底）。
- 不做发布/同步：导出是唯一出口，没有后端。
- 标题重复不会自动改（只有导入时按文件名去重），两篇同名文档在导出时按顺序得到
  `d-doc.html` / `d-doc-2.html`。