/*!
 * Mint 看板 · Nimbus 2.0
 * - 未登录：localStorage `nimbus:mint:tasks`（行为与账号一致）
 * - 登录：/api/mint/tasks CRUD；登录后把本机任务按 title+status 去重合并
 * - 拖拽：Pointer Events（鼠标 / 触屏 / 触控笔）；详情面板的下拉是触屏与键盘备用
 * - 排序：手动 / 优先级 / 最近更新，只影响显示（localStorage `nimbus:mint:sort`）
 * - 删除：内联确认；成功后 8 秒内可撤销（游客放回原对象，账号重新 POST 得到新 id）
 * - 用户内容只用 textContent / DOM API 渲染，不拼接 innerHTML
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'nimbus:mint:tasks';
  var AUTH_COOKIE = /(?:^|;\s*)nimbus_auth=1(?:;|$)/;
  var STATUSES = ['todo', 'doing', 'done'];
  var STATUS_LABEL = { todo: '待办', doing: '进行中', done: '已完成' };
  var PRIORITY_LABEL = { low: '低', normal: '普通', high: '高' };
  var PRIORITY_RANK = { high: 0, normal: 1, low: 2 };
  var MAX = { title: 200, notes: 5000, tag: 32 };
  var TOAST_MS = 3200;
  var UNDO_MS = 8000;
  var SORT_KEY = 'nimbus:mint:sort';

  var state = {
    mode: 'guest',
    user: null,
    tasks: [],
    search: '',
    sort: 'manual',
    activeStatus: 'todo',
    saving: 0
  };

  var els = {};
  var drag = null;
  var suppressClick = false;
  var editingId = null;
  var toastTimer = null;
  var renderDeferred = false;
  var undo = null;
  var undoTimer = null;
  var undoPending = false;
  var confirmingDelete = false;

  /* ------------------------------------------------------------ 基础工具 */

  function $(id) {
    return document.getElementById(id);
  }

  function clearEl(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (typeof text === 'string') {
      node.textContent = text;
    }
    return node;
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function localId() {
    return 'local-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function isStatus(value) {
    return typeof value === 'string' && STATUSES.indexOf(value) !== -1;
  }

  function isPriority(value) {
    return value === 'low' || value === 'normal' || value === 'high';
  }

  function toFinite(value) {
    var number = typeof value === 'number' ? value : parseFloat(value);
    return typeof number === 'number' && isFinite(number) ? number : null;
  }

  function normalizeTask(raw) {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    var title = typeof raw.title === 'string' ? raw.title : '';
    if (!title.trim()) {
      return null;
    }
    var position = toFinite(raw.position);
    return {
      id: (typeof raw.id === 'string' || typeof raw.id === 'number') ? raw.id : localId(),
      title: title,
      notes: typeof raw.notes === 'string' ? raw.notes : '',
      status: isStatus(raw.status) ? raw.status : 'todo',
      tag: typeof raw.tag === 'string' ? raw.tag : '',
      priority: isPriority(raw.priority) ? raw.priority : 'normal',
      position: position === null ? 0 : position,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso(),
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso()
    };
  }

  function cloneTasks(list) {
    return list.map(function (task) {
      return Object.assign({}, task);
    });
  }

  /* ------------------------------------------------------------ 本机存储 */

  function readLocal() {
    var list = [];
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return list;
      }
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return list;
      }
      parsed.forEach(function (item) {
        var task = normalizeTask(item);
        if (task) {
          list.push(task);
        }
      });
    } catch (err) {
      /* 存储损坏或被禁用时当作空看板 */
    }
    return list;
  }

  function persistLocal(list) {
    try {
      if (!list || !list.length) {
        window.localStorage.removeItem(STORAGE_KEY);
        return;
      }
      var plain = list.map(function (task) {
        return {
          id: task.id,
          title: task.title,
          notes: task.notes,
          status: task.status,
          tag: task.tag,
          priority: task.priority,
          position: task.position,
          createdAt: task.createdAt,
          updatedAt: task.updatedAt
        };
      });
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(plain));
    } catch (err) {
      toast('本机保存失败：浏览器存储不可用');
    }
  }

  function saveGuest() {
    if (state.mode === 'guest') {
      persistLocal(state.tasks);
    }
  }

  /* ------------------------------------------------------------ 列表与排序 */

  function compareTask(a, b) {
    if (a.position < b.position) {
      return -1;
    }
    if (a.position > b.position) {
      return 1;
    }
    var idA = String(a.id);
    var idB = String(b.id);
    if (idA < idB) {
      return -1;
    }
    if (idA > idB) {
      return 1;
    }
    return 0;
  }

  function readSort() {
    try {
      var value = String(window.localStorage.getItem(SORT_KEY) || '').trim();
      if (value === 'priority' || value === 'priority-high' || value === 'priority-desc' || value === '优先级高→低') {
        return 'priority';
      }
      if (value === 'updated' || value === 'updated-desc' || value === 'recent' || value === '最近更新') {
        return 'updated';
      }
    } catch (err) {
      /* 偏好不可读时回落到手动排序 */
    }
    return 'manual';
  }

  function saveSort(value) {
    try {
      window.localStorage.setItem(SORT_KEY, value);
    } catch (err) {
      /* 存储不可用时只在本次会话生效 */
    }
  }

  function updatedAtValue(task) {
    var time = Date.parse(task.updatedAt);
    return isFinite(time) ? time : 0;
  }

  function compareForSort(a, b) {
    if (state.sort === 'priority') {
      var rankA = PRIORITY_RANK[a.priority];
      var rankB = PRIORITY_RANK[b.priority];
      if (rankA !== undefined && rankB !== undefined && rankA !== rankB) {
        return rankA - rankB;
      }
    } else if (state.sort === 'updated') {
      var timeA = updatedAtValue(a);
      var timeB = updatedAtValue(b);
      if (timeA !== timeB) {
        return timeB - timeA;
      }
    }
    /* 同分/同一时间用 position、id 作为稳定次级排序 */
    return compareTask(a, b);
  }

  function canDrag() {
    return state.sort === 'manual' && !state.search.trim();
  }

  function tasksFor(status) {
    return state.tasks.filter(function (task) {
      return task.status === status;
    }).sort(compareForSort);
  }

  function findTask(id) {
    var target = String(id);
    for (var i = 0; i < state.tasks.length; i += 1) {
      if (String(state.tasks[i].id) === target) {
        return state.tasks[i];
      }
    }
    return null;
  }

  function indexOfTask(id) {
    var target = String(id);
    for (var i = 0; i < state.tasks.length; i += 1) {
      if (String(state.tasks[i].id) === target) {
        return i;
      }
    }
    return -1;
  }

  function replaceTask(id, next) {
    var index = indexOfTask(id);
    if (index === -1) {
      state.tasks.push(next);
    } else {
      state.tasks.splice(index, 1, next);
    }
  }

  function removeTask(id) {
    var index = indexOfTask(id);
    if (index !== -1) {
      state.tasks.splice(index, 1);
    }
  }

  function nextPosition(status, excludeId) {
    var max = 0;
    tasksFor(status).forEach(function (task) {
      if (excludeId !== undefined && String(task.id) === String(excludeId)) {
        return;
      }
      if (task.position > max) {
        max = task.position;
      }
    });
    return max + 1;
  }

  function positionForIndex(status, index, excludeId) {
    var list = tasksFor(status).filter(function (task) {
      return String(task.id) !== String(excludeId);
    });
    if (!list.length) {
      return 1;
    }
    if (index <= 0) {
      return list[0].position - 1;
    }
    if (index >= list.length) {
      return list[list.length - 1].position + 1;
    }
    var before = list[index - 1].position;
    var after = list[index].position;
    var middle = (before + after) / 2;
    if (!isFinite(middle) || middle === before || middle === after) {
      return before + (after - before) / 2;
    }
    return middle;
  }

  function taskKey(task) {
    return task.title.trim() + '\u0000' + task.status;
  }

  /* ------------------------------------------------------------ 渲染 */

  function matchesSearch(task) {
    var query = state.search.trim().toLowerCase();
    if (!query) {
      return true;
    }
    var haystack = (task.title + '\n' + task.notes + '\n' + task.tag).toLowerCase();
    return haystack.indexOf(query) !== -1;
  }

  function buildCard(task) {
    var card = el('li', 'card');
    card.dataset.id = String(task.id);
    card.dataset.status = task.status;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-haspopup', 'dialog');
    card.setAttribute('aria-label', task.title + '（' + STATUS_LABEL[task.status] + '，优先级' + PRIORITY_LABEL[task.priority] + '）。按回车打开详情');

    card.appendChild(el('p', 'card-title', task.title));

    var notes = task.notes.replace(/\s+/g, ' ').trim();
    if (notes) {
      if (notes.length > 90) {
        notes = notes.slice(0, 90) + '…';
      }
      card.appendChild(el('p', 'card-desc', notes));
    }

    var foot = el('div', 'card-foot');
    var labels = el('div', 'labels');
    labels.appendChild(el('span', 'chip chip--priority chip--' + task.priority, '优先级 ' + PRIORITY_LABEL[task.priority]));
    var tag = task.tag.trim();
    if (tag) {
      labels.appendChild(el('span', 'chip chip--tag', tag));
    }
    foot.appendChild(labels);
    card.appendChild(foot);
    return card;
  }

  function renderSummary() {
    var total = state.tasks.length;
    var done = 0;
    state.tasks.forEach(function (task) {
      if (task.status === 'done') {
        done += 1;
      }
    });
    var percent = total === 0 ? 0 : Math.round(done / total * 100);
    els.summary.textContent = total === 0
      ? '还没有任务，从下方添加第一条'
      : total + ' 项任务 · ' + done + ' 项已完成（' + percent + '%）';
    if (els.doneBar) {
      els.doneBar.style.width = percent + '%';
      els.doneBar.setAttribute('aria-valuenow', String(percent));
      els.doneBar.setAttribute('aria-valuetext', done + '/' + total + ' 已完成');
    }
  }

  function renderDragHint() {
    if (els.dragHint) {
      els.dragHint.hidden = canDrag();
    }
    if (els.board) {
      els.board.classList.toggle('is-drag-locked', !canDrag());
    }
  }

  function renderHint() {
    var query = state.search.trim();
    if (!query) {
      els.hint.hidden = true;
      els.hint.textContent = '';
      return;
    }
    var shown = 0;
    state.tasks.forEach(function (task) {
      if (matchesSearch(task)) {
        shown += 1;
      }
    });
    els.hint.hidden = false;
    els.hint.textContent = '搜索“' + query + '”：显示 ' + shown + ' / ' + state.tasks.length + ' 项（搜索只过滤显示，不会删除数据）';
  }

  function renderTabs() {
    STATUSES.forEach(function (status) {
      var count = tasksFor(status).length;
      els.tabCounts[status].textContent = String(count);
      var active = state.activeStatus === status;
      els.tabs[status].classList.toggle('is-active', active);
      els.tabs[status].setAttribute('aria-pressed', active ? 'true' : 'false');
      els.cols[status].classList.toggle('is-active', active);
    });
  }

  function renderColumns() {
    STATUSES.forEach(function (status) {
      var list = tasksFor(status);
      var cardsEl = els.cards[status];
      clearEl(cardsEl);
      els.counts[status].textContent = String(list.length);
      els.counts[status].setAttribute('aria-label', STATUS_LABEL[status] + '任务数 ' + list.length);

      var visible = list.filter(matchesSearch);
      if (!visible.length) {
        cardsEl.appendChild(el('li', 'empty-state', list.length ? '没有匹配的任务' : '这一列还没有任务'));
        return;
      }
      visible.forEach(function (task) {
        cardsEl.appendChild(buildCard(task));
      });
    });
    renderDragHint();
    renderHint();
    renderTabs();
  }

  function renderAccount() {
    if (state.mode === 'guest') {
      els.accountStatus.textContent = '未登录，保存在本机；登录后会合并到账号';
      els.accountStatus.removeAttribute('aria-busy');
      els.loginLink.hidden = false;
      els.accountStatus.dataset.mode = 'guest';
    } else {
      els.accountStatus.textContent = '已保存到账号';
      els.accountStatus.setAttribute('aria-busy', state.saving > 0 ? 'true' : 'false');
      els.loginLink.hidden = true;
      els.accountStatus.dataset.mode = 'account';
    }
  }

  function renderAll() {
    if (drag && drag.active) {
      renderDeferred = true;
      return;
    }
    renderDeferred = false;
    renderSummary();
    renderColumns();
    renderAccount();
  }

  function flushDeferredRender() {
    if (renderDeferred && !(drag && drag.active)) {
      renderAll();
    }
  }

  function toast(message) {
    if (!els.toast) {
      return;
    }
    els.toast.textContent = message;
    els.toast.hidden = false;
    if (toastTimer) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(function () {
      els.toast.hidden = true;
    }, TOAST_MS);
  }

  function beginSaving() {
    state.saving += 1;
    renderAccount();
  }

  function endSaving() {
    state.saving = Math.max(0, state.saving - 1);
    renderAccount();
  }

  /* ------------------------------------------------------------ API */

  function request(method, path, body) {
    var options = {
      method: method,
      credentials: 'same-origin',
      headers: { accept: 'application/json' }
    };
    if (body !== undefined) {
      options.headers['content-type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    return fetch(path, options).then(function (response) {
      return response.text().then(function (text) {
        var data = null;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch (err) {
            data = null;
          }
        }
        if (!response.ok) {
          var failure = new Error('HTTP ' + response.status);
          failure.status = response.status;
          failure.body = data;
          throw failure;
        }
        return data;
      });
    });
  }

  function errorText(failure) {
    if (failure && failure.body && failure.body.error) {
      var payload = failure.body.error;
      var message = typeof payload.message === 'string' ? payload.message : '请求失败';
      var fields = payload.fields;
      if (fields && typeof fields === 'object') {
        var keys = Object.keys(fields);
        if (keys.length) {
          var value = fields[keys[0]];
          var detail = Array.isArray(value) ? value.join('；') : String(value);
          if (detail) {
            message += '（' + keys[0] + '：' + detail + '）';
          }
        }
      }
      return message;
    }
    if (failure && failure.status === 401) {
      return '未登录或登录状态已失效';
    }
    return '网络异常，请稍后再试';
  }

  /* ------------------------------------------------------------ 登录态 */

  function hasAuthCookie() {
    return AUTH_COOKIE.test(document.cookie);
  }

  function detectAuth() {
    if (!hasAuthCookie()) {
      enterGuest();
      return;
    }
    request('GET', '/api/auth/me').then(function (data) {
      var user = data && data.user ? data.user : data;
      state.user = user && typeof user === 'object' ? user : null;
      enterAccount();
    }).catch(function () {
      enterGuest();
    });
  }

  function enterGuest() {
    state.mode = 'guest';
    state.user = null;
    state.tasks = readLocal();
    renderAll();
  }

  function enterAccount() {
    state.mode = 'account';
    state.tasks = [];
    renderAll();
    beginSaving();
    request('GET', '/api/mint/tasks').then(function (data) {
      var items = data && Array.isArray(data.items) ? data.items : [];
      state.tasks = items.map(normalizeTask).filter(Boolean);
      renderAll();
      return mergeLocalTasks();
    }).catch(function (failure) {
      var expired = failure && failure.status === 401;
      enterGuest();
      toast(expired ? '登录状态已失效，已切换为本机保存' : '账号任务加载失败，先显示本机任务');
    }).then(function () {
      endSaving();
    });
  }

  function mergeLocalTasks() {
    var local = readLocal();
    if (!local.length) {
      return Promise.resolve();
    }
    var seen = {};
    state.tasks.forEach(function (task) {
      seen[taskKey(task)] = true;
    });
    var remain = [];
    var queue = [];
    local.forEach(function (item) {
      var key = taskKey(item);
      if (seen[key]) {
        return; /* 账号里已有同标题同列：去重丢弃 */
      }
      seen[key] = true;
      queue.push(item);
    });

    var merged = 0;
    var failed = 0;
    var chain = Promise.resolve();
    queue.forEach(function (item) {
      chain = chain.then(function () {
        var body = { title: item.title, status: item.status };
        if (item.notes) {
          body.notes = item.notes;
        }
        if (item.tag) {
          body.tag = item.tag;
        }
        if (item.priority && item.priority !== 'normal') {
          body.priority = item.priority;
        }
        return request('POST', '/api/mint/tasks', body).then(function (data) {
          if (data && data.task) {
            var saved = normalizeTask(data.task);
            if (saved) {
              state.tasks.push(saved);
            }
          }
          merged += 1;
          renderAll();
        }).catch(function () {
          failed += 1;
          remain.push(item);
        });
      });
    });

    return chain.then(function () {
      persistLocal(remain);
      renderAll();
      if (merged > 0) {
        toast('已合并 ' + merged + ' 个本机任务');
      }
      if (failed > 0) {
        toast('有 ' + failed + ' 个本机任务未合并，已保留在本机');
      }
    });
  }

  /* ------------------------------------------------------------ 创建 / 更新 / 删除 */

  function createTask(status, title) {
    var task = {
      id: localId(),
      title: title,
      notes: '',
      status: status,
      tag: '',
      priority: 'normal',
      position: nextPosition(status),
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    state.tasks.push(task);
    renderAll();

    if (state.mode === 'guest') {
      saveGuest();
      return Promise.resolve(true);
    }

    beginSaving();
    return request('POST', '/api/mint/tasks', { title: title, status: status }).then(function (data) {
      var saved = data && data.task ? normalizeTask(data.task) : null;
      if (saved) {
        replaceTask(task.id, saved);
        renderAll();
      }
      return true;
    }).catch(function (failure) {
      removeTask(task.id);
      renderAll();
      toast('创建失败：' + errorText(failure));
      return false;
    }).then(function (ok) {
      endSaving();
      return ok;
    });
  }

  function savePatch(task, patch) {
    var before = cloneTasks(state.tasks);
    var next = Object.assign({}, task, patch, { updatedAt: nowIso() });
    if (patch.status && patch.status !== task.status && patch.position === undefined) {
      /* 与后端一致：换列且未给 position → 放到目标列末尾 */
      next.position = nextPosition(patch.status, task.id);
    }
    replaceTask(task.id, next);
    renderAll();

    if (state.mode === 'guest') {
      saveGuest();
      return Promise.resolve(true);
    }

    beginSaving();
    return request('PATCH', '/api/mint/tasks/' + encodeURIComponent(String(task.id)), patch).then(function (data) {
      var saved = data && data.task ? normalizeTask(data.task) : null;
      if (saved) {
        replaceTask(next.id, saved);
        renderAll();
      }
      return true;
    }).catch(function (failure) {
      state.tasks = before;
      renderAll();
      toast('保存失败：' + errorText(failure));
      return false;
    }).then(function (ok) {
      endSaving();
      return ok;
    });
  }

  function copyTaskFields(task) {
    return {
      id: task.id,
      title: task.title,
      notes: task.notes,
      tag: task.tag,
      priority: task.priority,
      status: task.status,
      position: task.position,
      updatedAt: task.updatedAt,
      createdAt: task.createdAt
    };
  }

  function clearUndoTimer() {
    if (undoTimer) {
      window.clearTimeout(undoTimer);
      undoTimer = null;
    }
  }

  function hideUndo() {
    clearUndoTimer();
    undo = null;
    undoPending = false;
    if (els.undoBar) {
      els.undoBar.hidden = true;
    }
    if (els.undoBtn) {
      els.undoBtn.disabled = false;
    }
    document.body.classList.remove('has-undo');
  }

  /* 删除成功后才调用：只保留最近一次可撤销，8 秒后自动失效 */
  function rememberUndo(task) {
    hideUndo();
    undo = { task: copyTaskFields(task), mode: state.mode };
    if (els.undoBar) {
      els.undoBar.hidden = false;
    }
    document.body.classList.add('has-undo');
    undoTimer = window.setTimeout(hideUndo, UNDO_MS);
  }

  function undoDelete() {
    if (!undo || undoPending) {
      return;
    }
    var record = undo;

    /* 游客：放回原对象（原 id / position / createdAt），不产生任何 API 请求 */
    if (record.mode === 'guest') {
      hideUndo();
      if (!findTask(record.task.id)) {
        state.tasks.push(Object.assign({}, record.task));
      }
      saveGuest();
      renderAll();
      return;
    }

    /* 账号：已 DELETE 过，只能重新 POST；会得到新 id / createdAt */
    undoPending = true;
    clearUndoTimer();
    if (els.undoBtn) {
      els.undoBtn.disabled = true;
    }
    beginSaving();
    var body = {
      title: record.task.title,
      notes: record.task.notes,
      tag: record.task.tag,
      priority: record.task.priority,
      status: record.task.status,
      position: record.task.position
    };
    request('POST', '/api/mint/tasks', body).then(function (data) {
      var saved = data && data.task ? normalizeTask(data.task) : null;
      if (!saved) {
        throw new Error('撤销响应缺少任务');
      }
      state.tasks.push(saved);
      renderAll();
      hideUndo();
      toast('已撤销删除');
    }).catch(function (failure) {
      undoPending = false;
      if (els.undoBtn) {
        els.undoBtn.disabled = false;
      }
      toast('撤销失败：' + errorText(failure));
      if (undo === record) {
        undoTimer = window.setTimeout(hideUndo, UNDO_MS);
      }
    }).then(function () {
      endSaving();
    });
  }

  function deleteTask(task) {
    var before = cloneTasks(state.tasks);
    removeTask(task.id);
    renderAll();

    if (state.mode === 'guest') {
      saveGuest();
      toast('已删除任务');
      rememberUndo(task);
      return Promise.resolve(true);
    }

    beginSaving();
    return request('DELETE', '/api/mint/tasks/' + encodeURIComponent(String(task.id))).then(function () {
      toast('已删除任务');
      rememberUndo(task);
      return true;
    }).catch(function (failure) {
      state.tasks = before;
      renderAll();
      toast('删除失败：' + errorText(failure));
      return false;
    }).then(function (ok) {
      endSaving();
      return ok;
    });
  }

  /* ------------------------------------------------------------ 列切换 / 搜索 */

  function setActiveStatus(status) {
    if (!isStatus(status)) {
      return;
    }
    state.activeStatus = status;
    renderTabs();
  }

  function showComposerError(input, errorEl, message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }

  function clearComposerError(input, errorEl) {
    input.removeAttribute('aria-invalid');
    errorEl.hidden = true;
    errorEl.textContent = '';
  }

  /* ------------------------------------------------------------ 详情面板 */

  function setDialogBusy(busy) {
    els.dSave.disabled = busy;
    els.dDelete.disabled = busy;
    if (els.deleteCancel) {
      els.deleteCancel.disabled = busy;
    }
    if (els.deleteConfirmBtn) {
      els.deleteConfirmBtn.disabled = busy;
    }
    els.dSave.textContent = busy ? '保存中…' : '保存';
  }

  function resetDeleteConfirm(focusDelete) {
    confirmingDelete = false;
    if (els.deleteConfirm) {
      els.deleteConfirm.hidden = true;
    }
    if (els.deleteConfirmText) {
      els.deleteConfirmText.textContent = '确定删除？';
    }
    if (els.deleteCancel) {
      els.deleteCancel.disabled = false;
    }
    if (els.deleteConfirmBtn) {
      els.deleteConfirmBtn.disabled = false;
    }
    if (els.dDelete) {
      els.dDelete.hidden = false;
    }
    if (els.dActionsNormal) {
      els.dActionsNormal.hidden = false;
    }
    if (focusDelete && els.dDelete && !els.dDelete.disabled) {
      try {
        els.dDelete.focus();
      } catch (err) {
        /* 忽略聚焦失败 */
      }
    }
  }

  /* 内联确认区：隐藏普通底栏按钮，不新增第二层模态 */
  function showDeleteConfirm() {
    if (!els.deleteConfirm || confirmingDelete) {
      return;
    }
    confirmingDelete = true;
    els.dDelete.hidden = true;
    els.dActionsNormal.hidden = true;
    els.deleteConfirm.hidden = false;
    els.deleteCancel.disabled = false;
    els.deleteConfirmBtn.disabled = false;
    els.deleteConfirmText.textContent = '确定删除？';
    try {
      els.deleteCancel.focus();
    } catch (err) {
      /* 忽略聚焦失败 */
    }
  }

  function clearDialogError() {
    els.dError.hidden = true;
    els.dError.textContent = '';
    els.dTitle.removeAttribute('aria-invalid');
  }

  function showDialogError(message) {
    els.dError.textContent = message;
    els.dError.hidden = false;
  }

  function openDetail(id) {
    var task = findTask(id);
    if (!task) {
      return;
    }
    editingId = task.id;
    els.dTitle.value = task.title;
    els.dNotes.value = task.notes;
    els.dTag.value = task.tag;
    els.dPriority.value = task.priority;
    els.dStatus.value = task.status;
    clearDialogError();
    setDialogBusy(false);
    resetDeleteConfirm(false);
    if (typeof els.dialog.showModal === 'function') {
      if (!els.dialog.open) {
        els.dialog.showModal();
      }
    } else {
      els.dialog.setAttribute('open', '');
    }
    window.setTimeout(function () {
      try {
        els.dTitle.focus();
      } catch (err) {
        /* 忽略聚焦失败 */
      }
    }, 0);
  }

  function closeDetail() {
    editingId = null;
    resetDeleteConfirm(false);
    if (typeof els.dialog.close === 'function' && els.dialog.open) {
      els.dialog.close();
    } else {
      els.dialog.removeAttribute('open');
    }
  }

  function submitDetail() {
    if (confirmingDelete) {
      return;
    }
    var task = findTask(editingId);
    if (!task) {
      closeDetail();
      return;
    }
    var title = els.dTitle.value.trim();
    if (!title) {
      showDialogError('标题不能为空');
      els.dTitle.setAttribute('aria-invalid', 'true');
      els.dTitle.focus();
      return;
    }
    if (title.length > MAX.title) {
      showDialogError('标题最多 ' + MAX.title + ' 字');
      els.dTitle.setAttribute('aria-invalid', 'true');
      els.dTitle.focus();
      return;
    }
    var notes = els.dNotes.value;
    if (notes.length > MAX.notes) {
      showDialogError('备注最多 ' + MAX.notes + ' 字');
      return;
    }
    var tag = els.dTag.value.trim();
    if (tag.length > MAX.tag) {
      showDialogError('标签最多 ' + MAX.tag + ' 字');
      return;
    }
    var priority = isPriority(els.dPriority.value) ? els.dPriority.value : 'normal';
    var status = isStatus(els.dStatus.value) ? els.dStatus.value : 'todo';

    var patch = {};
    if (title !== task.title) {
      patch.title = title;
    }
    if (notes !== task.notes) {
      patch.notes = notes;
    }
    if (tag !== task.tag) {
      patch.tag = tag;
    }
    if (priority !== task.priority) {
      patch.priority = priority;
    }
    if (status !== task.status) {
      patch.status = status;
    }
    if (!Object.keys(patch).length) {
      closeDetail();
      return;
    }
    clearDialogError();
    setDialogBusy(true);
    savePatch(task, patch).then(function (ok) {
      setDialogBusy(false);
      if (ok) {
        closeDetail();
      }
    });
  }

  /* ------------------------------------------------------------ 拖拽（Pointer Events） */

  function onPointerDown(event) {
    if (!canDrag()) {
      return;
    }
    if (drag) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    var card = event.target.closest ? event.target.closest('.card') : null;
    if (!card || !card.dataset.id) {
      return;
    }
    var task = findTask(card.dataset.id);
    if (!task) {
      return;
    }
    drag = {
      pointerId: event.pointerId,
      pointerType: event.pointerType || 'mouse',
      task: task,
      card: card,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: 0,
      offsetY: 0,
      active: false,
      ghost: null,
      marker: null,
      targetStatus: task.status,
      targetIndex: 0
    };
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  }

  function startDrag(event) {
    var card = drag.card;
    var rect = card.getBoundingClientRect();
    drag.active = true;
    drag.offsetX = drag.startX - rect.left;
    drag.offsetY = drag.startY - rect.top;

    var ghost = card.cloneNode(true);
    ghost.classList.add('drag-ghost');
    ghost.removeAttribute('tabindex');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.width = rect.width + 'px';
    ghost.style.left = rect.left + 'px';
    ghost.style.top = rect.top + 'px';
    document.body.appendChild(ghost);
    drag.ghost = ghost;

    card.classList.add('drag-source');
    var marker = el('li', 'drop-marker');
    marker.setAttribute('aria-hidden', 'true');
    drag.marker = marker;
    updateDrag(event.clientX, event.clientY);
  }

  function updateDrag(x, y) {
    if (!drag || !drag.active) {
      return;
    }
    var ghost = drag.ghost;
    if (ghost) {
      ghost.style.left = x - drag.offsetX + 'px';
      ghost.style.top = y - drag.offsetY + 'px';
    }

    var columns = Array.prototype.slice.call(document.querySelectorAll('.col')).filter(function (col) {
      return col.offsetParent !== null;
    });
    if (!columns.length) {
      return;
    }

    var inside = null;
    var nearest = null;
    var nearestDistance = Infinity;
    columns.forEach(function (col) {
      var rect = col.getBoundingClientRect();
      if (!inside && x >= rect.left && x <= rect.right) {
        inside = col;
      }
      var distance = x < rect.left ? rect.left - x : (x > rect.right ? x - rect.right : 0);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = col;
      }
    });
    var target = inside || nearest;
    if (!target) {
      return;
    }
    var cardsEl = target.querySelector('.cards');
    if (!cardsEl) {
      return;
    }

    var others = Array.prototype.slice.call(cardsEl.querySelectorAll('.card')).filter(function (card) {
      return !card.classList.contains('drag-source');
    });
    var index = 0;
    for (var i = 0; i < others.length; i += 1) {
      var rect = others[i].getBoundingClientRect();
      if (y > rect.top + rect.height / 2) {
        index = i + 1;
      } else {
        break;
      }
    }

    drag.targetStatus = target.dataset.status;
    drag.targetIndex = index;

    var marker = drag.marker;
    if (marker) {
      if (marker.parentNode !== cardsEl) {
        cardsEl.appendChild(marker);
      }
      var reference = others[index] || null;
      if (reference) {
        cardsEl.insertBefore(marker, reference);
      } else {
        cardsEl.appendChild(marker);
      }
    }
    columns.forEach(function (col) {
      col.classList.toggle('is-drop', col === target);
    });
  }

  function cleanupDrag() {
    if (!drag) {
      return;
    }
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    if (drag.ghost && drag.ghost.parentNode) {
      drag.ghost.parentNode.removeChild(drag.ghost);
    }
    if (drag.card) {
      drag.card.classList.remove('drag-source');
    }
    if (drag.marker && drag.marker.parentNode) {
      drag.marker.parentNode.removeChild(drag.marker);
    }
    Array.prototype.slice.call(document.querySelectorAll('.col.is-drop')).forEach(function (col) {
      col.classList.remove('is-drop');
    });
    drag = null;
    flushDeferredRender();
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    if (!drag.active) {
      var dx = event.clientX - drag.startX;
      var dy = event.clientY - drag.startY;
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
        return;
      }
      /* 触屏上竖向手势留给页面滚动，横向才进入拖拽；跨列可用详情面板下拉 */
      if (drag.pointerType === 'touch' && Math.abs(dx) < Math.abs(dy) * 1.4) {
        cleanupDrag();
        return;
      }
      startDrag(event);
      if (!drag || !drag.active) {
        return;
      }
    }
    event.preventDefault();
    updateDrag(event.clientX, event.clientY);
  }

  function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    var wasActive = drag.active;
    var task = drag.task;
    var targetStatus = drag.targetStatus;
    var targetIndex = drag.targetIndex;
    cleanupDrag();

    if (!wasActive) {
      return;
    }
    suppressClick = true;
    window.setTimeout(function () {
      suppressClick = false;
    }, 350);

    if (!task || !isStatus(targetStatus)) {
      return;
    }
    var patch = { position: positionForIndex(targetStatus, targetIndex, task.id) };
    if (targetStatus !== task.status) {
      patch.status = targetStatus;
    }
    savePatch(task, patch);
  }

  function onPointerCancel() {
    cleanupDrag();
  }

  /* ------------------------------------------------------------ 事件绑定 / 启动 */

  function cacheElements() {
    els.board = $('board');
    els.summary = $('boardSummary');
    els.doneBar = $('doneBar');
    els.hint = $('boardHint');
    els.dragHint = $('dragHint');
    els.sort = $('taskSort');
    els.search = $('taskSearch');
    els.accountStatus = $('accountStatus');
    els.loginLink = $('loginLink');
    els.toast = $('toast');
    els.undoBar = $('undoBar');
    els.undoBtn = $('undoBtn');

    els.cards = {};
    els.counts = {};
    els.tabs = {};
    els.tabCounts = {};
    els.errors = {};
    els.cols = {};
    els.composeInputs = {};
    els.composeForms = {};

    STATUSES.forEach(function (status) {
      els.cards[status] = $('cards-' + status);
      els.counts[status] = document.querySelector('.col[data-status="' + status + '"] .count');
      els.tabs[status] = document.querySelector('.col-tab[data-status="' + status + '"]');
      els.tabCounts[status] = document.querySelector('.col-tab[data-status="' + status + '"] .tab-count');
      els.errors[status] = document.querySelector('.composer-error[data-error="' + status + '"]');
      els.cols[status] = $('col-' + status);
      els.composeInputs[status] = $('compose-' + status);
      els.composeForms[status] = document.querySelector('.composer[data-compose="' + status + '"]');
    });

    els.dialog = $('taskDialog');
    els.dForm = $('taskForm');
    els.dTitle = $('taskTitle');
    els.dNotes = $('taskNotes');
    els.dTag = $('taskTag');
    els.dPriority = $('taskPriority');
    els.dStatus = $('taskStatus');
    els.dError = $('dialogError');
    els.dSave = $('taskSave');
    els.dDelete = $('taskDelete');
    els.dClose = $('dialogClose');
    els.dCancel = $('dialogCancel');
    els.dActionsNormal = $('dialogActionsNormal');
    els.deleteConfirm = $('deleteConfirm');
    els.deleteConfirmText = $('deleteConfirmText');
    els.deleteCancel = $('deleteCancel');
    els.deleteConfirmBtn = $('deleteConfirmBtn');
  }

  function bindEvents() {
    els.search.addEventListener('input', function () {
      state.search = els.search.value;
      renderColumns();
    });
    els.search.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && els.search.value) {
        els.search.value = '';
        state.search = '';
        renderColumns();
      }
    });
    els.sort.addEventListener('change', function () {
      var next = els.sort.value;
      state.sort = next === 'priority' || next === 'updated' ? next : 'manual';
      saveSort(state.sort);
      renderAll();
    });
    els.undoBtn.addEventListener('click', undoDelete);

    STATUSES.forEach(function (status) {
      els.tabs[status].addEventListener('click', function () {
        setActiveStatus(status);
      });

      var form = els.composeForms[status];
      var input = els.composeInputs[status];
      var errorEl = els.errors[status];

      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var title = input.value.trim();
        if (!title) {
          showComposerError(input, errorEl, '请输入任务标题');
          return;
        }
        if (title.length > MAX.title) {
          showComposerError(input, errorEl, '标题最多 ' + MAX.title + ' 字');
          return;
        }
        clearComposerError(input, errorEl);
        input.value = '';
        createTask(status, title);
      });

      input.addEventListener('input', function () {
        clearComposerError(input, errorEl);
      });
    });

    Array.prototype.slice.call(document.querySelectorAll('[data-add]')).forEach(function (button) {
      button.addEventListener('click', function () {
        var status = button.dataset.add;
        setActiveStatus(status);
        var input = els.composeInputs[status];
        if (input) {
          try {
            input.focus();
            input.scrollIntoView({ block: 'nearest' });
          } catch (err) {
            input.focus();
          }
        }
      });
    });

    els.board.addEventListener('click', function (event) {
      var card = event.target.closest ? event.target.closest('.card') : null;
      if (!card) {
        return;
      }
      if (suppressClick) {
        suppressClick = false;
        event.preventDefault();
        return;
      }
      if (drag && drag.active) {
        return;
      }
      openDetail(card.dataset.id);
    });

    els.board.addEventListener('keydown', function (event) {
      var card = event.target.closest ? event.target.closest('.card') : null;
      if (!card || event.target !== card) {
        return;
      }
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
        event.preventDefault();
        openDetail(card.dataset.id);
      }
    });

    els.board.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('blur', cleanupDrag);

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && drag && drag.active) {
        cleanupDrag();
      }
    });

    els.dTitle.addEventListener('input', clearDialogError);
    els.dClose.addEventListener('click', closeDetail);
    els.dCancel.addEventListener('click', closeDetail);
    els.dialog.addEventListener('click', function (event) {
      if (event.target === els.dialog) {
        closeDetail();
      }
    });
    els.dialog.addEventListener('close', function () {
      editingId = null;
      setDialogBusy(false);
      resetDeleteConfirm(false);
      clearDialogError();
    });
    els.dialog.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        resetDeleteConfirm(false);
        closeDetail();
      }
    });
    els.dForm.addEventListener('submit', function (event) {
      event.preventDefault();
      submitDetail();
    });
    els.dDelete.addEventListener('click', function () {
      if (!findTask(editingId)) {
        return;
      }
      showDeleteConfirm();
    });
    els.deleteCancel.addEventListener('click', function () {
      resetDeleteConfirm(true);
    });
    els.deleteConfirmBtn.addEventListener('click', function () {
      var task = findTask(editingId);
      if (!task) {
        resetDeleteConfirm(true);
        return;
      }
      setDialogBusy(true);
      if (els.deleteConfirmText) {
        els.deleteConfirmText.textContent = '正在删除…';
      }
      deleteTask(task).then(function (ok) {
        setDialogBusy(false);
        if (ok) {
          closeDetail();
        } else {
          resetDeleteConfirm(true);
        }
      });
    });
  }

  function init() {
    cacheElements();
    bindEvents();
    state.sort = readSort();
    els.sort.value = state.sort;
    setActiveStatus('todo');
    renderAll();
    detectAuth();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
