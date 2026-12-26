/*!
 * Atlas 文档站 · 工作台（多文档 / 实时预览 / 导入 / 导出）
 * 与 vendor/md.js 配套：渲染结果一律经过 AtlasMD 的白名单净化，再写进 DOM。
 */
(function () {
  'use strict';

  var KEY = 'nimbus:atlas:docs';
  var CUR = 'nimbus:atlas:current';
  var MD = window.AtlasMD;
  var state = { docs: [], current: null };
  var els = {};
  var saveTimer = 0;
  var renderQueued = false;
  var toastTimer = 0;
  var cssCache = '';

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(text) { return MD ? MD.escape(text) : String(text == null ? '' : text); }
  function uid() { return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function clamp(text, max) { return String(text == null ? '' : text).slice(0, max); }

  /* ---------------- 预置文档（由旧教程页迁移而来） ---------------- */

  var SEED = [
    {
      id: 'seed-quick-start',
      title: '快速开始',
      body: [
        '# 快速开始',
        '',
        'Atlas 把一叠 Markdown 变成一页能读的文档。这一页就是示例：内容可以直接改，改完刷新也不会丢。',
        '',
        '## 从一叠文件开始',
        '',
        'Atlas 读取 `docs/` 里的 Markdown，把标题变成左侧目录，再把正文排成一页文档。右栏宽度收在 68ch，长文也不费眼。',
        '',
        '目录只取一级和二级标题。更深的标题留在正文里，不打扰目录的节奏；一级标题就是页面标题，所以一篇文档只写一个。',
        '',
        '```bash',
        'npx atlas build docs ./dist',
        '```',
        '',
        '## 安装',
        '',
        '需要 Node.js 18 或更新版本。作为项目依赖安装，不需要全局命令，也不往系统里写别的东西。',
        '',
        '```bash',
        'npm install -D atlas-docs',
        '```',
        '',
        '装好后运行一次 `npx atlas init` 会生成 `docs/` 目录和一份示例 Markdown；不初始化也可以直接放自己的文件。',
        '',
        '- 零配置：不需要 `atlas.config.js`',
        '- 默认输出：`dist/` 下的静态 HTML',
        '- 构建产物没有外部请求，断网也能打开',
        '',
        '> 提示：左侧可以切换文档，右栏是实时预览；工具栏里能导入 .md，也能把整套文档导出成离线 ZIP。'
      ].join('\n')
    },
    {
      id: 'seed-writing',
      title: '写作',
      body: [
        '# 写作',
        '',
        '在 `docs/` 里新建 Markdown 文件，一级、二级标题会自动收进目录；页面只保留正文、代码块和列表三种排版。',
        '',
        '## 标题与目录',
        '',
        '一级标题是页面标题，一篇文档只写一个；二级标题是目录项，建议 4–8 个。更深的标题留在正文里，不打扰目录的节奏。',
        '',
        '## 只渲染 Markdown',
        '',
        '正文里不要写 HTML 片段。Atlas 只渲染 Markdown，遇到标签会原样显示，既难看也不好维护。',
        '',
        '- 一级标题 = 页面标题，只写一个',
        '- 二级标题 = 目录项，建议 4–8 个',
        '- 代码块与列表保持原样，不做语法高亮',
        '- 不支持 HTML 片段，标签会原样显示',
        '',
        '## 常用写法',
        '',
        '| 写法 | 结果 |',
        '| --- | --- |',
        '| `**粗体**` | 粗体 |',
        '| `*斜体*` | 斜体 |',
        '| `~~删除~~` | 删除线 |',
        '| `` `代码` `` | 行内代码 |',
        '',
        '链接写成 `[文字](https://example.com)`，会自动带上 `rel="noopener noreferrer"`，且只允许 http(s)。',
        '',
        '外部图片不会加载，只留一个占位说明——文档站要能离线打开，就不该在打开页面时去请求别处的图。',
        '',
        '```js',
        '// 围栏代码块支持语言标注，右上角有复制按钮',
        'export function build(docs) {',
        '  return docs.map(function (doc) { return render(doc) })',
        '}',
        '```'
      ].join('\n')
    },
    {
      id: 'seed-deploy',
      title: '部署',
      body: [
        '# 部署',
        '',
        '## 静态托管',
        '',
        '构建产物是纯静态文件，放进任意静态托管即可。页面没有外部请求，断网也能打开。',
        '',
        '## 本地预览',
        '',
        '只想本地预览的话，运行 `npx atlas serve docs`，默认在 4173 端口起一个只读预览，改完 Markdown 刷新即可。',
        '',
        '```bash',
        'atlas build && cp -r dist /srv/docs',
        '```',
        '',
        '## 缓存',
        '',
        '托管平台如果支持缓存头，建议只缓存静态资源、不缓存 HTML；Markdown 改完，页面能立刻看到。',
        '',
        '## 导出',
        '',
        '工作台的「导出」可以直接把当前这套文档打包成 ZIP：解压后是一个能离线打开的静态站，篇与篇之间可以互相跳转。'
      ].join('\n')
    }
  ];

  function seedDocs() {
    return SEED.map(function (doc) {
      return { id: doc.id, title: doc.title, body: doc.body, locked: false, updatedAt: Date.now() };
    });
  }

  /* ---------------- 存储 ---------------- */

  function firstH1(body) {
    var lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
    var fence = null;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (fence) {
        if (new RegExp('^ {0,3}' + fence.char + '{' + fence.len + ',}\\s*$').test(line)) fence = null;
        continue;
      }
      var open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (open) {
        fence = { char: open[1].charAt(0), len: open[1].length };
        continue;
      }
      var m = /^ {0,3}#\s+(.+?)\s*#*\s*$/.exec(line);
      if (m) {
        var text = MD.plain(m[1]);
        if (text) return clamp(text, 120);
      }
    }
    return '';
  }

  function firstHeading(body) {
    return firstH1(body);
  }

  function normalizeDoc(raw) {
    var body = typeof raw.body === 'string' ? raw.body : '';
    var title = typeof raw.title === 'string' ? raw.title : '';
    var locked = raw.locked === true;
    if (!locked) {
      var derived = firstHeading(body);
      if (derived) title = derived;
    }
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
      title: clamp(title, 120),
      body: body,
      locked: locked,
      updatedAt: Number(raw.updatedAt) || Date.now()
    };
  }

  function load() {
    var docs = null;
    try { docs = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { docs = null; }
    if (!Array.isArray(docs) || !docs.length) docs = seedDocs();
    state.docs = docs.map(normalizeDoc);
    var cur = null;
    try { cur = localStorage.getItem(CUR); } catch (e) { cur = null; }
    state.current = state.docs.some(function (d) { return d.id === cur; }) ? cur : state.docs[0].id;
  }

  function flushSave() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    try {
      localStorage.setItem(KEY, JSON.stringify(state.docs.map(function (d) {
        return { id: d.id, title: d.title, body: d.body, locked: !!d.locked, updatedAt: d.updatedAt };
      })));
      localStorage.setItem(CUR, state.current || '');
      setSaveState('已保存 ' + clock());
    } catch (e) {
      setSaveState('保存失败：本机存储不可用或已满');
    }
  }

  function scheduleSave() {
    setSaveState('保存中…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 500);
  }

  function clock() {
    var d = new Date();
    function two(n) { return n < 10 ? '0' + n : '' + n; }
    return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
  }

  function setSaveState(text) {
    if (els.saveState) els.saveState.textContent = text;
  }

  /* ---------------- 渲染 ---------------- */

  function currentDoc() {
    for (var i = 0; i < state.docs.length; i++) if (state.docs[i].id === state.current) return state.docs[i];
    return null;
  }

  function currentIndex() {
    for (var i = 0; i < state.docs.length; i++) if (state.docs[i].id === state.current) return i;
    return -1;
  }

  function wordCount(body) {
    var text = String(body || '');
    var cjk = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    var words = (text.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
    return cjk + words;
  }

  function renderSidebar() {
    var query = (els.search.value || '').trim().toLowerCase();
    els.docs.textContent = '';
    var shown = 0;
    var frag = document.createDocumentFragment();
    state.docs.forEach(function (doc) {
      var haystack = (doc.title + '\n' + doc.body).toLowerCase();
      if (query && haystack.indexOf(query) === -1) return;
      shown++;
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'doc-item';
      btn.dataset.id = doc.id;
      btn.setAttribute('aria-current', doc.id === state.current ? 'true' : 'false');
      var title = document.createElement('span');
      title.className = 'doc-item-title';
      title.textContent = doc.title || '未命名文档';
      var meta = document.createElement('span');
      meta.className = 'doc-item-meta';
      meta.textContent = wordCount(doc.body) + ' 字';
      btn.appendChild(title);
      btn.appendChild(meta);
      btn.addEventListener('click', function () { selectDoc(doc.id); });
      li.appendChild(btn);
      frag.appendChild(li);
    });
    els.docs.appendChild(frag);
    els.docsEmpty.hidden = shown > 0;
    els.docsCount.textContent = shown + '/' + state.docs.length;
  }

  function renderToc() {
    if (!els.toc || !els.tocBlock) return;
    var headings = $$('h2, h3', els.preview);
    els.toc.textContent = '';
    if (!headings.length) {
      var empty = document.createElement('p');
      empty.className = 'toc-empty';
      empty.textContent = '这篇文档还没有二级标题';
      els.toc.appendChild(empty);
      return;
    }
    headings.forEach(function (heading) {
      var clone = heading.cloneNode(true);
      var anchor = clone.querySelector('.h-anchor');
      if (anchor) clone.removeChild(anchor);
      var link = document.createElement('a');
      link.className = 'lvl-' + heading.tagName.charAt(1);
      link.href = '#' + (heading.id || '');
      link.textContent = (clone.textContent || '').replace(/\s+/g, ' ').trim() || '（无标题）';
      link.addEventListener('click', function (event) {
        event.preventDefault();
        if (heading.scrollIntoView) heading.scrollIntoView({ block: 'start' });
        if (history.replaceState) history.replaceState(null, '', '#' + heading.id);
      });
      var li = document.createElement('li');
      li.appendChild(link);
      els.toc.appendChild(li);
    });
  }

  function renderPreview() {
    var doc = currentDoc();
    var body = doc ? doc.body : '';
    var html = MD ? MD.render(body) : '';
    els.preview.innerHTML = html; /* AtlasMD.render 的输出已经过白名单净化 */
    AtlasEnhance(els.preview);
    renderToc();
    if (els.previewEmpty) els.previewEmpty.hidden = !!(body && body.trim());
  }

  function renderAll() {
    renderSidebar();
    var doc = currentDoc();
    if (!doc) return;
    els.title.value = doc.title || '';
    els.editor.value = doc.body || '';
    renderPreview();
    setView(els.app.dataset.view || 'edit');
  }

  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(function () {
      renderQueued = false;
      renderPreview();
      renderSidebar();
    });
  }

  function selectDoc(id) {
    if (!id || id === state.current) return;
    flushSave();
    state.current = id;
    renderAll();
    scheduleSave();
    try { localStorage.setItem(CUR, id); } catch (e) { /* 忽略 */ }
  }

  function setView(view) {
    if (!els.app) return;
    els.app.dataset.view = view === 'preview' ? 'preview' : 'edit';
    $$('.tab', els.tabs).forEach(function (tab) {
      tab.setAttribute('aria-selected', tab.dataset.view === els.app.dataset.view ? 'true' : 'false');
      tab.tabIndex = tab.dataset.view === els.app.dataset.view ? 0 : -1;
    });
  }

  /* ---------------- 编辑动作 ---------------- */

  function onEditorInput() {
    var doc = currentDoc();
    if (!doc) return;
    doc.body = els.editor.value;
    doc.updatedAt = Date.now();
    if (!doc.locked) {
      var derived = firstHeading(doc.body);
      if (derived && derived !== doc.title) {
        doc.title = derived;
        els.title.value = derived;
      }
    }
    queueRender();
    scheduleSave();
  }

  function onTitleInput() {
    var doc = currentDoc();
    if (!doc) return;
    doc.title = clamp(els.title.value, 120);
    doc.locked = true;
    doc.updatedAt = Date.now();
    renderSidebar();
    scheduleSave();
  }

  function uniqueTitle(base) {
    var title = base;
    var n = 1;
    while (state.docs.some(function (d) { return d.title === title; })) {
      n++;
      title = base + ' (' + n + ')';
    }
    return title;
  }

  function newDoc() {
    flushSave();
    var doc = { id: uid(), title: '', body: '', locked: false, updatedAt: Date.now() };
    state.docs.unshift(doc);
    state.current = doc.id;
    renderAll();
    flushSave();
    els.editor.focus();
    toast('新建了一篇文档，写个一级标题就会成为它的名字');
  }

  function askDelete() {
    var doc = currentDoc();
    if (!doc) return;
    if (state.docs.length <= 1) {
      toast('至少保留一篇文档');
      return;
    }
    els.confirmText.textContent = '删除「' + (doc.title || '未命名文档') + '」？这一步不能撤销。';
    if (els.dialog.showModal) els.dialog.showModal();
    else if (window.confirm) { if (window.confirm('删除这篇文档？')) doDelete(); }
  }

  function doDelete() {
    var index = currentIndex();
    if (index < 0) return;
    state.docs.splice(index, 1);
    var next = state.docs[index] || state.docs[index - 1] || state.docs[0];
    state.current = next ? next.id : null;
    renderAll();
    flushSave();
    toast('已删除');
  }

  /* ---------------- 导入 ---------------- */

  function titleFromFile(name) {
    var base = String(name || '').replace(/\\/g, '/').split('/').pop().replace(/\.(md|markdown|txt)$/i, '');
    base = base.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    return clamp(base || '导入的文档', 120);
  }

  function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []).filter(function (file) {
      return /\.(md|markdown|txt)$/i.test(file.name || '');
    });
    if (!files.length) {
      toast('只支持 .md / .markdown 文件');
      return;
    }
    var pending = files.length;
    var added = 0;
    files.forEach(function (file) {
      var reader = new FileReader();
      reader.onload = function () {
        var body = String(reader.result || '');
        var doc = {
          id: uid(),
          title: uniqueTitle(firstH1(body) || titleFromFile(file.name)),
          body: body,
          locked: true,
          updatedAt: Date.now()
        };
        state.docs.unshift(doc);
        state.current = doc.id;
        added++;
        done();
      };
      reader.onerror = done;
      reader.readAsText(file, 'utf-8');
      function done() {
        pending--;
        if (pending > 0) return;
        renderAll();
        flushSave();
        toast('已导入 ' + added + ' 篇文档');
      }
    });
  }

  /* ---------------- 导出 ---------------- */

  function stamp() {
    var d = new Date();
    function two(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes());
  }

  function cssFromSheet() {
    var link = document.querySelector('link[rel="stylesheet"][href$="atlas.css"]');
    if (!link) return '';
    try {
      var sheet = link.sheet;
      if (!sheet || !sheet.cssRules) return '';
      return Array.prototype.map.call(sheet.cssRules, function (rule) { return rule.cssText; }).join('\n');
    } catch (e) {
      return '';
    }
  }

  var FALLBACK_CSS = [
    'body{margin:0;background:#F6FAFF;color:#0F172A;font:16px/1.7 Inter,system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}',
    '.site{max-width:1040px;margin:0 auto;padding:24px 16px 48px}',
    '.site-head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding-bottom:14px;border-bottom:1px solid #E2E8F0;margin-bottom:18px}',
    '.site-body{display:grid;grid-template-columns:220px minmax(0,1fr);gap:28px;align-items:start}',
    '.site-nav,.site-toc{display:flex;flex-direction:column;gap:1px}',
    '.site-nav a,.site-toc a{display:block;padding:9px 10px;border-radius:8px;color:#64748B;text-decoration:none;font-size:13.5px}',
    '.site-nav a[aria-current="page"]{background:#EFF6FF;color:#1D4ED8;font-weight:600}',
    '.site-toc{border-top:1px solid #E2E8F0;padding-top:10px}',
    '.md{max-width:68ch;line-height:1.75}.md h1{font-size:26px}.md h2{font-size:21px;margin-top:26px;padding-top:14px;border-top:1px solid #E2E8F0}',
    '.md a{color:#1D4ED8}.md code{font-family:Menlo,Consolas,monospace;background:#F0F5FC;border:1px solid #E2E8F0;border-radius:6px;padding:1px 5px}',
    '.code-block{border:1px solid #E2E8F0;border-radius:12px;background:#F0F5FC;margin:10px 0 14px;overflow:hidden}',
    '.code-head{display:flex;justify-content:space-between;align-items:center;min-height:44px;padding:0 4px 0 14px;border-bottom:1px solid #E2E8F0;font-size:11.5px;color:#64748B}',
    '.copy-code{min-height:44px;border:0;background:transparent;color:#1D4ED8;cursor:pointer}',
    '.md pre{margin:0;padding:12px 14px;overflow-x:auto;font-family:Menlo,Consolas,monospace;font-size:12.8px}',
    '.md blockquote{margin:12px 0;padding:10px 14px;border-left:3px solid #2563EB;background:#EFF6FF;color:#64748B}',
    '.md table{width:100%;border-collapse:collapse}.md th,.md td{border:1px solid #E2E8F0;padding:7px 10px;text-align:left}',
    '.md .task-box{display:inline-block;min-width:1.15em;margin-right:.4em;font-size:1.02em;line-height:1;text-align:center;vertical-align:-.12em}',
    '.site-foot{margin-top:32px;padding-top:14px;border-top:1px solid #E2E8F0;color:#64748B;font-size:12.5px}',
    '.site-list{display:grid;gap:10px}.site-card a{display:block;padding:16px 18px;border:1px solid #E2E8F0;border-radius:16px;text-decoration:none;color:inherit}'
  ].join('\n');

  function getCss() {
    if (cssCache) return Promise.resolve(cssCache);
    var fromSheet = cssFromSheet();
    if (fromSheet && fromSheet.length > 200) {
      cssCache = fromSheet;
      return Promise.resolve(cssCache);
    }
    return fetch('atlas.css').then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.text();
    }).then(function (text) {
      cssCache = text || FALLBACK_CSS;
      return cssCache;
    }).catch(function () {
      return FALLBACK_CSS;
    });
  }

  function headingList(html) {
    return MD.headings(html);
  }

  function excerpt(doc) {
    var text = MD.plain(doc.body || '').replace(/\s+/g, ' ').trim();
    return text.slice(0, 110) + (text.length > 110 ? '…' : '');
  }

  function slugBase(title) {
    var slug = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!slug) slug = 'doc';
    return 'd-' + slug.slice(0, 40);
  }

  function assignSlugs(docs) {
    var used = Object.create(null);
    var map = Object.create(null);
    docs.forEach(function (doc) {
      var base = slugBase(doc.title);
      var name = base;
      var n = 1;
      while (used[name]) { n++; name = base + '-' + n; }
      used[name] = true;
      map[doc.id] = name;
    });
    return map;
  }

  function themeBoot() {
    return '<script>(function(){try{var m=document.cookie.match(/(?:^|;\\s*)theme=(light|dark)/),d=window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches;var t=m?m[1]:(d?"dark":"light");document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;}catch(e){}})();<\/script>';
  }

  function siteShell(cfg) {
    var cssTag = cfg.inlineCss ? '<style>\n' + cfg.css + '\n</style>' : '<link rel="stylesheet" href="atlas.css">';
    var jsTag = cfg.inlineJs ? '<script>\n' + runtimeSource() + '\n<\/script>' : '<script src="atlas.js" defer><\/script>';
    return '<!doctype html>\n<html lang="zh-CN" data-theme="light">\n<head>\n<meta charset="utf-8">\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      '<meta name="color-scheme" content="light dark">\n' +
      '<title>' + esc(cfg.title) + '</title>\n' +
      '<meta name="description" content="' + esc(cfg.desc || 'Atlas 导出的文档站') + '">\n' +
      themeBoot() + '\n' + cssTag + '\n</head>\n<body>\n' + cfg.body + '\n' + jsTag + '\n</body>\n</html>\n';
  }

  function siteDocHtml(doc, allDocs, slugs, opt) {
    opt = opt || {};
    var body = MD.render(doc.body);
    var toc = headingList(body);
    var isStandalone = !!opt.standalone;
    var nav = isStandalone ? '' : allDocs.map(function (item) {
      return '<a href="' + slugs[item.id] + '.html"' + (item.id === doc.id ? ' aria-current="page"' : '') + '>' + esc(item.title || '未命名文档') + '</a>';
    }).join('');
    var tocLinks = toc.map(function (item) {
      return '<a class="lvl-' + item.level + '" href="#' + esc(item.id) + '">' + esc(item.text) + '</a>';
    }).join('');
    var index = allDocs.indexOf(doc);
    var prev = index > 0 ? allDocs[index - 1] : null;
    var next = index >= 0 && index < allDocs.length - 1 ? allDocs[index + 1] : null;
    var pager = isStandalone ? '' :
      '<nav class="site-pager" aria-label="上下篇">' +
      (prev ? '<a class="pager-prev" href="' + slugs[prev.id] + '.html">← ' + esc(prev.title || '未命名文档') + '</a>' : '<span></span>') +
      (next ? '<a class="pager-next" href="' + slugs[next.id] + '.html">' + esc(next.title || '未命名文档') + ' →</a>' : '<span></span>') +
      '</nav>';
    var brand = isStandalone
      ? '<span class="site-brand"><span class="logo" aria-hidden="true">A</span>Atlas 文档</span>'
      : '<a class="site-brand" href="index.html"><span class="logo" aria-hidden="true">A</span>Atlas 文档</a>';
    var html =
      '<div class="site">' +
      '<header class="site-head">' + brand + '<span class="site-note">' + allDocs.length + ' 篇文档 · 离线可用</span></header>' +
      '<div class="site-body">' +
      '<aside class="site-side">' +
      (nav ? '<nav class="site-nav" aria-label="文档列表">' + nav + '</nav>' : '') +
      (tocLinks ? '<nav class="site-toc" aria-label="本文目录"><p class="site-toc-title">本文目录</p>' + tocLinks + '</nav>' : '') +
      '</aside>' +
      '<main class="site-main">' +
      '<article class="md">' + body + '</article>' + pager +
      '<footer class="site-foot">由 Atlas 导出 · 解压后双击 index.html 即可离线阅读</footer>' +
      '</main></div></div>';
    return siteShell({
      title: (doc.title || '未命名文档') + ' · Atlas 文档站',
      desc: excerpt(doc),
      body: html,
      css: opt.css,
      inlineCss: !!opt.inlineCss,
      inlineJs: !!opt.inlineJs
    });
  }

  function siteIndexHtml(docs, slugs, opt) {
    opt = opt || {};
    var cards = docs.map(function (doc) {
      return '<li class="site-card"><a href="' + slugs[doc.id] + '.html">' +
        '<h2>' + esc(doc.title || '未命名文档') + '</h2>' +
        '<p>' + esc(excerpt(doc)) + '</p></a></li>';
    }).join('');
    var html =
      '<div class="site site-home">' +
      '<header class="site-head"><span class="site-brand"><span class="logo" aria-hidden="true">A</span>Atlas 文档</span>' +
      '<span class="site-note">' + docs.length + ' 篇文档 · 离线可用</span></header>' +
      '<p class="site-home-lead">这是一套用 Atlas 导出的静态文档站：所有页面都在本地，没有外部请求，断网也能读。</p>' +
      '<ul class="site-list">' + cards + '</ul>' +
      '<footer class="site-foot">由 Atlas 导出 · 双击任意文档即可阅读</footer>' +
      '</div>';
    return siteShell({
      title: 'Atlas 文档站',
      desc: 'Atlas 导出的离线文档站',
      body: html,
      css: opt.css,
      inlineCss: !!opt.inlineCss,
      inlineJs: !!opt.inlineJs
    });
  }

  function runtimeSource() {
    return '/* Atlas 导出站运行时：与工作台预览共用同一份增强逻辑 */\n' +
      '(function(){\n"use strict";\nvar AtlasEnhance = ' + AtlasEnhance.toString() + ';\n' +
      'function boot(){AtlasEnhance(document);}\n' +
      'if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();\n' +
      '})();\n';
  }

  /* CRC32 + STORE 版 ZIP（不压缩、无外部依赖） */
  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function zipBlob(entries) {
    var encoder = new TextEncoder();
    var parts = [];
    var central = [];
    var offset = 0;
    var now = new Date();
    var dosTime = ((now.getHours() & 0x1F) << 11) | ((now.getMinutes() & 0x3F) << 5) | ((now.getSeconds() >> 1) & 0x1F);
    var dosDate = (((now.getFullYear() - 1980) & 0x7F) << 9) | (((now.getMonth() + 1) & 0x0F) << 5) | (now.getDate() & 0x1F);

    entries.forEach(function (entry) {
      var data = encoder.encode(entry.text);
      var name = encoder.encode(entry.name);
      var crc = crc32(data);

      var local = new Uint8Array(30 + name.length);
      var lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, name.length, true);
      lv.setUint16(28, 0, true);
      local.set(name, 30);
      parts.push(local, data);

      var record = new Uint8Array(46 + name.length);
      var cv = new DataView(record.buffer);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      record.set(name, 46);
      central.push(record);

      offset += local.length + data.length;
    });

    var centralSize = central.reduce(function (sum, item) { return sum + item.length; }, 0);
    var end = new Uint8Array(22);
    var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    var all = parts.concat(central, [end]);
    var total = all.reduce(function (sum, item) { return sum + item.length; }, 0);
    var output = new Uint8Array(total);
    var position = 0;
    all.forEach(function (item) { output.set(item, position); position += item.length; });
    return new Blob([output], { type: 'application/zip' });
  }

  function download(blob, filename) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  function closeMenu() {
    if (els.exportMenu) els.exportMenu.open = false;
  }

  function exportZip() {
    closeMenu();
    var docs = state.docs.slice();
    if (!docs.length) { toast('没有可导出的文档'); return; }
    getCss().then(function (css) {
      var slugs = assignSlugs(docs);
      var entries = [];
      entries.push({ name: 'index.html', text: siteIndexHtml(docs, slugs, { css: css }) });
      docs.forEach(function (doc) {
        entries.push({ name: slugs[doc.id] + '.html', text: siteDocHtml(doc, docs, slugs, { css: css }) });
      });
      entries.push({ name: 'atlas.css', text: css });
      entries.push({ name: 'atlas.js', text: runtimeSource() });
      entries.push({
        name: 'README.txt',
        text: 'Atlas 导出的离线文档站\n\n打开方式：解压后双击 index.html（或任意 d-*.html）。\n' +
          '所有页面、样式、脚本都在本目录，没有任何外部请求。\n' +
          '共 ' + docs.length + ' 篇文档，导出时间 ' + new Date().toISOString() + '。\n'
      });
      download(zipBlob(entries), 'atlas-docs-' + stamp() + '.zip');
      toast('已导出 ' + docs.length + ' 篇文档（ZIP）');
    }).catch(function (error) {
      toast('导出失败：' + (error && error.message ? error.message : '未知错误'));
    });
  }

  function exportSingle() {
    closeMenu();
    var doc = currentDoc();
    if (!doc) { toast('没有可导出的文档'); return; }
    getCss().then(function (css) {
      var html = siteDocHtml(doc, [doc], { }, { css: css, inlineCss: true, inlineJs: true, standalone: true });
      download(new Blob([html], { type: 'text/html;charset=utf-8' }), safeFileName(doc.title || '未命名文档') + '.html');
      toast('已导出当前文档（HTML）');
    }).catch(function (error) {
      toast('导出失败：' + (error && error.message ? error.message : '未知错误'));
    });
  }

  function exportJson() {
    closeMenu();
    var payload = {
      v: 1,
      exportedAt: new Date().toISOString(),
      docs: state.docs.map(function (doc) {
        return { id: doc.id, title: doc.title, body: doc.body };
      })
    };
    download(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
      'atlas-docs-' + stamp() + '.json');
    toast('已导出项目数据（JSON）');
  }

  function safeFileName(title) {
    var name = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim();
    return clamp(name || 'atlas-doc', 60);
  }

  function toast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.hidden = true; }, 3600);
  }

  /* ---------------- 预览增强（导出站复用同一份逻辑） ---------------- */

  function AtlasEnhance(root) {
    root = root || document;
    var pres = Array.prototype.slice.call(root.querySelectorAll('pre'));
    pres.forEach(function (pre) {
      if (pre.parentNode && pre.parentNode.className === 'code-block') return;
      var wrap = document.createElement('div');
      wrap.className = 'code-block';
      pre.parentNode.insertBefore(wrap, pre);
      wrap.appendChild(pre);
      var head = document.createElement('div');
      head.className = 'code-head';
      var label = document.createElement('span');
      label.className = 'code-lang';
      label.textContent = pre.getAttribute('data-lang') || 'code';
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'copy-code';
      button.textContent = '复制';
      button.setAttribute('aria-label', '复制代码块');
      button.addEventListener('click', function () { copyCode(pre, button); });
      head.appendChild(label);
      head.appendChild(button);
      wrap.insertBefore(head, pre);
    });

    var tables = Array.prototype.slice.call(root.querySelectorAll('table'));
    tables.forEach(function (table) {
      if (table.parentNode && table.parentNode.className === 'table-scroll') return;
      var box = document.createElement('div');
      box.className = 'table-scroll';
      table.parentNode.insertBefore(box, table);
      box.appendChild(table);
    });

    function copyCode(pre, button) {
      var code = pre.querySelector('code');
      var text = code ? code.textContent : pre.textContent;
      function settle(ok) {
        button.textContent = ok ? '已复制' : '复制失败';
        setTimeout(function () { button.textContent = '复制'; }, 1400);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { settle(true); }, function () { fallback(); });
        return;
      }
      fallback();
      function fallback() {
        try {
          var area = document.createElement('textarea');
          area.value = text;
          area.setAttribute('readonly', '');
          area.style.position = 'fixed';
          area.style.top = '0';
          area.style.left = '0';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          var ok = document.execCommand('copy');
          document.body.removeChild(area);
          settle(!!ok);
        } catch (error) {
          settle(false);
        }
      }
    }
  }

  /* ---------------- 事件与启动 ---------------- */

  function bind() {
    els.newBtn.addEventListener('click', newDoc);
    els.importBtn.addEventListener('click', function () { els.file.click(); });
    els.file.addEventListener('change', function () {
      handleFiles(els.file.files);
      els.file.value = '';
    });
    els.deleteBtn.addEventListener('click', askDelete);
    els.confirmYes.addEventListener('click', function () {
      if (els.dialog.close) els.dialog.close();
      doDelete();
    });
    els.confirmNo.addEventListener('click', function () {
      if (els.dialog.close) els.dialog.close();
    });
    els.editor.addEventListener('input', onEditorInput);
    els.title.addEventListener('input', onTitleInput);
    els.search.addEventListener('input', renderSidebar);
    els.menuZip.addEventListener('click', exportZip);
    els.menuSingle.addEventListener('click', exportSingle);
    els.menuJson.addEventListener('click', exportJson);

    $$('.tab', els.tabs).forEach(function (tab, index, tabs) {
      tab.addEventListener('click', function () { setView(tab.dataset.view); });
      tab.addEventListener('keydown', function (event) {
        var next = -1;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        if (next < 0) return;
        event.preventDefault();
        var target = tabs[next];
        setView(target.dataset.view);
        target.focus();
      });
    });

    document.addEventListener('click', function (event) {
      if (!els.exportMenu || !els.exportMenu.open) return;
      if (!els.exportMenu.contains(event.target)) closeMenu();
    });

    document.addEventListener('keydown', function (event) {
      var mod = event.metaKey || event.ctrlKey;
      if (mod && (event.key === 's' || event.key === 'S')) {
        event.preventDefault();
        flushSave();
        toast('已保存到本机');
      }
    });

    window.addEventListener('beforeunload', flushSave);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) flushSave();
    });

    ['dragenter', 'dragover'].forEach(function (type) {
      els.stage.addEventListener(type, function (event) {
        if (!hasFiles(event)) return;
        event.preventDefault();
        els.stage.classList.add('is-drag');
      });
    });
    ['dragleave', 'dragend'].forEach(function (type) {
      els.stage.addEventListener(type, function () { els.stage.classList.remove('is-drag'); });
    });
    els.stage.addEventListener('drop', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      els.stage.classList.remove('is-drag');
      handleFiles(event.dataTransfer.files);
    });
  }

  function hasFiles(event) {
    var transfer = event.dataTransfer;
    if (!transfer) return false;
    if (transfer.types) {
      for (var i = 0; i < transfer.types.length; i++) if (transfer.types[i] === 'Files') return true;
    }
    return false;
  }

  function init() {
    els = {
      app: $('#app'),
      stage: $('#stage'),
      side: $('#side'),
      docs: $('#doc-list'),
      docsEmpty: $('#docs-empty'),
      docsCount: $('#doc-count'),
      search: $('#doc-search'),
      toc: $('#toc'),
      tocBlock: $('#toc-block'),
      title: $('#doc-title'),
      editor: $('#editor'),
      preview: $('#preview'),
      previewEmpty: $('#preview-empty'),
      saveState: $('#save-state'),
      newBtn: $('#btn-new'),
      importBtn: $('#btn-import'),
      file: $('#file-input'),
      deleteBtn: $('#btn-delete'),
      exportMenu: $('#export-menu'),
      menuZip: $('#menu-zip'),
      menuSingle: $('#menu-single'),
      menuJson: $('#menu-json'),
      tabs: $('#tabs'),
      toast: $('#toast'),
      dialog: $('#confirm-dialog'),
      confirmText: $('#confirm-text'),
      confirmYes: $('#confirm-yes'),
      confirmNo: $('#confirm-no')
    };

    if (!MD) {
      els.preview.textContent = '渲染器没有加载成功，请检查 vendor/md.js 是否可访问。';
      return;
    }

    load();
    bind();
    renderAll();
    setView('edit');
    setSaveState('就绪');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
