/*!
 * Aurora UI v2.0.0 — 行为层（无框架、可选引入）
 * 更新日期：2026-12-25
 *
 * 引入：<script src="aurora-ui.js" defer></script>
 * 自动初始化页面上的 data-au-* 约定：
 *   data-au-modal-open="<dialog id>"      打开模态框
 *   data-au-modal-close                   关闭所在模态框
 *   data-au-modal-autofocus               打开后聚焦这个元素
 *   data-au-toast="文案"                   点击弹提示（可选 data-au-toast-title / -tone / -duration）
 *   data-au-copy="#code" / "self"         复制目标 <pre><code> 的纯文本
 *   data-au-tooltip="说明"                 hover / focus / 点按显示提示气泡
 *   data-au-tag-remove                    点击移除最近的 .au-tag
 *   data-au-tabs                          标签页容器（内含 role=tablist / tab / tabpanel）
 *   data-au-seg                           分段控件容器（role=radiogroup + role=radio）
 *   data-au-menu                          下拉菜单容器
 *   data-au-theme-toggle                  明暗切换（写 data-theme + data-aurora-theme）
 *   data-au-form                          表单校验（原生 validity + aria-invalid/aria-describedby）
 *
 * 对外 API：
 *   Aurora.version
 *   Aurora.toast(message, { title, tone: 'info'|'success'|'error'|'warning', duration })
 *   Aurora.loading(element, boolean)
 *   Aurora.openModal(idOrElement) / Aurora.closeModal(idOrElement)
 *   Aurora.init()
 */
