/* 天气卡片 · Nimbus 作品 —— 页面行为层
 *
 * 数据唯一来源：本站 GET /api/weather?lat=&lon= 或 ?city=（后端转发 Open-Meteo）。
 *   前端绝不直连 api.open-meteo.com（CSP connect-src 也只有 'self'）。
 * 隐私：
 *   - 初始不定位、不自动弹权限；只有点了“使用我的位置”并在同意面板点“同意并定位”后才取一次坐标。
 *   - 坐标四舍五入到 2 位小数（约 1km）再请求；不持久化坐标，本地只记城市名（localStorage: nimbus:weather:city）。
 * 真实状态：空 / 加载 / 错误（可重试）/ 数据。没有任何写死的默认天气。
 */
(function () {
  'use strict';

  var API_PATH = '/api/weather';
  var CITY_KEY = 'nimbus:weather:city';
  var CITY_MAX = 40;
  var REQUEST_TIMEOUT_MS = 15000;
  var GEO_TIMEOUT_MS = 10000;

  /* WMO weather code → [分组, 文案]
   * 分组只有 6 类，与契约/方案一致：clear | cloudy | rain | snow | fog | thunder */
  var WMO = {
    0: ['clear', '晴'],
    1: ['cloudy', '多云'],
    2: ['cloudy', '多云'],
    3: ['cloudy', '阴'],
    45: ['fog', '雾'],
    48: ['fog', '雾'],
    51: ['rain', '毛毛雨'],
    53: ['rain', '毛毛雨'],
    55: ['rain', '毛毛雨'],
    56: ['rain', '冻毛毛雨'],
    57: ['rain', '冻毛毛雨'],
    61: ['rain', '小雨'],
    63: ['rain', '中雨'],
    65: ['rain', '大雨'],
    66: ['rain', '冻雨'],
    67: ['rain', '冻雨'],
    71: ['snow', '小雪'],
    73: ['snow', '中雪'],
    75: ['snow', '大雪'],
    77: ['snow', '米雪'],
    80: ['rain', '小阵雨'],
    81: ['rain', '阵雨'],
    82: ['rain', '强阵雨'],
    85: ['snow', '小阵雪'],
    86: ['snow', '阵雪'],
    95: ['thunder', '雷雨'],
    96: ['thunder', '雷雨伴冰雹'],
    99: ['thunder', '雷雨伴冰雹']
  };
  var GROUPS = ['clear', 'cloudy', 'rain', 'snow', 'fog', 'thunder'];
  var UNKNOWN_WMO = ['cloudy', '未知天气'];

  var ui = {};
  var lastQuery = null;      /* { kind: 'city', value } | { kind: 'geo', lat, lon } */
  var inflight = null;       /* 当前 AbortController */
  var retryAction = null;

  /* ---------- 元信息 / 工具 ---------- */

  function byId(id) {
    return document.getElementById(id);
  }

  function bindRefs() {
    ui.form = byId('search-form');
    ui.input = byId('city');
    ui.locate = byId('locate-btn');
    ui.hint = byId('hint');
    ui.board = byId('board');
    ui.empty = byId('state-empty');
    ui.loading = byId('state-loading');
    ui.error = byId('state-error');
    ui.errorTitle = byId('error-title');
    ui.errorText = byId('error-text');
    ui.retry = byId('retry-btn');
    ui.card = byId('card');
    ui.city = byId('w-city');
    ui.area = byId('w-area');
    ui.time = byId('w-time');
    ui.temp = byId('w-temp');
    ui.label = byId('w-label');
    ui.feels = byId('w-feels');
    ui.humidity = byId('w-humidity');
    ui.wind = byId('w-wind');
    ui.updated = byId('w-updated');
    ui.consent = byId('consent');
    ui.accept = byId('consent-accept');
    ui.cancel = byId('consent-cancel');
  }

  function num(v) {
    return typeof v === 'number' && isFinite(v) ? v : null;
  }

  /* 坐标一律四舍五入到 2 位小数（约 1km），并固定输出两位 */
  function formatCoord(v) {
    return (Math.round(v * 100) / 100).toFixed(2);
  }

  function roundInt(v) {
    var n = num(v);
    return n === null ? '—' : String(Math.round(n));
  }

  function oneDecimal(v) {
    var n = num(v);
    return n === null ? '—' : (Math.round(n * 10) / 10).toFixed(1);
  }

  /* 接口 time/time 字段形如 2026-12-25T14:20（已由 timezone=auto 转成当地时间），
   * 按字符串取时分，避免被浏览器时区二次换算。 */
  function formatClock(value) {
    if (typeof value !== 'string') return '—';
    var m = value.match(/T(\d{2}):(\d{2})/);
    return m ? m[1] + ':' + m[2] : '—';
  }

  function formatUpdated(fetchedAt, weatherTime) {
    if (typeof fetchedAt === 'string') {
      var d = new Date(fetchedAt);
      if (!isNaN(d.getTime())) {
        return '更新于 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      }
    }
    var clock = formatClock(weatherTime);
    return clock === '—' ? '更新时间未知' : '更新于 ' + clock;
  }

  function wmoFor(code) {
    var key = String(Math.round(Number(code)));
    if (Object.prototype.hasOwnProperty.call(WMO, key)) return WMO[key];
    return UNKNOWN_WMO;
  }

  /* ---------- 提示 / 状态 ---------- */

  function setHint(text, tone) {
    ui.hint.textContent = text || '';
    if (tone) ui.hint.setAttribute('data-tone', tone);
    else ui.hint.removeAttribute('data-tone');
  }

  function setState(name) {
    ui.board.setAttribute('data-state', name);
    ui.board.setAttribute('aria-busy', name === 'loading' ? 'true' : 'false');
    ui.empty.hidden = name !== 'empty';
    ui.loading.hidden = name !== 'loading';
    ui.error.hidden = name !== 'error';
    ui.card.hidden = name !== 'ready';
  }

  function showError(title, text, onRetry, retryLabel) {
    setHint('');
    ui.errorTitle.textContent = title;
    ui.errorText.textContent = text;
    retryAction = typeof onRetry === 'function' ? onRetry : null;
    ui.retry.textContent = retryLabel || '重试';
    ui.retry.hidden = !retryAction;
    setState('error');
  }

  /* ---------- 天气分组 → 卡片样式/动效 ---------- */

  function applyGroup(group, isDay) {
    var g = GROUPS.indexOf(group) === -1 ? 'cloudy' : group;
    for (var i = 0; i < GROUPS.length; i++) {
      ui.card.classList.toggle('wx-' + GROUPS[i], GROUPS[i] === g);
    }
    ui.card.classList.toggle('is-night', !isDay);
    ui.card.setAttribute('data-wx-group', g);
    ui.card.setAttribute('data-wx-period', isDay ? 'day' : 'night');
  }

  /* ---------- 渲染（接口数据一律 textContent，绝不拼接 HTML 字符串） ---------- */

  function render(data) {
    var place = data.place || {};
    var cur = data.current || {};
    var wmo = wmoFor(cur.weatherCode);
    /* isDay 由接口给出（0/1）；字段缺失时按白天处理，避免误判成夜景 */
    var isDay = !(cur.isDay === 0 || cur.isDay === false);
    var name = typeof place.name === 'string' && place.name.trim() ? place.name.trim() : '—';

    ui.city.textContent = name;

    var area = '';
    if (typeof place.admin1 === 'string' && place.admin1.trim() && place.admin1.trim() !== name) {
      area = place.admin1.trim();
    } else if (typeof place.country === 'string' && place.country.trim() && place.country.trim() !== name) {
      area = place.country.trim();
    }
    ui.area.textContent = area ? '· ' + area : '';
    ui.area.hidden = !area;

    ui.time.textContent = formatClock(cur.time) + ' · ' + (isDay ? '白天' : '夜间');
    ui.temp.textContent = roundInt(cur.temperature);
    ui.label.textContent = wmo[1];
    ui.feels.textContent = num(cur.apparentTemperature) === null
      ? '体感 —'
      : '体感 ' + Math.round(num(cur.apparentTemperature)) + '°';
    ui.humidity.textContent = roundInt(cur.humidity);
    ui.wind.textContent = oneDecimal(cur.windSpeed);
    ui.updated.textContent = formatUpdated(data.fetchedAt, cur.time);

    applyGroup(wmo[0], isDay);

    if (name !== '—') document.title = name + ' · 天气卡片 · Nimbus';
  }

  /* ---------- 请求 ---------- */

  function ApiError(status, body) {
    this.name = 'ApiError';
    this.status = status;
    var err = body && body.error && typeof body.error === 'object' ? body.error : {};
    this.code = typeof err.code === 'string' ? err.code : '';
    this.message = typeof err.message === 'string' ? err.message : '';
    this.retryAfter = body && num(body.retryAfter) !== null ? num(body.retryAfter) : null;
  }
  ApiError.prototype = Object.create(Error.prototype);

  function describeError(err) {
    if (err instanceof ApiError) {
      if (err.status === 0) return ['请求超时', '网络有点慢，请稍后再试。'];
      if (err.status === 400) return ['查询参数不正确', '请检查城市名（1–40 个字符）后再试。'];
      if (err.status === 404) return ['没有找到这个城市', '换个名字试试，例如「杭州」「Tokyo」。'];
      if (err.status === 429) {
        var wait = err.retryAfter !== null && err.retryAfter > 0 ? err.retryAfter : 60;
        return ['请求太频繁了', '请 ' + wait + ' 秒后再试。'];
      }
      if (err.status === 502 || err.status === 503 || err.status === 504) {
        return ['天气服务暂时不可用', '上游数据源没有响应，请稍后再试。'];
      }
      return ['获取天气失败', err.message || '请稍后再试。'];
    }
    return ['网络连接失败', '请检查网络连接后重试。'];
  }

  function requestUrl(query) {
    if (query.kind === 'geo') {
      return API_PATH + '?lat=' + formatCoord(query.lat) + '&lon=' + formatCoord(query.lon);
    }
    return API_PATH + '?city=' + encodeURIComponent(query.value);
  }

  async function load(query) {
    if (inflight) inflight.abort();
    var ctrl = new AbortController();
    inflight = ctrl;
    lastQuery = query;

    var url = requestUrl(query);
    setHint('');
    setState('loading');

    var timer = setTimeout(function () { ctrl.abort(); }, REQUEST_TIMEOUT_MS);
    try {
      var res = await fetch(url, {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        signal: ctrl.signal
      });
      var body = null;
      try { body = await res.json(); } catch (e) { body = null; }
      if (inflight !== ctrl) return;                 /* 已被更新的请求取代 */
      if (!res.ok) throw new ApiError(res.status, body);
      if (!body || !body.current || !body.place) throw new ApiError(502, null);

      render(body);
      setState('ready');
      if (query.kind === 'city') rememberCity(body.place, query.value);
    } catch (err) {
      if (inflight !== ctrl) return;                 /* 被取代的请求静默丢弃 */
      var apiErr = err;
      if (err && err.name === 'AbortError') apiErr = new ApiError(0, null);
      var pair = describeError(apiErr);
      /* 只在“已保存的城市名本身查不到”时清掉记忆，避免一次输错就丢掉有效城市 */
      if (apiErr instanceof ApiError && apiErr.status === 404 && query.kind === 'city' && readCity() === query.value) {
        forgetCity();
      }
      showError(pair[0], pair[1], function () { load(query); });
      if (apiErr instanceof ApiError && apiErr.status === 404) ui.input.focus();
    } finally {
      clearTimeout(timer);
      if (inflight === ctrl) inflight = null;
    }
  }

  /* ---------- 城市名记忆（只记名字，不记坐标） ---------- */

  function readCity() {
    try {
      var v = localStorage.getItem(CITY_KEY);
      return typeof v === 'string' ? v.trim().slice(0, CITY_MAX) : '';
    } catch (e) {
      return '';
    }
  }

  function rememberCity(place, queryValue) {
    var name = place && typeof place.name === 'string' && place.name.trim()
      ? place.name.trim()
      : queryValue;
    try { localStorage.setItem(CITY_KEY, String(name).slice(0, CITY_MAX)); } catch (e) { /* 隐私模式忽略 */ }
  }

  function forgetCity() {
    try { localStorage.removeItem(CITY_KEY); } catch (e) { /* 忽略 */ }
  }

  function submitCity(raw) {
    var value = String(raw || '').trim();
    var chars = Array.from(value);
    if (!chars.length) {
      setHint('请输入城市名，例如「杭州」。', 'error');
      ui.input.focus();
      return;
    }
    if (chars.length > CITY_MAX) {
      setHint('城市名最长 ' + CITY_MAX + ' 个字符。', 'error');
      ui.input.focus();
      return;
    }
    setHint('');
    load({ kind: 'city', value: value });
  }

  /* ---------- 定位：先同意，再取一次坐标 ---------- */

  var LOCATION_DENIED_TITLE = '浏览器已禁止本站定位';
  var LOCATION_DENIED_TEXT = '网页的定位请求被浏览器拦下了，所以没有弹授权框。请点地址栏左侧的锁或设置图标 → 权限 → 位置信息，把本站改成“允许”；也可以到浏览器设置 → 网站设置 → 位置信息里允许本站，然后点“我已允许，重试”。不想改权限就继续用城市搜索。';

  /* 浏览器站点权限：granted / prompt / denied / unknown（老浏览器不支持查询）。
   * 被记住拒绝（denied）时 getCurrentPosition 不会再触发授权弹窗，重试必须引导去改站点权限。 */
  function geolocationPermission() {
    try {
      if (navigator.permissions && typeof navigator.permissions.query === 'function') {
        return navigator.permissions.query({ name: 'geolocation' }).then(
          function (status) { return status && status.state ? status.state : 'unknown'; },
          function () { return 'unknown'; }
        );
      }
    } catch (e) { /* 忽略：按未知状态继续走原来的定位流程 */ }
    return Promise.resolve('unknown');
  }

  function openConsent() {
    if (typeof ui.consent.showModal === 'function') {
      if (!ui.consent.open) ui.consent.showModal();
    } else {
      ui.consent.setAttribute('open', '');
    }
  }

  function closeConsent() {
    if (typeof ui.consent.close === 'function' && ui.consent.open) ui.consent.close();
    else ui.consent.removeAttribute('open');
  }

  function locationFailed(err) {
    var code = err && typeof err.code === 'number' ? err.code : 0;
    if (code === 1) {
      /* 没有授权弹窗、直接被拒：先查站点权限，区分“浏览器记住了不允许”与普通拒绝。
       * 重试统一重新检查权限，权限被记住拒绝时不会反复弹一个没用的同意框。 */
      geolocationPermission().then(function (state) {
        if (state === 'denied') {
          showError(LOCATION_DENIED_TITLE, LOCATION_DENIED_TEXT, onLocateClick, '我已允许，重试');
        } else {
          showError(
            '没能拿到你的位置',
            '浏览器没有允许本页使用位置。请再点一次重试并在浏览器弹窗里选“允许”；如果一直没有弹窗，就点地址栏左侧的锁或设置图标 → 权限 → 位置信息 → 允许。也可以直接用城市搜索。',
            onLocateClick,
            '我已允许，重试'
          );
        }
        ui.input.focus();
      });
      return;
    }
    var text = '暂时拿不到你的位置，请使用城市搜索。';
    if (code === 2) text = '暂时无法确定你的位置（信号或定位服务不可用），请使用城市搜索。';
    else if (code === 3) text = '定位超时了（10 秒内没有结果），请使用城市搜索。';
    showError('没能拿到你的位置', text, onLocateClick);
    ui.input.focus();
  }

  function requestPosition() {
    setHint('正在获取你的位置…');
    ui.locate.disabled = true;
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        ui.locate.disabled = false;
        var lat = pos && pos.coords ? Number(pos.coords.latitude) : NaN;
        var lon = pos && pos.coords ? Number(pos.coords.longitude) : NaN;
        if (!isFinite(lat) || !isFinite(lon)) {
          locationFailed(null);
          return;
        }
        setHint('');
        load({ kind: 'geo', lat: lat, lon: lon });
      },
      function (err) {
        ui.locate.disabled = false;
        locationFailed(err);
      },
      { enableHighAccuracy: false, timeout: GEO_TIMEOUT_MS, maximumAge: 0 }
    );
  }

  function onLocateClick() {
    /* 硬前提：geolocation 只在安全上下文可用；HTTP 下直接引导城市搜索，不碰 geolocation */
    if (!window.isSecureContext) {
      setHint('定位需要 HTTPS，请使用城市搜索。', 'warn');
      ui.input.focus();
      return;
    }
    if (!('geolocation' in navigator) || !navigator.geolocation) {
      setHint('当前浏览器不支持定位，请使用城市搜索。', 'warn');
      ui.input.focus();
      return;
    }
    setHint('');
    geolocationPermission().then(function (state) {
      if (state === 'denied') {
        showError(LOCATION_DENIED_TITLE, LOCATION_DENIED_TEXT, onLocateClick, '我已允许，重试');
        ui.input.focus();
        return;
      }
      openConsent();
    });
  }

  /* ---------- 页面隐藏时暂停动效 ---------- */

  function syncPageVisibility() {
    document.documentElement.classList.toggle('is-page-hidden', document.hidden === true);
  }

  /* ---------- 初始化：不自动定位；有保存的城市才查询，否则空状态 ---------- */

  function bindEvents() {
    ui.form.addEventListener('submit', function (event) {
      event.preventDefault();
      submitCity(ui.input.value);
    });

    ui.locate.addEventListener('click', onLocateClick);
    ui.accept.addEventListener('click', function () {
      closeConsent();
      requestPosition();
    });
    ui.cancel.addEventListener('click', function () {
      closeConsent();
    });
    ui.retry.addEventListener('click', function () {
      if (retryAction) retryAction();
    });
    /* 原生 dialog 的 Esc / 点遮罩关闭 = 取消，不定位 */
    ui.consent.addEventListener('cancel', function () {
      closeConsent();
    });

    document.addEventListener('visibilitychange', syncPageVisibility);
  }

  function init() {
    bindRefs();
    bindEvents();
    syncPageVisibility();

    var saved = readCity();
    if (!saved) {
      setState('empty');
      return;
    }
    ui.input.value = saved;
    load({ kind: 'city', value: saved });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
