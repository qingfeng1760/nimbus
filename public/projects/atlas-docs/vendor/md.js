/*!
 * atlas-docs · Markdown 渲染器 + 白名单净化器（自研最小实现，非第三方库）
 * 版本：1.0.0
 * 许可：MIT 风格（可自由使用/修改），来源与取舍说明见同目录 README.md
 *
 * 覆盖：ATX 标题、段落、粗体/斜体/删除线、行内代码、围栏代码块、链接、图片占位、
 *      无序/有序列表（支持嵌套）、引用、分割线、管道表格、软换行。
 * 原则：
 *   1. 任何来自文档的文字先做 HTML 转义，绝不透传原始 HTML；
 *   2. 只生成白名单里的受控标签；
 *   3. render() 的返回值一定经过 sanitize()，才允许写进 DOM / 导出文件。
 */
(function (global) {
  'use strict';

  var ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  var NUL = '\u0000';
  var RE_CODE_TOKEN = new RegExp('\\u0000C(\\d+)\\u0000', 'g');
  var RE_HTML_TOKEN = new RegExp('\\u0000T(\\d+)\\u0000', 'g');

  /* ---------- 基础工具 ---------- */

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) { return ENT[ch]; });
  }

  function plainInline(text) {
    return String(text == null ? '' : text)
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/(\*\*|__|\*|_|~~)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* 只放行：页内锚点、http(s)、mailto、站内相对路径、导出站的 d-*.html */
  function safeHref(raw) {
    var url = String(raw == null ? '' : raw).replace(/[\u0000-\u0020\u007f\u00a0]+/g, '');
    if (!url) return '';
    if (/^#[A-Za-z0-9_\-%\u4e00-\u9fa5]+$/.test(url)) return url;
    if (/^https?:\/\/[^\s]+$/i.test(url)) return url;
    if (/^mailto:[^\s@]+@[^\s@]+\.[^\s]+$/i.test(url)) return url;
    if (/^\.{0,2}\/[^\s]*$/.test(url)) return url;
    if (/^d-[a-z0-9-]{1,48}\.html$/.test(url)) return url;
    return '';
  }

  function slugify(text) {
    var s = plainInline(text).toLowerCase();
    s = s.replace(/[^\w\u4e00-\u9fa5-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
    if (!s) s = 'section';
    if (/^[0-9]/.test(s)) s = 'h-' + s;
    return s.slice(0, 64);
  }

  function uniqueId(base, ctx) {
    var seen = ctx.slugs[base] || 0;
    ctx.slugs[base] = seen + 1;
    return seen === 0 ? base : base + '-' + (seen + 1);
  }

  /* ---------- 行内渲染 ---------- */

  function imageHtml(alt, url) {
    var safe = safeHref(url);
    var name = plainInline(alt) || '未命名图片';
    var html = '<span class="img-ph" role="img" aria-label="图片：' + esc(name) + '">' +
      '<span class="img-ph-icon" aria-hidden="true">▧</span>' +
      '<span class="img-ph-alt">' + esc(name) + '</span>' +
      '<span class="img-ph-note">外部图片不加载以保证离线</span>' +
      '</span>';
    if (/^https?:\/\//i.test(safe)) {
      html += ' <a class="img-ph-link" href="' + esc(safe) + '" target="_blank" rel="noopener noreferrer">打开原图</a>';
    }
    return html;
  }

  function blockedLink(label, url) {
    return '<span class="link-blocked">' + esc(plainInline(label) || url || '') + '（链接已忽略）</span>';
  }

  function inline(text) {
    var codes = [];
    var tokens = [];
    var s = String(text == null ? '' : text).replace(/\u0000/g, '');

    /* 反斜杠转义先占位，避免转义字符被后面的强调规则再吃掉 */
    s = s.replace(/\\([\\`*_{}\[\]()#+\-.!~>|])/g, function (m, ch) {
      tokens.push(esc(ch));
      return NUL + 'T' + (tokens.length - 1) + NUL;
    });

    /* 行内代码：内容整体转义后占位，内部不再做任何强调解析 */
    s = s.replace(/(`+)([\s\S]*?)\1/g, function (m, ticks, code) {
      codes.push('<code>' + esc(code.replace(/^ ([^\n]*?) $/, '$1')) + '</code>');
      return NUL + 'C' + (codes.length - 1) + NUL;
    });

    /* 图片：不发起任何请求，只留占位 + 可选原图链接 */
    s = s.replace(/!\[([^\]]*)\]\(\s*([^()\s]+)(?:\s+"([^"]*)")?\s*\)/g, function (m, alt, url) {
      tokens.push(imageHtml(alt, url));
      return NUL + 'T' + (tokens.length - 1) + NUL;
    });

    /* 链接：非法 scheme（含 javascript:）降级为文字 + 说明 */
    s = s.replace(/\[([^\]]+)\]\(\s*([^()\s]+)(?:\s+"([^"]*)")?\s*\)/g, function (m, label, url) {
      var safe = safeHref(url);
      if (!safe) {
        tokens.push(blockedLink(label, url));
      } else {
        var rel = /^https?:\/\//i.test(safe) ? ' target="_blank" rel="noopener noreferrer"' : '';
        tokens.push('<a href="' + esc(safe) + '"' + rel + '>' + esc(label) + '</a>');
      }
      return NUL + 'T' + (tokens.length - 1) + NUL;
    });

    /* 剩下的全部是文字：统一转义，软换行变 <br> */
    s = esc(s).replace(/\n/g, '<br>');

    /* 强调只作用于已转义文本，$1 里不可能出现可执行标签 */
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

    /* 占位可能互相嵌套（链接文字里有行内代码、代码里有反斜杠转义），多还原几轮直到稳定 */
    for (var pass = 0; pass < 3; pass++) {
      s = s.replace(RE_HTML_TOKEN, function (m, n) { return tokens[Number(n)] || ''; });
      s = s.replace(RE_CODE_TOKEN, function (m, n) { return codes[Number(n)] || ''; });
    }
    return s;
  }

  /* ---------- 块级渲染 ---------- */

  function listMarker(line) {
    var m = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/.exec(line);
    if (!m) return null;
    return { indent: m[1].replace(/\t/g, '    ').length, ordered: /\d/.test(m[2]), text: m[3] };
  }

  function taskItem(text) {
    var m = /^\[([ xX])\](?:[ \t]+|$)/.exec(text);
    if (!m) return inline(text);
    var done = m[1] === 'x' || m[1] === 'X';
    var box = '<span class="task-box" role="img" aria-label="' + (done ? '已完成' : '未完成') + '">' +
      (done ? '☑' : '☐') + '</span> ';
    return box + inline(text.slice(m[0].length));
  }

  function collectList(lines, start) {
    var base = listMarker(lines[start]).indent;
    var block = [];
    var i = start;
    while (i < lines.length) {
      var line = lines[i];
      var marker = listMarker(line);
      if (marker && marker.indent >= base) { block.push(line); i++; continue; }
      if (/^\s*$/.test(line)) {
        var j = i;
        while (j < lines.length && /^\s*$/.test(lines[j])) j++;
        var next = lines[j];
        if (next == null) { i = j; break; }
        var nextMarker = listMarker(next);
        var nextIndent = (next.match(/^\s*/) || [''])[0].length;
        if ((nextMarker && nextMarker.indent >= base) || nextIndent > base) { block.push(''); i = j; continue; }
        i = j;
        break;
      }
      if (marker && marker.indent < base) break;
      var indent = (line.match(/^\s*/) || [''])[0].length;
      if (indent > base) { block.push(line); i++; continue; }
      break;
    }
    return { block: block, next: i };
  }

  function buildList(block, ctx) {
    var html = '';
    var stack = [];
    var openItem = false;
    for (var k = 0; k < block.length; k++) {
      var line = block[k];
      if (/^\s*$/.test(line)) continue;
      var marker = listMarker(line);
      if (!marker) {
        if (openItem) html += '<br>' + inline(line.replace(/^\s+/, ''));
        continue;
      }
      var tag = marker.ordered ? 'ol' : 'ul';
      while (stack.length && marker.indent < stack[stack.length - 1].indent) {
        html += '</li></' + stack.pop().tag + '>';
        openItem = false;
      }
      if (!stack.length) {
        stack.push({ indent: marker.indent, tag: tag });
        html += '<' + tag + '><li>' + taskItem(marker.text);
        openItem = true;
        continue;
      }
      var top = stack[stack.length - 1];
      if (marker.indent > top.indent) {
        stack.push({ indent: marker.indent, tag: tag });
        html += '<' + tag + '><li>' + taskItem(marker.text);
        openItem = true;
        continue;
      }
      if (top.tag !== tag) {
        html += '</li></' + top.tag + '>';
        stack.pop();
        stack.push({ indent: marker.indent, tag: tag });
        html += '<' + tag + '><li>' + taskItem(marker.text);
        openItem = true;
        continue;
      }
      html += '</li><li>' + taskItem(marker.text);
      openItem = true;
    }
    while (stack.length) html += '</li></' + stack.pop().tag + '>';
    return html;
  }

  function isTableSep(line) {
    var s = String(line || '').trim();
    if (s.indexOf('-') === -1) return false;
    return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(s);
  }

  function splitRow(line) {
    var s = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '');
    var cells = [];
    var cur = '';
    for (var k = 0; k < s.length; k++) {
      var ch = s.charAt(k);
      if (ch === '\\' && s.charAt(k + 1) === '|') { cur += '|'; k++; continue; }
      if (ch === '|') { cells.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  }

  function renderTable(lines, start, ctx, out) {
    var head = splitRow(lines[start]);
    var i = start + 2;
    var rows = [];
    while (i < lines.length && lines[i].indexOf('|') !== -1 && !/^\s*$/.test(lines[i])) {
      rows.push(splitRow(lines[i]));
      i++;
    }
    var html = '<table><thead><tr>';
    for (var h = 0; h < head.length; h++) html += '<th>' + inline(head[h]) + '</th>';
    html += '</tr></thead><tbody>';
    for (var r = 0; r < rows.length; r++) {
      html += '<tr>';
      for (var c = 0; c < head.length; c++) html += '<td>' + inline(rows[r][c] == null ? '' : rows[r][c]) + '</td>';
      html += '</tr>';
    }
    html += '</tbody></table>';
    out.push(html);
    return i;
  }

  function renderBlocks(lines, ctx) {
    var out = [];
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      if (/^\s*$/.test(line)) { i++; continue; }

      /* 围栏代码块 */
      var fence = /^ {0,3}(`{3,}|~{3,})\s*([A-Za-z0-9_+#.-]{0,24})\s*$/.exec(line);
      if (fence) {
        var marker = fence[1];
        var info = fence[2] || '';
        var buf = [];
        i++;
        var close = new RegExp('^ {0,3}' + marker.charAt(0) + '{' + marker.length + ',}\\s*$');
        while (i < lines.length && !close.test(lines[i])) { buf.push(lines[i]); i++; }
        if (i < lines.length) i++;
        var attrs = info ? ' data-lang="' + esc(info) + '"' : '';
        var codeClass = info ? ' class="language-' + esc(info) + '"' : '';
        out.push('<pre' + attrs + '><code' + codeClass + '>' + esc(buf.join('\n')) + (buf.length ? '\n' : '') + '</code></pre>');
        continue;
      }

      /* ATX 标题 */
      var heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (heading) {
        var level = heading[1].length;
        var id = uniqueId(slugify(heading[2]), ctx);
        out.push('<h' + level + ' id="' + id + '">' + inline(heading[2]) +
          '<a class="h-anchor" href="#' + id + '" aria-label="本节链接">#</a></h' + level + '>');
        i++;
        continue;
      }

      /* 分割线 */
      if (/^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line)) { out.push('<hr>'); i++; continue; }

      /* 引用 */
      if (/^ {0,3}>/.test(line)) {
        var quote = [];
        while (i < lines.length) {
          var q = lines[i];
          if (/^ {0,3}>/.test(q)) { quote.push(q.replace(/^ {0,3}> ?/, '')); i++; continue; }
          if (/^\s*$/.test(q) && /^ {0,3}>/.test(lines[i + 1] || '')) { quote.push(''); i++; continue; }
          break;
        }
        out.push('<blockquote>' + renderBlocks(quote, ctx) + '</blockquote>');
        continue;
      }

      /* 列表 */
      if (listMarker(line)) {
        var list = collectList(lines, i);
        out.push(buildList(list.block, ctx));
        i = list.next;
        continue;
      }

      /* 管道表格 */
      if (line.indexOf('|') !== -1 && isTableSep(lines[i + 1] || '')) {
        i = renderTable(lines, i, ctx, out);
        continue;
      }

      /* 段落（单换行保留为 <br>，贴近中文写作习惯） */
      var para = [];
      while (i < lines.length) {
        var pl = lines[i];
        if (/^\s*$/.test(pl)) break;
        if (para.length) {
          if (/^ {0,3}(#{1,6})\s+/.test(pl)) break;
          if (/^ {0,3}(`{3,}|~{3,})/.test(pl)) break;
          if (/^ {0,3}>/.test(pl)) break;
          if (/^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(pl)) break;
          var lm = listMarker(pl);
          if (lm && lm.indent === 0) break;
          if (pl.indexOf('|') !== -1 && isTableSep(lines[i + 1] || '')) break;
        }
        para.push(pl);
        i++;
      }
      out.push('<p>' + inline(para.join('\n')) + '</p>');
    }
    return out.join('\n');
  }

  /* ---------- 白名单净化 ---------- */

  function toSet(list) {
    var set = Object.create(null);
    list.split(',').forEach(function (k) { set[k] = true; });
    return set;
  }

  var DROP_TAGS = toSet('script,style,iframe,object,embed,link,meta,base,form,input,button,textarea,select,option,optgroup,svg,math,template,noscript,frame,frameset,applet,audio,video,source,track,canvas,picture,map,area,dialog,marquee');
  var ALLOW_TAGS = toSet('a,p,br,hr,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,pre,code,strong,em,del,table,thead,tbody,tr,th,td,span');

  var LANG_RE = /^[A-Za-z0-9_+#.-]{1,24}$/;
  var ID_RE = /^[A-Za-z0-9_\-%\u4e00-\u9fa5]{1,80}$/;
  var SPAN_CLASS_RE = /^(img-ph|img-ph-icon|img-ph-alt|img-ph-note|img-ph-link|link-blocked|task-box)$/;

  function strOK(value) { return typeof value === 'string' && value.length <= 120; }
  function idOK(value) { return ID_RE.test(value); }

  var EMPTY_RULES = Object.create(null);
  var HEADING_RULES = { id: idOK };
  var ATTR_RULES = {
    a: {
      href: null, /* 单独校验 */
      rel: strOK,
      target: function (v) { return v === '_blank'; },
      title: strOK,
      class: function (v) { return v === 'h-anchor' || v === 'img-ph-link'; },
      'aria-label': strOK
    },
    code: { class: function (v) { return LANG_RE.test(String(v).replace(/^language-/, '')); } },
    pre: { 'data-lang': function (v) { return LANG_RE.test(v); } },
    span: {
      class: function (v) { return SPAN_CLASS_RE.test(v); },
      role: function (v) { return v === 'img'; },
      'aria-label': strOK,
      'aria-hidden': function (v) { return v === 'true' || v === 'false'; }
    }
  };

  function rulesFor(tag) {
    if (ATTR_RULES[tag]) return ATTR_RULES[tag];
    if (/^h[1-6]$/.test(tag)) return HEADING_RULES;
    return EMPTY_RULES;
  }

  function scrub(el, tag) {
    var rules = rulesFor(tag);
    var attrs = Array.prototype.slice.call(el.attributes);
    for (var i = 0; i < attrs.length; i++) {
      var name = attrs[i].name.toLowerCase();
      var value = attrs[i].value;
      var keep = false;
      if (tag === 'a' && name === 'href') {
        var href = safeHref(value);
        if (href) {
          el.setAttribute('href', href);
          keep = true;
        }
      } else if (rules[name] && rules[name](value)) {
        keep = true;
      }
      if (!keep) el.removeAttribute(attrs[i].name);
    }
    if (tag === 'a') {
      var finalHref = el.getAttribute('href') || '';
      if (/^https?:\/\//i.test(finalHref)) {
        el.setAttribute('rel', 'noopener noreferrer');
        el.setAttribute('target', '_blank');
      } else {
        el.removeAttribute('target');
        el.removeAttribute('rel');
      }
    }
  }

  function clean(node) {
    var kids = Array.prototype.slice.call(node.childNodes);
    for (var i = 0; i < kids.length; i++) {
      var child = kids[i];
      if (child.nodeType === 3) continue;
      if (child.nodeType !== 1) { node.removeChild(child); continue; }
      var tag = child.tagName.toLowerCase();
      if (DROP_TAGS[tag]) { node.removeChild(child); continue; }
      if (!ALLOW_TAGS[tag]) {
        var owner = node.ownerDocument || document;
        node.replaceChild(owner.createTextNode(child.textContent || ''), child);
        continue;
      }
      scrub(child, tag);
      clean(child);
    }
  }

  function sanitize(html) {
    if (typeof DOMParser === 'undefined') return esc(String(html == null ? '' : html));
    var parsed = new DOMParser().parseFromString('<div id="atlas-root">' + String(html == null ? '' : html) + '</div>', 'text/html');
    var root = parsed.getElementById('atlas-root');
    if (!root) return '';
    clean(root);
    return root.innerHTML;
  }

  /* ---------- 对外接口 ---------- */

  function render(src) {
    var text = String(src == null ? '' : src).replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
    var ctx = { slugs: Object.create(null) };
    return sanitize(renderBlocks(text.split('\n'), ctx));
  }

  var api = {
    version: '1.0.0',
    render: render,
    sanitize: sanitize,
    escape: esc,
    plain: plainInline,
    slugify: slugify,
    safeHref: safeHref,
    headings: function (html) {
      if (typeof DOMParser === 'undefined') return [];
      var parsed = new DOMParser().parseFromString('<div id="atlas-root">' + String(html || '') + '</div>', 'text/html');
      var root = parsed.getElementById('atlas-root');
      if (!root) return [];
      var nodes = root.querySelectorAll('h2,h3');
      var list = [];
      for (var i = 0; i < nodes.length; i++) {
        var clone = nodes[i].cloneNode(true);
        var anchor = clone.querySelector('.h-anchor');
        if (anchor) clone.removeChild(anchor);
        list.push({
          id: nodes[i].getAttribute('id') || '',
          level: Number(nodes[i].tagName.charAt(1)),
          text: (clone.textContent || '').replace(/\s+/g, ' ').trim()
        });
      }
      return list;
    }
  };

  if (typeof module === 'object' && module && module.exports) module.exports = api;
  global.AtlasMD = api;
})(typeof window !== 'undefined' ? window : this);