(function () {
  'use strict';

  var VERSION = '2.0.0';
  var doc = document;
  var seq = 0;

  if (window.Aurora && window.Aurora.__au) {
    return;
  }

  function nextId(prefix) {
    seq += 1;
    return prefix + '-' + seq;
  }

  function $(selector, root) {
    return (root || doc).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || doc).querySelectorAll(selector));
  }

  function each(list, fn) {
    Array.prototype.forEach.call(list, fn);
  }

  function on(el, type, fn, opts) {
    if (el) {
      el.addEventListener(type, fn, opts || false);
    }
  }

  function isElement(node) {
    return !!node && node.nodeType === 1;
  }

  function focusEl(el) {
    if (!el || !isElement(el) || typeof el.focus !== 'function') {
      return;
    }
    try {
      el.focus();
    } catch (err) {
      /* 忽略：元素不可聚焦时不影响其余行为 */
    }
  }

  /* ==========================================================================
   * Toast
   * ========================================================================== */

  var TONE_ICON = {
    info: 'i',
    success: '✓',
    error: '!',
    warning: '!'
  };

  function toastContainer() {
    var el = doc.getElementById('au-toasts');
    if (!el) {
      el = doc.createElement('div');
      el.id = 'au-toasts';
      el.className = 'au-toasts';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.setAttribute('aria-atomic', 'false');
      el.setAttribute('aria-label', '通知');
      doc.body.appendChild(el);
    }
    return el;
  }

  function toast(message, opts) {
    var options = opts || {};
    if (typeof options === 'number') {
      options = { duration: options };
    }
    var tone = options.tone;
    if (tone !== 'success' && tone !== 'error' && tone !== 'warning') {
      tone = 'info';
    }
    var duration = typeof options.duration === 'number' ? options.duration : 4000;

    var box = doc.createElement('div');
    box.className = 'au-toast au-toast--' + tone;

    var icon = doc.createElement('span');
    icon.className = 'au-toast__icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = TONE_ICON[tone];

    var body = doc.createElement('div');
    body.className = 'au-toast__body';

    if (options.title) {
      var title = doc.createElement('p');
      title.className = 'au-toast__title';
      title.textContent = String(options.title);
      body.appendChild(title);
    }

    var text = doc.createElement('p');
    text.className = 'au-toast__text';
    text.textContent = String(message == null ? '' : message);
    body.appendChild(text);

    var close = doc.createElement('button');
    close.type = 'button';
    close.className = 'au-toast__close';
    close.setAttribute('aria-label', '关闭通知');
    close.textContent = '×';

    box.appendChild(icon);
    box.appendChild(body);
    box.appendChild(close);

    var timer = null;
    var removed = false;

    function remove() {
      if (removed) {
        return;
      }
      removed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      box.classList.add('is-leaving');
      setTimeout(function () {
        if (box.parentNode) {
          box.parentNode.removeChild(box);
        }
      }, 220);
    }

    on(close, 'click', remove);
    on(box, 'mouseenter', function () {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    });
    on(box, 'mouseleave', function () {
      if (duration > 0 && !removed) {
        timer = setTimeout(remove, 1200);
      }
    });

    toastContainer().appendChild(box);

    if (duration > 0) {
      timer = setTimeout(remove, duration);
    }

    return {
      el: box,
      close: remove
    };
  }

  /* ==========================================================================
   * Loading 状态
   * ========================================================================== */

  function setLoading(el, busy) {
    if (!isElement(el)) {
      return el;
    }
    if (busy) {
      el.setAttribute('aria-busy', 'true');
    } else {
      el.removeAttribute('aria-busy');
    }
    return el;
  }

  /* aria-busy 期间拦截点击：捕获阶段在 document 上截停，
     用户自己的 click 处理器不会收到事件，等于"点不动" */
  function initBusyGuard() {
    on(doc, 'click', function (e) {
      var node = e.target;
      var guard = 0;
      while (isElement(node) && guard < 40) {
        if (node.getAttribute('aria-busy') === 'true') {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        node = node.parentNode;
        guard += 1;
      }
    }, true);
  }

  /* ==========================================================================
   * Modal
   * ========================================================================== */

  var MODAL_FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), ' +
    'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function resolveElement(idOrElement) {
    if (isElement(idOrElement)) {
      return idOrElement;
    }
    if (typeof idOrElement === 'string' && idOrElement) {
      return doc.getElementById(idOrElement);
    }
    return null;
  }

  function openModal(idOrElement) {
    var dialog = resolveElement(idOrElement);
    if (!dialog || typeof dialog.showModal !== 'function' || dialog.open) {
      return null;
    }
    var trigger = doc.activeElement;
    dialog.__auTrigger = isElement(trigger) && trigger !== doc.body ? trigger : null;
    dialog.showModal();

    var target = dialog.querySelector('[data-au-modal-autofocus]') ||
      dialog.querySelector(MODAL_FOCUSABLE);
    focusEl(target);
    return dialog;
  }

  function closeModal(idOrElement) {
    var dialog = resolveElement(idOrElement);
    if (dialog && dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    }
  }

  function initModals() {
    each($$('[data-au-modal-open]'), function (btn) {
      on(btn, 'click', function () {
        openModal(btn.getAttribute('data-au-modal-open'));
      });
    });

    each($$('dialog.au-modal'), function (dialog) {
      on(dialog, 'click', function (e) {
        if (e.target !== dialog) {
          return;
        }
        var rect = dialog.getBoundingClientRect();
        var outside = e.clientX < rect.left || e.clientX > rect.right ||
          e.clientY < rect.top || e.clientY > rect.bottom;
        if (outside) {
          dialog.close();
        }
      });

      on(dialog, 'close', function () {
        var trigger = dialog.__auTrigger;
        dialog.__auTrigger = null;
        if (trigger && doc.contains(trigger)) {
          focusEl(trigger);
        }
      });
    });

    each($$('[data-au-modal-close]'), function (btn) {
      on(btn, 'click', function () {
        var dialog = btn.closest('dialog');
        if (dialog && dialog.open) {
          dialog.close();
        }
      });
    });
  }

  /* ==========================================================================
   * Tabs（roving tabindex + 方向键 / Home / End）
   * ========================================================================== */

  function initTabs() {
    each($$('[data-au-tabs]'), function (root) {
      var list = $('[role="tablist"]', root);
      if (!list) {
        return;
      }
      var tabs = $$('[role="tab"]', list);
      if (!tabs.length) {
        return;
      }
      var panels = tabs.map(function (tab) {
        return doc.getElementById(tab.getAttribute('aria-controls'));
      });

      function select(index, shouldFocus) {
        if (index < 0 || index >= tabs.length) {
          return;
        }
        tabs.forEach(function (tab, i) {
          var active = i === index;
          tab.setAttribute('aria-selected', active ? 'true' : 'false');
          tab.tabIndex = active ? 0 : -1;
          if (panels[i]) {
            panels[i].hidden = !active;
          }
        });
        if (shouldFocus) {
          focusEl(tabs[index]);
        }
      }

      function indexOfTab(node) {
        var i = tabs.indexOf(node);
        if (i === -1 && node) {
          var owner = node.closest ? node.closest('[role="tab"]') : null;
          i = tabs.indexOf(owner);
        }
        return i;
      }

      on(list, 'click', function (e) {
        var i = indexOfTab(e.target);
        if (i !== -1) {
          select(i, false);
        }
      });

      on(list, 'keydown', function (e) {
        var current = indexOfTab(doc.activeElement);
        if (current === -1) {
          current = tabs.findIndex(function (tab) {
            return tab.getAttribute('aria-selected') === 'true';
          });
        }
        if (current === -1) {
          current = 0;
        }
        var next = -1;
        if (e.key === 'ArrowRight') {
          next = (current + 1) % tabs.length;
        } else if (e.key === 'ArrowLeft') {
          next = (current - 1 + tabs.length) % tabs.length;
        } else if (e.key === 'Home') {
          next = 0;
        } else if (e.key === 'End') {
          next = tabs.length - 1;
        }
        if (next !== -1) {
          e.preventDefault();
          select(next, true);
        }
      });
    });
  }

  /* ==========================================================================
   * Segmented control
   * ========================================================================== */

  function initSegmented() {
    each($$('[data-au-seg]'), function (root) {
      var items = $$('[role="radio"]', root);
      if (!items.length) {
        return;
      }

      function select(index, shouldFocus) {
        if (index < 0 || index >= items.length) {
          return;
        }
        items.forEach(function (item, i) {
          var active = i === index;
          item.setAttribute('aria-checked', active ? 'true' : 'false');
          item.tabIndex = active ? 0 : -1;
        });
        if (shouldFocus) {
          focusEl(items[index]);
        }
      }

      function indexOfItem(node) {
        var owner = isElement(node) && node.closest ? node.closest('[role="radio"]') : null;
        return items.indexOf(owner);
      }

      on(root, 'click', function (e) {
        var i = indexOfItem(e.target);
        if (i !== -1) {
          select(i, false);
        }
      });

      on(root, 'keydown', function (e) {
        var current = indexOfItem(doc.activeElement);
        if (current === -1) {
          current = items.findIndex(function (item) {
            return item.getAttribute('aria-checked') === 'true';
          });
        }
        if (current === -1) {
          current = 0;
        }
        var next = -1;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          next = (current + 1) % items.length;
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          next = (current - 1 + items.length) % items.length;
        } else if (e.key === 'Home') {
          next = 0;
        } else if (e.key === 'End') {
          next = items.length - 1;
        } else if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          select(current, true);
          return;
        }
        if (next !== -1) {
          e.preventDefault();
          select(next, true);
        }
      });
    });
  }

  /* ==========================================================================
   * Menu / Dropdown
   * ========================================================================== */

  function initMenus() {
    each($$('[data-au-menu]'), function (menu) {
      var trigger = $('[data-au-menu-trigger]', menu);
      var list = $('[role="menu"]', menu);
      if (!trigger || !list) {
        return;
      }
      var items = $$('[role="menuitem"]', list);

      function open(shouldFocus) {
        list.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        if (shouldFocus && items.length) {
          focusEl(items[0]);
        }
      }

      function close(shouldFocus) {
        list.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        if (shouldFocus) {
          focusEl(trigger);
        }
      }

      /* Enter / Space 在原生按钮上会再合成一次 click；用时间窗吞掉它，
         避免"键盘打开后又被 click 关掉" */
      var suppressClickUntil = 0;

      on(trigger, 'click', function () {
        if (Date.now() < suppressClickUntil) {
          return;
        }
        if (list.hidden) {
          open(false);
        } else {
          close(false);
        }
      });

      on(trigger, 'keydown', function (e) {
        if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          suppressClickUntil = Date.now() + 350;
          open(true);
        }
      });

      on(list, 'keydown', function (e) {
        var current = items.indexOf(doc.activeElement);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          focusEl(items[(current + 1) % items.length]);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          focusEl(items[(current - 1 + items.length) % items.length]);
        } else if (e.key === 'Home') {
          e.preventDefault();
          focusEl(items[0]);
        } else if (e.key === 'End') {
          e.preventDefault();
          focusEl(items[items.length - 1]);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          close(true);
        } else if (e.key === 'Tab') {
          close(false);
        }
      });

      on(list, 'click', function (e) {
        if (isElement(e.target) && e.target.closest('[role="menuitem"]')) {
          close(true);
        }
      });

      on(doc, 'click', function (e) {
        if (!list.hidden && isElement(e.target) && !menu.contains(e.target)) {
          close(false);
        }
      });
    });
  }

  /* ==========================================================================
   * Tooltip（hover + focus + 点按；aria-describedby 常驻关联）
   * ========================================================================== */

  function initTooltips() {
    each($$('[data-au-tooltip]'), function (el) {
      var text = el.getAttribute('data-au-tooltip');
      if (!text) {
        return;
      }
      var id = el.getAttribute('data-au-tip-id') || nextId('au-tip');
      var tip = doc.createElement('div');
      tip.className = 'au-tip';
      tip.id = id;
      tip.setAttribute('role', 'tooltip');
      tip.textContent = text;
      tip.hidden = true;
      doc.body.appendChild(tip);

      var described = el.getAttribute('aria-describedby');
      if (described) {
        if (described.indexOf(id) === -1) {
          el.setAttribute('aria-describedby', described + ' ' + id);
        }
      } else {
        el.setAttribute('aria-describedby', id);
      }

      function show() {
        tip.hidden = false;
        var rect = el.getBoundingClientRect();
        var box = tip.getBoundingClientRect();
        var top = rect.top - box.height - 8;
        if (top < 8) {
          top = rect.bottom + 8;
        }
        var left = rect.left + rect.width / 2 - box.width / 2;
        left = Math.max(8, Math.min(left, window.innerWidth - box.width - 8));
        tip.style.top = Math.round(top) + 'px';
        tip.style.left = Math.round(left) + 'px';
        tip.setAttribute('data-show', 'true');
      }

      function hide() {
        tip.setAttribute('data-show', 'false');
        tip.hidden = true;
      }

      on(el, 'mouseenter', show);
      on(el, 'mouseleave', hide);
      on(el, 'focus', show);
      on(el, 'blur', hide);
      on(el, 'click', show);
      on(doc, 'click', function (e) {
        if (!tip.hidden && isElement(e.target) && e.target !== el && !el.contains(e.target)) {
          hide();
        }
      });
      on(el, 'keydown', function (e) {
        if (e.key === 'Escape') {
          hide();
        }
      });
      on(doc, 'keydown', function (e) {
        if (e.key === 'Escape') {
          hide();
        }
      });
    });
  }

  /* ==========================================================================
   * 复制代码
   * ========================================================================== */

  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var area = doc.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      doc.body.appendChild(area);
      area.select();
      try {
        var ok = doc.execCommand('copy');
        doc.body.removeChild(area);
        if (ok) {
          resolve();
        } else {
          reject(new Error('copy-failed'));
        }
      } catch (err) {
        if (area.parentNode) {
          area.parentNode.removeChild(area);
        }
        reject(err);
      }
    });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () {}, function () {
        return legacyCopy(text);
      });
    }
    return legacyCopy(text);
  }

  function initCopy() {
    each($$('[data-au-copy]'), function (btn) {
      var original = btn.getAttribute('data-au-label') || btn.textContent;
      var timer = null;
      btn.setAttribute('data-au-label', original);

      on(btn, 'click', function () {
        var selector = btn.getAttribute('data-au-copy');
        var source = selector && selector !== 'self' ? doc.querySelector(selector) : btn;
        if (!source) {
          return;
        }
        var code = source.querySelector('code');
        var text = (code ? code.textContent : source.textContent) || '';
        text = text.replace(/^\s+/, '').replace(/\s+$/, '');

        function feedback(ok) {
          if (timer) {
            clearTimeout(timer);
          }
          btn.setAttribute('data-copied', ok ? 'true' : 'false');
          btn.textContent = ok ? '已复制 ✓' : '复制失败';
          timer = setTimeout(function () {
            btn.removeAttribute('data-copied');
            btn.textContent = original;
            timer = null;
          }, 1600);
        }

        copyText(text).then(function () {
          feedback(true);
        }, function () {
          feedback(false);
        });
      });
    });
  }

  /* ==========================================================================
   * Tag 移除
   * ========================================================================== */

  function initTags() {
    each($$('[data-au-tag-remove]'), function (btn) {
      on(btn, 'click', function () {
        var tag = btn.closest('.au-tag');
        if (tag && tag.parentNode) {
          tag.parentNode.removeChild(tag);
        }
      });
    });
  }

  /* ==========================================================================
   * 主题开关
   * ========================================================================== */

  function initTheme() {
    each($$('[data-au-theme-toggle]'), function (btn) {
      function isDark() {
        return doc.documentElement.getAttribute('data-aurora-theme') === 'dark';
      }

      function sync() {
        var dark = isDark();
        btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
        btn.textContent = dark ? '浅色模式' : '暗色模式';
        btn.setAttribute('title', dark ? '切换到浅色模式' : '切换到暗色模式');
      }

      on(btn, 'click', function () {
        var next = isDark() ? 'light' : 'dark';
        doc.documentElement.setAttribute('data-theme', next);
        doc.documentElement.setAttribute('data-aurora-theme', next);
        doc.documentElement.style.colorScheme = next;
        try {
          localStorage.setItem('aurora:theme', next);
        } catch (err) {
          /* 隐私模式下忽略 */
        }
        sync();
      });

      sync();
    });
  }

  /* ==========================================================================
   * 表单校验（原生 validity → aria-invalid + 错误文本 + 首次聚焦）
   * ========================================================================== */

  var MESSAGES = {
    required: '此项为必填',
    type: '请填写有效的邮箱地址',
    length: '长度不符合要求',
    pattern: '格式不正确'
  };

  function fieldMessage(control) {
    var validity = control.validity || {};
    var attr;
    if (validity.valueMissing) {
      attr = control.getAttribute('data-au-msg-required');
      return attr || MESSAGES.required;
    }
    if (validity.typeMismatch) {
      attr = control.getAttribute('data-au-msg-type');
      return attr || MESSAGES.type;
    }
    if (validity.tooShort || validity.tooLong) {
      attr = control.getAttribute('data-au-msg-length');
      return attr || MESSAGES.length;
    }
    if (validity.patternMismatch) {
      attr = control.getAttribute('data-au-msg-pattern');
      return attr || MESSAGES.pattern;
    }
    return '请检查此项';
  }

  function setFieldState(control, invalid, message) {
    control.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    var field = control.closest('.au-field');
    if (!field) {
      return;
    }
    if (invalid) {
      field.setAttribute('data-invalid', 'true');
    } else {
      field.removeAttribute('data-invalid');
    }
    var box = field.querySelector('[data-au-error]');
    if (!box) {
      return;
    }
    var slot = box.querySelector('[data-au-error-text]');
    if (invalid) {
      box.hidden = false;
      if (slot) {
        slot.textContent = message;
      } else {
        box.textContent = message;
      }
    } else {
      box.hidden = true;
      if (slot) {
        slot.textContent = '';
      }
    }
  }

  function initForms() {
    each($$('[data-au-form]'), function (form) {
      var controls = $$('input, select, textarea', form).filter(function (control) {
        return control.type !== 'hidden' && !control.disabled;
      });

      controls.forEach(function (control) {
        on(control, 'input', function () {
          if (control.getAttribute('aria-invalid') === 'true' && control.validity && control.validity.valid) {
            setFieldState(control, false, '');
          }
        });
        on(control, 'change', function () {
          if (control.getAttribute('aria-invalid') === 'true' && control.validity && control.validity.valid) {
            setFieldState(control, false, '');
          }
        });
      });

      on(form, 'submit', function (e) {
        e.preventDefault();
        var firstInvalid = null;
        var valid = true;

        controls.forEach(function (control) {
          var ok = true;
          if (typeof control.checkValidity === 'function') {
            ok = control.checkValidity();
          }
          if (ok) {
            setFieldState(control, false, '');
          } else {
            valid = false;
            setFieldState(control, true, fieldMessage(control));
            if (!firstInvalid) {
              firstInvalid = control;
            }
          }
        });

        if (!valid) {
          focusEl(firstInvalid);
          var summary = form.querySelector('[data-au-form-status]');
          if (summary) {
            summary.textContent = '有 ' + form.querySelectorAll('[aria-invalid="true"]').length + ' 项需要修改';
            summary.hidden = false;
          }
          return;
        }

        var status = form.querySelector('[data-au-form-status]');
        if (status) {
          status.textContent = '校验通过，已保存';
          status.hidden = false;
        }
        var okText = form.getAttribute('data-au-success') || '设置已保存';
        toast(okText, { title: '已完成', tone: 'success' });
      });

      on(form, 'reset', function () {
        setTimeout(function () {
          controls.forEach(function (control) {
            setFieldState(control, false, '');
          });
          var status = form.querySelector('[data-au-form-status]');
          if (status) {
            status.hidden = true;
            status.textContent = '';
          }
        }, 0);
      });
    });
  }

  /* ==========================================================================
   * 顶层的 data-au-toast 按钮
   * ========================================================================== */

  function initToastButtons() {
    each($$('[data-au-toast]'), function (btn) {
      on(btn, 'click', function () {
        var duration = btn.getAttribute('data-au-toast-duration');
        var tone = btn.getAttribute('data-au-toast-tone');
        toast(btn.getAttribute('data-au-toast'), {
          title: btn.getAttribute('data-au-toast-title') || '',
          tone: tone || 'info',
          duration: duration ? parseInt(duration, 10) : 4000
        });
      });
    });
  }

  /* ==========================================================================
   * 初始化
   * ========================================================================== */

  var initialized = false;

  function init() {
    if (initialized) {
      return;
    }
    initialized = true;

    initBusyGuard();
    initModals();
    initTabs();
    initSegmented();
    initMenus();
    initTooltips();
    initCopy();
    initTags();
    initTheme();
    initForms();
    initToastButtons();
  }

  var Aurora = {
    __au: VERSION,
    version: VERSION,
    toast: toast,
    loading: setLoading,
    openModal: openModal,
    closeModal: closeModal,
    init: init
  };

  window.Aurora = Aurora;

  if (doc.readyState === 'loading') {
    on(doc, 'DOMContentLoaded', init);
  } else {
    init();
  }
})();
