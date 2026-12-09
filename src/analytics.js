/* analytics.js — 裸奔验证极简埋点（2026-12-09，价值裁决执行件）
 *
 * 只做测量，不做任何产品功能。四个采集目标（口径见
 * goals/scent-picker-fragrance-recommender/files/裸奔验证-20261209.md）：
 *   session_start —— 每次访问一条，带匿名 ID 与「距首访天数」，算 UV 与 7 日回访；
 *   quiz_complete —— 看到结果卡，算核心流程完成率；
 *   value_action  —— kind=share_card（保存/分享结果卡）或 kind=affiliate_click
 *                    （点电商链接），算价值行为率。
 *
 * 通道：Umami Cloud（Hobby 免费层）。website ID 不写死在本文件里——
 * 从仓库 analytics.json 远程读取（跨域请求不经 sw.js 拦截），ID 为空或
 * 读取失败时整个模块静默休眠，页面行为与没有埋点时完全一致。
 * 匿名 ID 只存本机 localStorage（sp.aid / sp.firstDay），不含任何个人信息。
 */

const CONFIG_URL = 'https://raw.githubusercontent.com/eddieye1004/scent-picker/main/analytics.json';
const UMAMI_SRC = 'https://cloud.umami.is/script.js';

let aid = null;
let firstDay = null;
let ready = false;
let queue = [];

function store(k, v) {
  try {
    if (v === undefined) return window.localStorage.getItem(k);
    window.localStorage.setItem(k, v);
  } catch { return null; }
  return null;
}

function dayStr(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dayIndex() {
  if (!firstDay) return 0;
  const a = new Date(`${firstDay}T00:00:00`);
  const b = new Date(`${dayStr(new Date())}T00:00:00`);
  return Math.max(0, Math.round((b - a) / 86400000));
}

function identity() {
  aid = store('sp.aid');
  firstDay = store('sp.firstDay');
  if (!aid) {
    aid = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    store('sp.aid', aid);
  }
  if (!firstDay) {
    firstDay = dayStr(new Date());
    store('sp.firstDay', firstDay);
  }
}

function flush() {
  if (!ready || !window.umami || typeof window.umami.track !== 'function') return;
  const pending = queue;
  queue = [];
  for (const [name, data] of pending) {
    try { window.umami.track(name, data); } catch { /* 统计失败不许影响页面 */ }
  }
}

export function trackEvent(name, data = {}) {
  if (!aid) return;               // initAnalytics 没跑过就不采
  queue.push([name, { aid, ...data }]);
  flush();
}

function loadUmami(websiteId) {
  const s = document.createElement('script');
  s.src = UMAMI_SRC;
  s.defer = true;
  s.dataset.websiteId = websiteId;
  s.onload = () => {
    let tries = 0;
    const t = setInterval(() => {
      tries += 1;
      if (window.umami && typeof window.umami.track === 'function') {
        ready = true;
        flush();
        clearInterval(t);
      } else if (tries > 50) clearInterval(t);
    }, 100);
  };
  document.head.appendChild(s);
}

export function initAnalytics() {
  try {
    identity();
    /* 电商链接点击走事件委托：购买入口散在结果卡/对比表多处渲染，
       在 document 上统一捕获比逐处挂钩更不容易漏，也不用改渲染代码。 */
    document.addEventListener('click', (ev) => {
      const a = ev.target && ev.target.closest && ev.target.closest('a[href]');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      let platform = null;
      if (href.includes('jd.com')) platform = 'jd';
      else if (href.includes('tmall.com')) platform = 'tmall';
      else if (href.includes('taobao.com')) platform = 'taobao';
      if (platform) trackEvent('value_action', { kind: 'affiliate_click', platform });
    }, true);

    fetch(CONFIG_URL, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        const id = cfg && typeof cfg.umamiWebsiteId === 'string' ? cfg.umamiWebsiteId.trim() : '';
        if (!id) return;           // 未激活：静默休眠，不发 session_start
        loadUmami(id);
        trackEvent('session_start', { first: dayIndex() === 0 ? 1 : 0, day: dayIndex() });
      })
      .catch(() => { /* 配置读不到就当没埋点 */ });
  } catch { /* 埋点任何异常都不许影响页面 */ }
}
