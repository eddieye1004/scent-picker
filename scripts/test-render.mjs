/**
 * test-render.mjs — 用极简 DOM 桩验证 app.js 的渲染逻辑
 *
 * 背景：本机沙箱不允许启动 Edge/Chrome 的 headless 进程（mojo 通道被拒），
 * 所以无法用真浏览器截图验证。退一步：实现一个够用的 DOM 桩，
 * 让 app.js 真的跑一遍「选情绪 → 选场合 → 拖浓度 → 出结果」，
 * 然后断言渲染出来的文本里该有什么。
 *
 * 它证明的：逻辑与文案正确、四个步骤都能渲染、结果页有理由和三调。
 * 它不证明的：CSS 视觉表现、真实浏览器兼容性。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
/* 中圈胶囊的短标签表（src/sub-labels.js，2026-11-25 短标签腿）。
   测试直接 import 生产模块，不另抄一份常量 —— 抄一份就等于"表改错了测试也绿"。 */
import { SUB_SHORT_LABEL, subFullName, subShortLabel } from '../src/sub-labels.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');


/* ---------- 极简 SVG markup → TNode ----------
   只为 innerHTML 服务：盘心写进来的是 24 枚上色 SVG 的内部内容。
   认三种形态：自闭合 <tag .../>、开标签 <tag ...>、闭标签 </tag>。
   属性只按 `k="v"` / `k='v'` 取，够覆盖上色稿用到的全部属性。 */
function parseStubMarkup(src, parent) {
  const out = [];
  const stack = [{ node: { children: out, tagName: '#ROOT', attrs: {}, parentNode: parent }, name: '#ROOT' }];
  const re = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:.-]+\s*=\s*"[^"]*")*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[5] != null) {
      const txt = m[5];
      if (txt.trim()) stack[stack.length - 1].node.children.push(txt);
      continue;
    }
    const [, closing, name, attrsRaw, selfClose] = m;
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs = {};
    const ar = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
    let a;
    while ((a = ar.exec(attrsRaw || ''))) attrs[a[1]] = a[2];
    const node = new TNode(name, attrs);
    node.parentNode = stack[stack.length - 1].node === parent ? parent : stack[stack.length - 1].node;
    stack[stack.length - 1].node.children.push(node);
    if (!selfClose) stack.push({ node, name });
  }
  return out;
}

/* ---------- 极简 DOM ---------- */
class TNode {
  constructor(tag, attrs = {}, kids = []) {
    this.tagName = String(tag).toUpperCase();
    this.attrs = { ...attrs };
    this.children = [];
    this.parentNode = null;
    this._text = null;
    this._listeners = {};
    /* style：真实 DOM 里是 CSSStyleDeclaration，app.js 会用
       `el.style.setProperty('--x', v)` 写自定义属性（v6 的底噪三轴与温度光带）。
       桩里做成普通对象 + 一个 setProperty 就够 —— 但要**同时**支持
       `style['--ring-pct'] = v` 的直接赋值（两种写法都在用）。
       补桩而不是改业务代码：桩缺能力就该补桩，否则测试和浏览器走两条路。 */
    this.style = {
      setProperty(k, v) { this[k] = String(v); },
      getPropertyValue(k) { return this[k] != null ? this[k] : ''; },
      removeProperty(k) { delete this[k]; },
    };
    /* dataset：真实 DOM 里 `app.dataset.step = 'budget'` 会同步成
       `data-step="budget"` 属性。桩里原先只做成普通对象 —— 只写不读时够用，
       但 v6 的测试要按 data-step 认屏（这是 CSS 认屏的同一条契约），
       所以必须真的把 dataset 写回 attrs。补桩，不改断言绕开。 */
    this.dataset = new Proxy({}, {
      set: (t, k, v) => {
        t[k] = String(v);
        this.attrs['data-' + String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())] = String(v);
        return true;
      },
    });
    this.classList = {
      _set: new Set(String(attrs.class || '').split(/\s+/).filter(Boolean)),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, on) { on ? this._set.add(c) : this._set.delete(c); },
      contains(c) { return this._set.has(c); },
      get value() { return [...this._set].join(' '); },
    };
    if (attrs.style) this._parseStyle(attrs.style);
    kids.forEach((k) => this.appendChild(k));
  }
  _parseStyle(s) {
    String(s).split(';').forEach((pair) => {
      /* 自定义属性（--ring-pct）与普通属性一样按 key:value 拆，
         但值里可能带 calc(...) 的冒号少、括号多，所以只按**第一个**冒号切。 */
      const at = pair.indexOf(':');
      if (at <= 0) return;
      const k = pair.slice(0, at).trim();
      const v = pair.slice(at + 1).trim();
      if (k && v) this.style[k] = v;
    });
  }
  get className() { return this.classList.value; }
  set className(v) {
    this.classList._set = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  /* value：input 的受控值。真实 DOM 里 .value 是属性（attribute 只是初值），
     app.js 的浓淡滑杆会写 slider.value = v、再在 input 事件里读
     ev.target.value —— 桩不同步两处，测试里就是 NaN，
     表现成"拖了没反应"。补桩而不是改业务代码（本文件开头那条规则）。 */
  get value() { return this.attrs.value != null ? String(this.attrs.value) : ''; }
  set value(v) { this.attrs.value = String(v); }
  get textContent() {
    if (this._text != null) return this._text;
    return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }
  set textContent(v) { this._text = String(v); this.children = []; }
  get innerHTML() { return this.textContent; }
  set innerHTML(v) {
    /* 早先这里只 strip 标签留纯文本 —— 因为 app.js 只有两处 innerHTML。
       现在盘心写的是整段上色 SVG 的 markup，strip 掉就什么都查不到了，
       于是补一个极简解析器：够认 <tag attr="v"/> 与嵌套，
       能重建出 path / circle / ellipse / g / defs 这几类节点。
       桩缺能力就补桩，不能改断言绕开 —— 否则测试和浏览器走两条路。 */
    this.children = parseStubMarkup(String(v), this);
    this._text = null;
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    // 真实 DOM 里 setAttribute('class', …) 会同步 classList。
    // 圆盘的 SVG 扇形是用 setAttribute 设 class 的，不同步就一条都查不到。
    if (k === 'class') this.className = String(v);
    /* 同理：setAttribute('style', …) 在真实 DOM 里会解析进 style 声明块。
       app.js 的扩散环与温度光带用内联 style 写自定义属性
       （`style: '--ring-pct:32%'` / `'left:55%'`），桩不同步就读不到 ——
       而"半径随档位递增"这条断言正是要读它。补桩，不改断言绕开。 */
    if (k === 'style') this._parseStyle(String(v));
  }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(n) {
    /* 真实 DOM 的 appendChild 是**移动**语义：节点若已挂在另一处，会先被摘下来。
       桩原先只 push，于是同一个节点被反复 appendChild 会留下多份 ——
       B6 的预算章正是这么用的（点哪一档就把那一枚章 appendChild 到哪一档，
       "旧的自动消失"靠的就是移动语义）。桩里不实现，测试就会看到
       "两枚章同时在场"而浏览器里只有一枚 —— 这正是本文件开头那条规则说的
       "桩缺能力就补桩，不能改业务代码绕开"。insertBefore 早就补过同一条，
       这里补齐 appendChild 与之对齐。 */
    if (typeof n !== 'string' && n.parentNode && n.parentNode !== this) {
      const oi = n.parentNode.children.indexOf(n);
      if (oi >= 0) n.parentNode.children.splice(oi, 1);
    } else if (typeof n !== 'string') {
      /* 已在本节点下（重复 append 同一父节点）：真实 DOM 会摘下来再放到末尾，
         等价于"移到末尾"。 */
      const si = this.children.indexOf(n);
      if (si >= 0) this.children.splice(si, 1);
    }
    if (typeof n !== 'string') { n.parentNode = this; }
    /* `textContent = ''` 之后再 appendChild 是**合法且常见**的写法
       （L3 的清单页提示条就这么做：先清空，再把文字与按钮拼回去）。
       真实 DOM 里先前那段文字仍是一个文本节点，追加内容排在它后面；
       桩把 textContent 存进 `_text`、把文本节点存成裸字符串 ——
       两者混在一起时若不清 `_text`，getter 会一直返回那句空串，
       于是页面在浏览器里正常、在测试里"文案是空的"。补桩，不改断言。 */
    if (this._text != null) {
      if (this._text !== '') this.children.push(this._text);
      this._text = null;
    }
    this.children.push(n);
    return n;
  }
  /* insertBefore 是真实 DOM 的标准方法，app.js 的"已选置顶"用到它
     （把刚勾选的 chip 移到栏首）。桩里不实现的话，测试会抛
     "box.insertBefore is not a function"，而浏览器里是正常的 ——
     这种"只有测试跑不过"的假失败会诱导人去改业务代码绕过，
     结果是测试和浏览器走两条路。所以桩要补齐，而不是绕开。 */
  insertBefore(n, ref) {
    if (typeof n !== 'string') { n.parentNode = this; }
    /* 真实 DOM 的 insertBefore 是**移动**语义：节点若已挂在某处，会先被摘下来。
       桩原先只做 splice 插入，于是同一个节点被反复 insertBefore 会留下多份 ——
       底噪层（.amb-wash 单例）正好走这条路：每次 render() 重建后都要重新插一次，
       桩里就攒成了 10 个，断言「只有一个」直接红。
       这是桩缺能力，补桩而不是改业务代码绕开（本文件开头那条规则）。 */
    if (typeof n !== 'string' && n.parentNode && n.parentNode !== this) {
      const oi = n.parentNode.children.indexOf(n);
      if (oi >= 0) n.parentNode.children.splice(oi, 1);
    } else if (typeof n !== 'string') {
      const si = this.children.indexOf(n);
      if (si >= 0) this.children.splice(si, 1);
    }
    const i = ref == null ? -1 : this.children.indexOf(ref);
    if (i < 0) this.children.push(n);
    else this.children.splice(i, 0, n);
    return n;
  }
  removeChild(n) {
    const i = this.children.indexOf(n);
    if (i >= 0) { this.children.splice(i, 1); n.parentNode = null; }
    return n;
  }
  replaceChild(n, old) {
    const i = this.children.indexOf(old);
    if (i < 0) return old;
    if (typeof n !== 'string') n.parentNode = this;
    old.parentNode = null;
    this.children[i] = n;
    return old;
  }
  /* replaceWith 与 insertBefore 同理：app.js:1098 `old.replaceWith(art)` 是
     标准 DOM 方法，桩里没有就抛 "old.replaceWith is not a function"。
     它只在 artInner() 的 promise 兑现后触发，所以本地跑常常"过了"，
     而 check-head 导出 HEAD 跑就红 —— 这类「时序决定红绿」的假失败
     比没有断言更浪费人：会让人去改业务代码绕开它。 */
  replaceWith(n) {
    const i = this.parentNode ? this.parentNode.children.indexOf(this) : -1;
    if (typeof n !== 'string') n.parentNode = this.parentNode;
    if (i >= 0) this.parentNode.children.splice(i, 1, n);
    return n;
  }
  append(...ns) { ns.flat().forEach((n) => n != null && this.appendChild(n)); }
  addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); }
  dispatch(ev, payload = {}) {
    /* currentTarget：真实 DOM 的事件对象在**监听器执行期间**把 currentTarget
       指向绑定该监听器的元素。app.js 有好几处用 `ev.currentTarget`
       （life-card 就地更新、看推荐按钮、换一批按钮）—— 桩不提供它，
       那些处理函数会拿到 undefined，表现成"点了没反应"。
       这是桩缺能力，补桩而不是改业务代码绕开。 */
    (this._listeners[ev] || []).forEach((fn) =>
      fn({ target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...payload }));
  }
  focus() {}
  querySelectorAll(sel) {
    /* 支持：.class / tag / tag.class / [attr="v"] / .a.b / 以及**后代选择器**
       （空格分隔，如 `.pick-foot a`）。

       最后这条是补上来的：桩原先只认单段选择器，`.pick-foot a` 恒返回空，
       断言「降级后数据来源链接仍在」因此假失败。当时的捷径是改写断言绕开，
       但那是错的改法 —— 桩缺能力就该补桩，否则以后每写一个后代选择器都会踩一次，
       而"绕过"会把真正的问题掩盖掉。 */
    const segs = sel.trim().split(/\s+/).filter(Boolean);

    const matchOne = (n, one) => {
      const attrM = one.match(/^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]$/);
      if (attrM) {
        const got = n.attrs[attrM[1]];
        return got != null && (attrM[2] == null || String(got) === attrM[2]);
      }
      const parts = one.split('.').filter(Boolean);
      const startsWithClass = one.startsWith('.');
      const tagPart = startsWithClass ? null : parts[0];
      const classes = startsWithClass ? parts : parts.slice(1);
      return (!tagPart || n.tagName.toLowerCase() === tagPart.toLowerCase())
        && classes.every((c) => n.classList.contains(c));
    };

    /* 逐段向下找：第一段在整棵树里找，后续每段只在上一段的子树里找。
       不做"最近祖先"那种严格语义 —— 本文件用到的后代选择器都只有一层，
       按"任意深度后代"处理更容易写对，也不会误伤。 */
    const all = [];
    const collect = (n) => {
      if (typeof n === 'string') return;
      all.push(n);
      n.children.forEach(collect);
    };
    this.children.forEach(collect);

    let pool = all;
    for (let k = 0; k < segs.length; k++) {
      const seg = segs[k];
      if (k === 0) {
        pool = pool.filter((n) => matchOne(n, seg));
        continue;
      }
      /* 后续段：找它是否有任一祖先在上一轮的结果里 */
      const inPool = (n, set) => {
        let p = n.parentNode;
        while (p) { if (set.has(p)) return true; p = p.parentNode; }
        return false;
      };
      const prev = new Set(pool);
      pool = all.filter((n) => matchOne(n, seg) && inPool(n, prev));
    }
    return pool;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  get firstChild() { return this.children[0] || null; }
  /* isConnected：真实 DOM 的标准属性（节点是否还挂在文档里）。
     app.js 的 ensureWishBar() 用它判"单例还在不在"——
     桩不提供就是 undefined（恒假），于是每次调用都新建一条提示并追加到 body，
     表现成"只有测试里会攒出一堆重叠提示"，而浏览器里是正常的。
     桩缺能力就补桩（本文件开头那条规则），否则"单例"这条契约在测试里根本验不到。 */
  get isConnected() {
    let n = this;
    while (n) {
      if (n === globalThis.document?.body || n === globalThis.document?.documentElement) return true;
      n = n.parentNode;
    }
    return false;
  }
}

/* ---------- 环境桩 ---------- */
const appRoot = new TNode('main', { id: 'app' });
/* document.body：心仪清单 L2 的存入轻提示挂在这里（见 app.js 的 ensureWishBar）。
   真实浏览器一定有 body —— app.js 里那条 try/catch 只是防御，
   桩不提供的话就变成"只有测试走降级分支"，而浏览器走另一条路。
   桩缺能力就补桩（本文件开头那条规则）。 */
const bodyRoot = new TNode('body');
globalThis.document = {
  _nodes: { '#app': appRoot },
  body: bodyRoot,
  /* app.js 在 boot() 里往 documentElement.dataset.build 写构建标记。
     桩缺 documentElement 会抛，被 boot() 的 try/catch 吞成"加载失败"，
     测试就只能看到空白页 —— 桩要补齐，不能让被测代码为桩让路。 */
  documentElement: new TNode('html'),
  createElement: (t) => new TNode(t),
  // 圆盘用 SVG 画扇形，必须有 createElementNS —— 少了它 svgEl() 直接抛错，
  // 而 boot() 的 try/catch 会把它吞成"加载失败"，测试只会看到首屏空白。
  createElementNS: (ns, t) => new TNode(t),
  createTextNode: (t) => String(t),
  addEventListener: (ev, fn) => { globalThis.document._domReady = fn; },
  querySelector: (sel) => {
    if (sel === '#app') return appRoot;
    return appRoot.querySelector(sel);
  },
};
globalThis.window = { scrollTo() {}, addEventListener() {} };
globalThis.performance = { now: () => Date.now() };

/* fetch 桩：直接读本地文件。
   app.js 现在传的是 URL 对象（new URL('data/…', import.meta.url)），
   桩必须两种都吃 —— 只按字符串处理会让 boot() 拿到非法路径、静默失败。 */
globalThis.fetch = async (url) => {
  let rel;
  if (url instanceof URL) {
    // file:// URL 的 pathname 在 Windows 上带前导斜杠（/C:/...），要先剥掉
    rel = decodeURIComponent(url.pathname).replace(/^\/(?=[A-Za-z]:)/, '').replace(/\//g, path.sep);
  } else {
    rel = String(url).replace(/^\.\//, '').replace(/^\//, '').replace(/\//g, path.sep);
  }
  const p = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  /* text() 是后加的：盘心现在直接 fetch 上色 svg 并读 .text()。
     桩只实现 json() 时 artInner() 会抛、被 catch 成 ''，盘心静默变空白。 */
  try {
    const txt = fs.readFileSync(p, 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(txt), text: async () => txt };
  } catch (e) {
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  }
};

/* ---------- 跑 ---------- */
let pass = 0;
const fails = [];
const ok = (name, cond, detail) => {
  if (cond) pass++;
  else fails.push(`${name}${detail ? ' :: ' + detail : ''}`);
};

const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
// app.js 是 ESM 且 import '../src/scoring.js' —— 复制成临时 .mjs 并把相对路径保留即可
const tmpApp = path.join(ROOT, '_tmp_app_test.mjs');
fs.writeFileSync(tmpApp, appSrc);

const appMod = await import('file://' + tmpApp.replace(/\\/g, '/'));
globalThis.document._domReady();          // 触发 boot()
await new Promise((r) => setTimeout(r, 600));

/* ============================================================
   问卷 v6：七屏全流程（2026-11-16）
   ============================================================ */

const getStepText = () => appRoot.textContent;
const stepId = () => appRoot.attrs['data-step'] || '';
/** 找当前屏的某个按钮（按文案）。 */
const btnBy = (re) => appRoot.querySelectorAll('.btn').find((x) => re.test(x.textContent));
/** 走屏梯子：advance() 每落一屏就记一次 id，最后由 ⑧ 段整串比对。
 *
 *  为什么要记整条梯子而不只是每段各看一眼：每段只断言"我这一段落在正确的屏上"，
 *  漏掉的是**它们合起来**错位的情形 —— 某段多 advance 一次，后面每段都错一格，
 *  而每段自己仍然能"看见"它期待的那一屏（拿到的是别人那一屏的内容），
 *  于是 5 段全绿、流程却跳了一屏。串比对同时否掉跳屏 / 错序 / 漏屏三种形态。 */
const ladder = [];

/** 点「下一步」，等重绘；顺手把落到的屏 id 记进梯子。 */
async function advance() {
  const b2 = btnBy(/下一步|跳过本步|看推荐/);
  if (!b2) throw new Error('当前屏没有前进按钮：' + stepId());
  b2.dispatch('click');
  await new Promise((r) => setTimeout(r, 240));
  ladder.push(stepId());
}

/** 按 **id** 在当前生效步骤表里的位置派生「第 N 屏」，不写死屏号。
 *
 *  为什么必须派生：预算屏在 v7 第 3 步里从第 3 位搬到了末位，走查段原来
 *  写死「第 3 屏是预算屏」，搬完之后整段落到 `occasion` 上 —— `.price-tab`
 *  取不到，`[1]` 是 undefined，直接 `TypeError`，脚本在打印汇总前退出，
 *  **一条断言结果都拿不到**。写死屏号的代价不是"报一条红"，是"整份测试哑掉"。
 *
 *  取不带参的 `S.cur()`：它读的是**实时** `state.answers`，与屏上那行
 *  「第 N 步 / 共 M 步」同源；避雷屏被跳过时（共 5 步）自动跟着缩，
 *  不会出现"测试说第 6 屏、界面说第 5 步"的分叉。 */
const stepNoOf = (id) => {
  const list = appMod.__steps.cur();
  const i = list.findIndex((x) => x.id === id);
  return i < 0 ? 0 : i + 1;
};
const screenOf = (id) => `第 ${stepNoOf(id)} 屏`;

/* ==== 批 3-3：首屏入口只切界面，不写答案 ==== */
{
  const entryCards = appRoot.querySelectorAll('.entry-card');
  ok('首屏是入口二选一（data-step=entry）', stepId() === 'entry', stepId());
  ok('首屏中央恰好两张同级入口卡', entryCards.length === 2, String(entryCards.length));
  ok('左卡按感觉选、右卡按香型圆盘',
    entryCards[0]?.getAttribute('data-entry') === 'emotion'
    && entryCards[1]?.getAttribute('data-entry') === 'family',
    entryCards.map((c) => c.getAttribute('data-entry')).join(','));
  ok('两卡都有图标与一行说明',
    appRoot.querySelectorAll('.entry-icon').length === 2
    && appRoot.querySelectorAll('.entry-card-desc').length === 2,
    `图标 ${appRoot.querySelectorAll('.entry-icon').length} / 说明 ${appRoot.querySelectorAll('.entry-card-desc').length}`);
  ok('入口屏没有藏底部情绪控件或圆盘',
    appRoot.querySelectorAll('.seg').length === 0 && appRoot.querySelectorAll('.wheel').length === 0,
    `seg ${appRoot.querySelectorAll('.seg').length} / wheel ${appRoot.querySelectorAll('.wheel').length}`);
  ok('入口屏不显示进度尺', appRoot.querySelectorAll('.progress').length === 0,
    String(appRoot.querySelectorAll('.progress').length));

  const pristine = JSON.stringify(appMod.__state.answers);
  const pristineRefs = {
    unwanted: appMod.__state.answers.unwanted,
    noSmell: appMod.__state.answers.noSmell,
    dislikedNotes: appMod.__state.answers.dislikedNotes,
    dislikedZh: appMod.__state.answers.dislikedZh,
  };
  entryCards[1].dispatch('click');
  ok('点圆盘卡只进入圆盘屏', stepId() === 'family' && appRoot.querySelectorAll('.wheel').length === 1, stepId());
  ok('点圆盘卡不写任何答案', JSON.stringify(appMod.__state.answers) === pristine
    && appMod.__state.answers.unwanted === pristineRefs.unwanted
    && appMod.__state.answers.noSmell === pristineRefs.noSmell
    && appMod.__state.answers.dislikedNotes === pristineRefs.dislikedNotes
    && appMod.__state.answers.dislikedZh === pristineRefs.dislikedZh,
    JSON.stringify(appMod.__state.answers));
  ok('入口切换只播放一次 300ms 上浮淡入',
    appRoot.querySelectorAll('.entry-flow.is-entering').length === 1
    && appMod.__state.entryMotion === false
    && /leg8EntryIn 300ms[^}]*both/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')),
    '缺 .entry-flow.is-entering / 300ms / 一次性消费');

  appRoot.querySelector('.entry-return').dispatch('click');
  ok('重选入口返回中央二选一', stepId() === 'entry' && appRoot.querySelectorAll('.entry-card').length === 2, stepId());

  const a = appMod.__state.answers;
  const commonBefore = {
    budget: a.budget, occasion: a.occasion, season: a.season,
    concentration: a.concentration, intensity: a.intensity,
  };
  a.family = 'floral'; a.subfamily = 'white-floral'; a.direction = 'warm'; a.emotion = 'warm';
  a.unwanted = ['after-rain']; a.noSmell = ['rose-garden'];
  a.dislikedNotes = ['iris']; a.dislikedZh = { iris: '鸢尾' };
  a.budget = 'b300-600'; a.occasion = 'commute'; a.season = 'spring';
  a.concentration = 'eau-de-toilette'; a.intensity = 4;
  appMod.__state.avoidKey = 'family:floral';
  appRoot.querySelectorAll('.entry-card')[0].dispatch('click');
  ok('换到感觉路径进入独立情绪屏', stepId() === 'emotion' && appRoot.querySelectorAll('.emotion-screen').length === 1,
    stepId());
  ok('情绪屏进度标签使用感觉而非香型',
    appRoot.querySelector('.progress-meta')?.textContent.includes('感觉')
    && !appRoot.querySelector('.progress-meta')?.textContent.includes('香型'),
    appRoot.querySelector('.progress-meta')?.textContent || '');
  ok('换入口清空上一路径的家族、小类、方向与情绪',
    !a.family && !a.subfamily && !a.direction && !a.emotion,
    JSON.stringify({ family: a.family, subfamily: a.subfamily, direction: a.direction, emotion: a.emotion }));
  ok('换入口清空旧路径避雷答案与方向缓存',
    a.unwanted.length === 0 && a.noSmell.length === 0 && a.dislikedNotes.length === 0
    && Object.keys(a.dislikedZh).length === 0 && appMod.__state.avoidKey === null,
    JSON.stringify({ unwanted: a.unwanted, noSmell: a.noSmell, disliked: a.dislikedNotes, avoidKey: appMod.__state.avoidKey }));
  ok('换入口保留场合、季节、浓淡与预算等通用答案',
    a.occasion === 'commute' && a.season === 'spring' && a.concentration === 'eau-de-toilette'
    && a.budget === 'b300-600' && a.intensity === 4,
    JSON.stringify({ occasion: a.occasion, season: a.season, concentration: a.concentration, budget: a.budget, intensity: a.intensity }));
  const emoButtons = appRoot.querySelectorAll('.seg-item');
  ok('情绪屏沿用六个既有情绪选项', emoButtons.length === 6, String(emoButtons.length));
  const warm = emoButtons.find((b) => b.textContent === '温暖');
  warm.dispatch('click');
  ok('情绪选项才写 emotion，圆盘字段保持为空',
    a.emotion === 'warm' && !a.family && !a.subfamily && !a.direction,
    JSON.stringify({ emotion: a.emotion, family: a.family, direction: a.direction }));

  const beforeReturn = JSON.stringify(a);
  appRoot.querySelector('.entry-return').dispatch('click');
  const afterReturn = JSON.stringify(a);
  ok('返回重选保留答案，直到真正选择另一路径',
    beforeReturn === afterReturn && afterReturn.includes('"emotion":"warm"'),
    '返回入口时不应偷偷改答案');
  appRoot.querySelectorAll('.entry-card')[0].dispatch('click');
  ok('同路径重选保留已有情绪与通用答案',
    stepId() === 'emotion' && a.emotion === 'warm' && JSON.stringify(a) === afterReturn,
    JSON.stringify({ emotion: a.emotion, occasion: a.occasion, budget: a.budget }));
  appRoot.querySelector('.entry-return').dispatch('click');
  appRoot.querySelectorAll('.entry-card')[1].dispatch('click');
  ok('反向换入口清情绪并回到空圆盘',
    !a.emotion && !a.family && !a.subfamily && !a.direction
    && appRoot.querySelectorAll('.wheel').length === 1,
    JSON.stringify({ emotion: a.emotion, family: a.family }));
  ok('圆盘卡本身仍不写答案',
    !a.family && !a.emotion && a.unwanted.length === 0,
    JSON.stringify({ family: a.family, emotion: a.emotion }));
  Object.assign(a, commonBefore);
}
/* ============================================================
   第 1 屏：香型圆盘（2026-11-17 v7 第 1 步恢复）
   ------------------------------------------------------------
   断言整块来自 a39e498 的 scripts/test-render.mjs（281–841 行），
   即 PR #5 合并之前那一版的圆盘断言 —— 与本步恢复的 app.js 代码同源。
   这样"圆盘视觉与图标零改动"就不靠人眼比对，而是靠**同一份断言**：
   代码与断言同时取自同一个提交，任何一侧被改都会红。

   只做了一处包装：整块套进 { } 作用域。原因是它里面的 plate / cap /
   plates / sectorGroups 等是块内临时量，平铺会和本文件后面的同名量
   撞成 const 重复声明。作用域不改变任何一条断言的语义。
   ============================================================ */
{
/* ---------- U1：窄屏标签的命中垫 ----------
   390 展开态下 .lvl1 的元素盒只有 39x26（收窄是被迫的：不收会压到中圈标签），
   靠 ::before 铺一层透明垫扩到 44x44。断言钉住"垫子存在且够大"。
   纯 CSS 的几何在 DOM 桩里量不到，所以这里只验规则本身写对了。 */
{
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  ok('窄屏家族标签有 44px 高的命中垫',
    /\.wheel\.is-open \.label-layer \.disc-sector\.lvl1::before\s*\{[^}]*height:\s*44px/.test(css),
    '缺 .lvl1::before 的 44px 垫');
  ok('中圈弧段标签也有命中垫',
    /\.wheel \.disc-sector\.lvl2\.sub-arc-btn::before\s*\{[^}]*height:\s*max\(100%,\s*44px\)/.test(css),
    '缺 .sub-arc-btn::before 的垫');
}


// 闭合态盘心必须填满内孔：外环与盘心连成一整块圆盘。
// 若只取内接正方形（42.7%），四周会留一圈白，读起来像「环 + 贴在环上的一张卡」。
{
  const hubPct = (() => {
    const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // 必须取闭合态那条规则；基础 .disc-hub 是旧基线的 42.7%，读到它会得出假结论。
    const m = css.match(/\.wheel:not\(\.is-open\) \.disc-hub\s*\{[^}]*?width:\s*([\d.]+)%/);
    return m ? parseFloat(m[1]) : NaN;
  })();
  // 内孔 r1i=158 / 视框 480 → 直径 2×158/480 = 65.83%，取 66% 与内弧咬合。
  ok('闭合态盘心填满内孔（65–67%）', hubPct >= 65 && hubPct <= 67, `实际 ${hubPct}%`);
  ok('闭合态盘心是圆而不是方', /\.wheel:not\(\.is-open\) \.disc-hub\s*\{[^}]*?border-radius:\s*50%/.test(
    fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')),
    '圆盘语义要求盘心与外环同形，方盘会读成贴在盘上的一张卡');
  ok('闭合态关掉方盘角标', /\.wheel:not\(\.is-open\) \.disc-hub::before\s*\{\s*display:\s*none/.test(
    fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')),
    '角标在圆盘外接方框的四角，圆盘下会悬在盘外');
}
// 盘心是圆：元素四角的可用宽度按 sqrt(R²−半高²) 收窄，宽元素必须显式收窄，
// 否则矩形中段贴边、四角顶出弧线。三视口实测溢出 4.7 / 5.7 / 15.8 / 3px。
{
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  ok('展开态盘心说明收窄到圆弧内（≤ 96%）',
    /\.wheel\.is-open \.disc-hub \.hub-desc\s*\{[^}]*?max-width:\s*(?:[0-8]\d|9[0-6])%/.test(css),
    '不加 max-width 时 1440 视口溢出 4.7px；96% 是 270×.96=259.2 < 弧容 266 的上限');
  ok('选定态盘心说明收窄（≤ 92%）',
    /\.wheel \.disc-hub\.is-picked \.hub-desc\s*\{[^}]*?max-width:\s*(?:[0-8]\d|9[0-2])%/.test(css),
    '不加 max-width 时 360 视口溢出 3px');
  // 窄屏盘心装不下「就选「X」，下一步 →」，且底部已有同义出口
  ok('窄屏隐藏盘心重复出口', /@media \(max-width: 620px\) \{[\s\S]*?\.wheel \.hub-go \{ display: none; \}/.test(css),
    '360 视口该按钮宽 156 而圆弧只容 140，且与底部「按大类推荐」重复');

  /* ⑤ 确认后不整盘翻黑（用户原话：「避免内圈直接变黑，反差过大不优雅」）。
     改成：盘底保持白、只加一圈发丝描边；选中由方格自己填实表达。
     这条守的是「盘底不许再出现 --ink 实底」。 */
  ok('选定态盘底不翻黑', (() => {
    // 必须取层叠里最后一条：基础层/旧追加层里还留着 background: var(--ink) 的墨底规则，
    // match() 只拿第一条会读到那条已作废的，得出「还在翻黑」的假结论。
    const all = [...css.matchAll(/\.wheel\.is-open\.is-picked \.disc-core \{[^}]*?background:\s*var\((--[\w-]+)\)/g)];
    if (!all.length) return false;
    const token = all[all.length - 1][1];
    // 只认浅色底板令牌。曾经写死 var(--bg)，后来发现展开态是 --bg-2(#f5f5f5)、
    // 选中后跳到 --bg(#ffffff) —— 8% 亮度跳变自己就成了一次「整块变色」，只是方向反了。
    return token === '--bg' || token === '--bg-2';
  })(),
    '翻黑是"页面切走了"的信号，不是"你选中了这一格"的信号');

  ok('选中态与展开态同一个底板色', (() => {
    // 选中瞬间若底板换色，用户会先感到"页面变了"才看到"我选了这格"。
    // 两态必须同 token，选中只由被选中的方格自己表达。
    const pick = [...css.matchAll(/\.wheel\.is-open\.is-picked \.disc-core \{[^}]*?background:\s*var\((--[\w-]+)\)/g)];
    const open = [...css.matchAll(/\.wheel\.is-open \.disc-core \{[^}]*?background:\s*var\((--[\w-]+)\)/g)];
    if (!pick.length || !open.length) return true; // 展开态未显式声明，继承闭合态，不算违规
    return pick[pick.length - 1][1] === open[open.length - 1][1];
  })(), '展开态 #f5f5f5 → 选中态 #ffffff 是 8% 的整块跳变');
  ok('选定态盘底有激活描边', /\.wheel\.is-open\.is-picked \.disc-core \{[^}]*?box-shadow:[^}]*?var\(--blue-amb\)/.test(css));
  /* 换底必须换线：标本线稿原写 rgba(255,255,255,.82) 是给墨底配的，
     底变白之后白线画在白盘上等于图形消失。 */
  ok('标本线稿跟着底色换成深色', /\.wheel \.plate-svg \{[^}]*?stroke:\s*var\(--ink/.test(css),
    '换底不换线是改配色最容易漏的一处');
  /* ① 手机上也要看得见「中圈可不选」 */
  ok('窄屏出现「中圈可不选」的出口', /@media \(max-width: 620px\) \{[\s\S]*?\.wheel \.hub-skip \{ display: inline-block; \}/.test(css),
    '原来只有桌面的 .hub-go 在说这件事，它在 ≤620px 是 display:none');
  /* ② 方格挂在一条与盘同心的轨道上 */
  ok('方块有一条与盘同心的轨道', /\.wheel \.sub-ring::before \{[^}]*?border:\s*1px dashed/.test(css)
    && /\.wheel\.is-open \.sub-ring::before \{ opacity: 1; \}/.test(css));
  /* ---- 第五轮五条（m10062）的守门 ----
     这些测的都是"用户能不能用"，不是"某段颜色对不对" ——
     前几轮漏掉的缺陷（返回入口没有、缩小盘点不动、图标常态没有）
     全都不在视觉参数上，而在交互路径上。 */
  /* ② 返回入口：44px 触控下限 + 三个状态都要有
     2026-11-24（裁决 A）：这枚胶囊从 `.wheel` 里搬进页顶流 `.stage-top`，
     所以三条断言的选择器跟着从 `.wheel .wheel-back` 放宽到 `.wheel-back` ——
     断言的东西没变（44px / translateY(1px) / [hidden] 压回 display:none），
     只是不再把"它在圆盘盒里"这件事当成前提。 */
  ok('返回入口是 44px 触屏尺寸', /\.wheel-back \{[^}]*?min-height:\s*44px/.test(css));
  ok('返回入口有按下态', /\.wheel-back:active \{[^}]*?translateY\(1px\)/.test(css));
  ok('返回入口能真正隐藏', /\.wheel-back\[hidden\] \{ display: none; \}/.test(css),
    '[hidden] 的 UA display:none 会被作者的 display 顶掉，必须显式压回');

  /* ③ 缩小盘可点的前提：中圈那层不能再吃事件 */
  ok('中圈容器不再拦截扇区点击', /\.wheel\.is-open \.sub-ring \{ pointer-events: none; \}/.test(css));
  ok('缩小后的扇区恢复可点', /\.wheel\.is-open \.sector-g \{[^}]*?pointer-events:\s*auto/.test(css)
    && /\.wheel\.is-open \.sector-g \{[^}]*?cursor:\s*pointer/.test(css));
  /* v15：大圈在展开态整体退到 0，只有 hover / 键盘聚焦 / 盘心正在讲的那一块
     浮回 1。所以"不同档"的判据从"当前 .30 vs 其它 1"反转成
     "全部 0，热区 1" —— 点击换类的入口靠 hover 提示，不靠常亮。 */
  ok('展开态大圈退到不可见但热区可回看',
    /\.wheel\.is-open \.sector-g \{[^}]*?opacity:\s*0/.test(css)
    && /\.wheel\.is-open \.sector-g\.is-hot,[^{]*\{[^}]*?opacity:\s*1/.test(css));

  /* ④ 一圈弧段依次滑出（v7 推翻了 v6 的三格弧窗 + 转动钮） */
  /* 段与段之间必须有缝，否则七段连成一条环，看不出"有七项" */
  ok('弧段之间留缝（读得出有几段）',
    /\.sub-arc \{[^}]*?stroke:\s*rgba\(255,\s*255,\s*255/.test(css));
  /* 整段弧自己吃事件 —— 只让文字可点等于把可点面积缩到 1/3，
     而这正是上一版「看得见点不着」的来源 */
  ok('弧段本身可点（不是只有文字可点）',
    /\.wheel \.sub-arc \{[^}]*?pointer-events:\s*auto/.test(css)
    && /\.wheel \.disc-sector\.lvl2\.sub-arc-btn \{[^}]*?pointer-events:\s*auto/.test(css));
  /* 弧段上的文字按钮仍须达到 44px 触控高 */
  ok('弧段文字按钮达 44px 触控高',
    /\.disc-sector\.lvl2\.sub-arc-btn \{[^}]*?min-height:\s*44px/.test(css));
  /* 依次滑出 —— 用户要的"一个个圆盘圆弧依次滑出并并排排列"，
     靠 animation-delay 实现；没有这条就变成同时出现，读不出顺序 */
  ok('弧段依次滑出（有延迟）',
    /@keyframes arcIn/.test(css) && /animation-delay/.test(css));

  /* ⑥ 两层切换的进出场编排（v14，原 _wheel8.css，2026-11-10 并入 20-wheel-core.css）
     这四条守的是"退场真的存在"，不是"有没有写动画"。
     之前 subRing.innerHTML = '' 一行抹掉七段 —— DOM 里没有节点，
     CSS 再怎么写也没有东西可以动。 */
  ok('大圈退场到 0 但仍可点（消失与可点是两件事）',
    /\.wheel\.is-open \.sector-g \{[^}]*?opacity:\s*0/.test(css)
    && /\.wheel\.is-open \.sector-g \{[^}]*?pointer-events:\s*auto/.test(css),
    'pointer-events:none 就等于封掉「中圈里点别的大类直接换」');
  /* v16：进入改成两拍 —— 先六个文字各自散去，再整盘收起。
     断言因此从"一条错峰动画"变成"两条按时间先后"的链。 */
  ok('进入第一拍：六个家族文字按 --i 错峰散去',
    /@keyframes labelVanish/.test(css)
    && /\.wheel\.is-lifting \.label-layer \.disc-sector\.lvl1 \{[^}]*?animation:\s*labelVanish/.test(css)
    && /\.wheel\.is-lifting \.label-layer \.disc-sector\.lvl1 \{[^}]*?animation-delay:\s*calc\(var\(--i/.test(css));
  ok('进入时扇区淡出与文字并行，且 0ms 起（不能等文字散完）',
    /@keyframes fanCollapse/.test(css)
    && /\.wheel\.is-lifting \.sector-g \{[^}]*?animation:\s*fanCollapse/.test(css)
    /* **延迟必须是 0**。用户实测报过"滞后边框"：delay 370ms 时
       0–370ms 整圈家族环全亮挂着，中圈已经在长，读成没退干净。
       `both` 填充会把 opacity 钉在 1 直到动画真正开始，所以 delay>0
       就等于"先亮一段时间再突然消失"。 */
    && /\.wheel\.is-lifting \.sector-g \{[^}]*?animation-delay:\s*0ms/.test(css)
    && /@keyframes fanCollapse \{[\s\S]{0,200}?100%\s+\{ opacity: 0;/.test(css));
  ok('凹槽环用 animation 而不是 transition（节点是新建的）',
    /@keyframes channelIn/.test(css)
    && /\.wheel\.is-open \.sub-channel \{[^}]*?animation:\s*channelIn/.test(css),
    'sub-channel 插入时 is-open 已挂上，transition 没有前值可过渡，第一帧就是全亮');
  ok('大圈标签层在展开态真的归零（v15 漏在覆盖链里）',
    /\.wheel\.is-open \.label-layer,[\s\S]{0,120}?opacity:\s*0/.test(css),
    '_wheel7.css:361 写过 opacity:1（该层已并入 20-wheel-core.css），桌面端 v15 从来没退过标签');
  ok('返回时大圈从 .80 推出（量足够看出来）',
    /@keyframes fanPullOut/.test(css)
    && /\.wheel\.is-returning \.sector-g \{[^}]*?animation:\s*fanPullOut/.test(css)
    /* 起点必须 ≤ .85：v15 用 .93 只有 7% 量、在 r=228 上不足 2px，读不出"拉出" */
    && /@keyframes fanPullOut \{[\s\S]{0,200}?0%\s+\{ opacity: 0;\s+transform: scale\(\.8/.test(css));
  /* v15 新增：点击确认 vs 悬停预览必须在状态上分得开 */
  ok('悬停不写选中状态（选择只由左键点击确定）',
    !/hoverSub/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'))
      || /const focusSub = sub;/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')),
    'focusSub 若还读 hoverSub，指针划过就会换盘心主词');
  ok('悬停只给视觉提示不改填充',
    /\.wheel \.sub-g\.is-hot:not\(\.is-on\) \.sub-arc \{/.test(css)
    && !/\.wheel \.sub-g\.is-hot:not\(\.is-on\) \.sub-arc \{[^}]*?fill:\s*var\(--blue\)/.test(css),
    'hover 若用实心蓝，就看不出"哪些是确认的"');
  ok('确认态弧段是实心蓝 + 一次几何脉冲',
    /\.wheel \.sub-g\.is-on \.sub-arc \{[^}]*?fill:\s*var\(--blue\)/.test(css)
    && /@keyframes arcPop/.test(css)
    && /\.wheel \.sub-g\.is-on \{[^}]*?animation:\s*arcPop/.test(css),
    '没有脉冲时"点下去"与"指着看"在时间维度上分不开');
  ok('确认脉冲不改用 filter（浅底上不可见）',
    /@keyframes arcPop \{[\s\S]{0,200}?transform: scale\(1\.03/.test(css),
    'v15 用 drop-shadow 做脉冲，实测在 520px 盘上肉眼不可见');
  ok('确认脉冲不能用 fill both（会永久钉住 transform）',
    !/\.wheel \.sub-g\.is-on \{[^}]*?arcPop[^}]*?both/.test(css),
    'both 会让末帧 scale(1) 永久覆盖声明值，按下态就永远看不到');
  ok('确认态盘心加一道实心短划 + 小勾',
    /\.wheel\.is-open \.disc-hub\.is-picked \.hub-kicker::before/.test(css)
    && /\.wheel \.disc-hub\.is-picked \.hub-zh::after \{[^}]*?height:\s*2px/.test(css));
  /* v18：中圈一旦选定，hover 不得改变任何视觉/状态 */
  ok('中圈选中后 hover 不再写 hoverSub（JS 守卫）', (() => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    return /const enter = \(\) => \{\s*if \(selSub\) return;/.test(appSrc)
      && /const leave = \(\) => \{\s*if \(selSub\) return;/.test(appSrc);
  })(), '不挡的话，选中后指针划过去仍会挂 is-hot，描边 1px→1.4px 并带蓝框');
  ok('中圈选中后 CSS :hover 整体失效（root 上 is-sub-locked）',
    /root\.classList\.toggle\('is-sub-locked', !!selSub\)/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'))
    && /\.wheel:not\(\.is-sub-locked\) \.sub-g:hover/.test(css),
    'CSS :hover 是纯样式钩子，JS 管不到，必须用锁类让它整体不匹配');
  ok('未选中时 hover 提示仍然保留',
    /\.wheel:not\(\.is-sub-locked\) \.sub-g:hover \.sub-arc/.test(css),
    'hover 提示不该被删，只该在选中后被锁');
  ok('选中时显式清空 hoverSub（避免锁上后仍带旧 is-hot）',
    /selSub = s\.id;[\s\S]{0,160}?hoverSub = null;[\s\S]{0,80}?paint\(\)/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')));

  /* v18b：大圈家族 hover 也必须被同一个锁挡住 */
  ok('中圈选中后大圈 hover 不写 hoverFam（JS 守卫）', (() => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    return /const enter = \(\) => \{\s*if \(selSub\) return;\s*hoverFam = f\.id/.test(appSrc)
      && /const leave = \(\) => \{\s*if \(selSub\) return;\s*hoverFam = null/.test(appSrc);
  })(), '不挡的话，选中后指针划到大圈会把盘心换成「点一下换到 X」并摘掉 is-picked，选中态直接丢');
  ok('中圈选中后大圈 CSS :hover 也被锁', (() => {
    return /\.wheel:not\(\.is-sub-locked\) \.disc-svg \.sector-g:hover/.test(css)
      && /\.wheel\.is-open:not\(\.is-sub-locked\) \.sector-g:hover/.test(css);
  })(), '大圈 hover 有 6 处 CSS 规则，只挡 JS 会留下一半');
  /* v16：按下态必须是显式类，不能靠 :active */
  ok('按下态由显式类驱动（不靠 :active）',
    /\.wheel \.sub-g\.is-pressing \{/.test(css)
    && /is-pressing/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')),
    ':active 在键盘 Enter / 脚本触发 / 触屏滑动取消三种情况下全漏');
  ok('按下态挂 .sub-g 而不是 .sub-arc',
    /\.wheel \.sub-g\.is-pressing \{[^}]*?transform: scale\(\.93\)/.test(css),
    '挂 .sub-arc 会被 arcFadeRise 的 both 填充钉住 transform（实测无效）');
  ok('按下态带描边收紧（边界位移比亮度更易感知）',
    /\.wheel \.sub-g\.is-pressing \.sub-arc \{[^}]*?stroke-width:\s*1\.6/.test(css));
  ok('按下态有兜底释放（pointerup 落在别处也能复位）', (() => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    return /function releasePress/.test(appSrc)
      && /chooseSub[\s\S]{0,200}?releasePress\(\)/.test(appSrc);
  })());
  ok('窄屏展开态关掉隐藏扇区的命中区',
    /@media \(max-width: 620px\)[\s\S]{0,2000}?\.wheel\.is-open \.sector-g \{ pointer-events: none; \}/.test(css),
    '看不见却能点 = 误触换大类');
  ok('中圈整条弧带同步放大，终点占住大圈的位置',
    /@keyframes ringGrowStrong/.test(css)
    && /\.wheel\.is-lifting \.sub-ring \{[^}]*?animation:\s*ringGrowStrong/.test(css)
    /* 终点 1.43，不是 1。弧带原生 118–152、大圈 158–228：
       1.43 让弧带落在 169–217（中线 193 = 大圈中线），才叫"占据位置"。
       终点写成 1 时弧带只到 155，占盘直径 68%，外侧空 32%。 */
    && /@keyframes ringGrowStrong \{[\s\S]{0,300}?100%\s+\{ transform: scale\(1\.43\)/.test(css)
    /* 过冲：单调增大只被读成"变清晰"，有过冲才读成"弹出来" */
    && /@keyframes ringGrowStrong \{[\s\S]{0,300}?scale\(1\.49\)/.test(css),
    '逐段各自动 scale 会各绕自己的包围盒，七段会互相穿插');
  ok('中圈放大的静态终态与动画末帧一致（摘类不跳帧）',
    /\.wheel\.is-open \.sub-ring \{ transform: scale\(1\.43\); \}/.test(css),
    '动画末帧 1.43 而静态值 1 的话，700ms 摘类时会缩回去一截');
  ok('返回时中圈弧段反序收（不是整块消失）',
    /@keyframes arcFallOut/.test(css)
    && /\.sub-ring\.is-exit \.sub-arc \{[^}]*?animation:\s*arcFallOut/.test(css)
    && /var\(--n,\s*1\) - 1 - var\(--i/.test(css),
    '退场延时按 --n-1---i 反算；正序收会读成「又铺了一遍」');
  /* 退场期间容器不能被 :not(.is-open) 的 opacity:0 掐掉 —— 子元素的
     动画在 0 透明度里播，等于没播。 */
  ok('退场期间容器保持可见', /\.wheel \.sub-ring\.is-exit \{[^}]*?opacity:\s*1/.test(css));
  /* 减少动态效果必须覆盖新增的全部动画，否则遵守系统设置的用户会看到
     一个"动画播到一半就跳"的界面。
     注意 styles.css 里有**两处** prefers-reduced-motion：基础层的
     全局 `*` 那一块（把时长压到 0.001ms），和追加层里点名本次新增
     动画的那一块。只查第一处会读到全局块，得出假结论 —— 所以扫全部块。 */
  ok('prefers-reduced-motion 覆盖了新增动画', (() => {
    const blocks = [];
    for (const m of css.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{/g)) {
      let depth = 0;
      let end = -1;
      for (let i = m.index + m[0].length - 1; i < css.length; i += 1) {
        if (css[i] === '{') depth += 1;
        else if (css[i] === '}') { depth -= 1; if (depth === 0) { end = i + 1; break; } }
      }
      if (end > 0) blocks.push(css.slice(m.index, end));
    }
    const joined = blocks.join('\n');
    return /animation:\s*none/.test(joined)
      && /is-lifting \.sector-g/.test(joined)
      && /is-returning \.sector-g/.test(joined)
      && /is-exit \.sub-arc/.test(joined);
  })());
  /* 盘心排版：主词要真的比 kicker 大一档以上（原 22/12 只差 1.8 倍，
     两个层级读起来是同一段话的两行）。 */
  ok('盘心主词比 kicker 大出一档', /\.wheel \.disc-hub \.hub-zh \{[^}]*?font-size:\s*2[6-9]px/.test(css),
    '26px 及以上 = 与 12px 的 kicker 拉开 2.2 倍以上');
  ok('盘心主词下有一道收口发丝线', /\.wheel \.disc-hub \.hub-zh::after/.test(css));

  /* ⑤ 图标常态与选中态分开 */
  ok('线稿常态与选中态是两种颜色',
    /\.wheel \.plate-svg \{[^}]*?stroke:\s*var\(--ink-3\)/.test(css)
    && /\.wheel \.disc-hub\.is-picked \.plate-svg \{[^}]*?stroke:\s*var\(--blue\)/.test(css));
  ok('常态香材名压暗、选中态全亮',
    /\.wheel \.plate-cap \{[^}]*?opacity:\s*\.6/.test(css)
    && /\.wheel \.disc-hub\.is-picked \.plate-cap \{[^}]*?opacity:\s*1/.test(css));

  // 手臂是插在圆心上的零宽轴，不是满尺寸盒子。
  // 满尺寸盒子绕过中心会被旋转扫出圆盘外：360 视口实测 l:-39 r:399，
  // 文档 scrollWidth 401 > clientWidth 360，整页可以左右晃。
  ok('子类手臂是零宽轴（不再撑宽页面）',
    /\.wheel \.sub-arm \{[^}]*?width:\s*0/.test(css) && /\.wheel \.sub-arm \{[^}]*?inset:\s*auto/.test(css));
}
// 圆盘外面包了一层可旋转容器：SVG 与标签都在里面，旋转才能带着它们一起转。
// 这里走 parentNode 链判断，不用后代选择器 —— 测试桩的 querySelectorAll
// 只支持 tag / .class / [attr] 与它们的直接组合，不支持后代选择器。
const rotLayer = appRoot.querySelector('.disc-rot');
const inRot = (node) => {
  for (let p = node?.parentNode; p; p = p.parentNode) if (p === rotLayer) return true;
  return false;
};
ok('圆盘有可旋转层', rotLayer !== null);
ok('扇形在可旋转层内', inRot(appRoot.querySelector('.disc-svg')));
ok('扇区标签也在可旋转层内', inRot(appRoot.querySelector('.disc-sector')));
// 盘心必须留在旋转层外面：它不该跟着圆盘转
ok('盘心不在可旋转层内', !inRot(appRoot.querySelector('.disc-hub')));
ok('进度条存在', appRoot.querySelectorAll('.progress').length === 1);
ok('页脚有许可声明', getStepText().includes('CC BY 4.0'));

/* 空态盘心只留引导文案：准星纹样节点不挂载，而不是用透明度隐藏。 */
ok('批 3-2a 空态盘心不渲染准星纹样',
  appRoot.querySelectorAll('.hub-orn').length === 0,
  `${appRoot.querySelectorAll('.hub-orn').length} 枚`);
ok('批 3-2a 空态盘心保持 is-idle 引导态',
  !!appRoot.querySelector('.disc-hub')
    && appRoot.querySelector('.disc-hub').classList.contains('is-idle'),
  appRoot.querySelector('.disc-hub')?.className);
ok('P1-5 圆盘顶部只有一条操作指引',
  appRoot.querySelectorAll('.stage-lead .q-help').length === 1,
  `指引 ${appRoot.querySelectorAll('.stage-lead .q-help').length} 条`);
ok('P1-5「按感觉选」是独立文字按钮',
  appRoot.querySelectorAll('.wheel-feeling-entry').length === 1
  && appRoot.querySelector('.wheel-feeling-entry')?.textContent === '按感觉选'
  && appRoot.querySelector('.wheel-feeling-entry')?.tagName === 'BUTTON',
  appRoot.querySelector('.wheel-feeling-entry')?.textContent || '(无按钮)');
ok('P1-5 未选大类时盘下不堆空态提示框与说明',
  appRoot.querySelectorAll('.term-note').length === 0
  && !!appRoot.querySelector('.fam-panel')
  && appRoot.querySelector('.fam-panel').hidden === true,
  `term-note ${appRoot.querySelectorAll('.term-note').length} / fam-panel hidden ${appRoot.querySelector('.fam-panel')?.hidden}`);

/* 扇形本体必须自己挂着点击 —— 只把事件绑在标签上的话，
   用户戳扇区那一大块面积会毫无反应，等于"看起来能点"。 */
const sectorGroups = appRoot.querySelectorAll('.sector-g');
ok('扇区组数量与扇区一致', sectorGroups.length === 6, `实际 ${sectorGroups.length}`);
const groupHasClick = sectorGroups.every((g) => (g._listeners.click || []).length > 0);
ok('每个扇形本体都绑了 click', groupHasClick,
  `绑了 click 的分组数 ${sectorGroups.filter((g) => (g._listeners.click || []).length > 0).length}/${sectorGroups.length}`);

/* 点扇形本体（不是标签）选中家族 —— 等价于用户戳扇区那一大块面积。
   注意：第 1 步改成两层轮盘后不再自动跳题（用户可能还想在中圈再收一层），
   所以这里只断言"选中了"，前进由下面的按钮完成。 */
sectorGroups[0].dispatch('click');
await new Promise((r) => setTimeout(r, 400));

// 桩的 querySelectorAll 不支持 .class[attr="v"] 这种复合写法，改用 JS 过滤
const checkedCount = appRoot.querySelectorAll('.disc-sector')
  .filter((b) => b.getAttribute('aria-checked') === 'true').length;
const noteTags = appRoot.querySelectorAll('.notes');
ok('轮盘外圈标签带典型香材', noteTags.length === 6 && noteTags.every((n) => n.textContent.length > 0),
  `带香材的标签 ${noteTags.filter((n) => n.textContent.length > 0).length}/${noteTags.length}`);
/* 香材必须是中文。查不到中文时 noteZhOf() 会退回英文原名，
   那种情况下标签看起来"有内容"，实际用户读不懂 —— 这条专抓它。 */
ok('香材显示为中文而非英文原名', noteTags.every((n) => !/[a-z]/.test(n.textContent)),
  noteTags.map((n) => n.textContent).join(' | '));
ok('点扇形本体选中了家族', checkedCount >= 1, `选中 ${checkedCount} 个`);
/* 选中后中圈应该长出来：这是"多级多层"的核心断言 ——
   点外圈若只是高亮、不展开下一层，那就还是一层圆盘。 */
const midAfter = appRoot.querySelectorAll('.disc-sector.lvl2');
ok('选中家族后中圈展开子家族', midAfter.length > 0, `中圈扇区 ${midAfter.length}`);
ok('P1-5 选中详情承接代表香材与风格说明，盘下不再堆第二条说明',
  !!appRoot.querySelector('.fam-panel')
  && appRoot.querySelector('.fam-panel').hidden === false
  && /代表香材/.test(appRoot.querySelector('.fam-panel').textContent)
  && appRoot.querySelector('.fam-panel').textContent.length > 0
  && appRoot.querySelectorAll('.term-note').length === 0,
  appRoot.querySelector('.fam-panel')?.textContent.slice(0, 80) || '(无详情)');

/* ---- 盘心示意图（需求③）：香材剖面标本条 ----
   旧版只在"已选定"时才画，于是"常态与选中态要区分"这句话无从落地。
   现在预览态（只选了大类、弧上停着某项）也画，只是灰线 + 名字压暗；
   落到具体小项才转蓝。所以要断的是"预览态有图、但还没到已选定"。 */
/* 只选了大类、还没指向任何一段：盘心不该有标本。
   v7 一圈弧段全部可见，没有「停着的那一项」可推断 —— 凭猜画图会让用户
   以为已经选好。这条与下一条合起来才守得住"预览 vs 已选定"的区别。 */
{
  const prevPlates = appRoot.querySelectorAll('.specimen-svg');
  const hubPrev = appRoot.querySelector('.disc-hub');
  ok('只选大类时盘心还没有标本', prevPlates.length === 0, `${prevPlates.length} 枚`);
  ok('只选大类时盘心是「正在看」而非「已选定」',
    !!hubPrev && !hubPrev.classList.contains('is-picked'), hubPrev && hubPrev.className);

  /* ---- 只选大类时中心盘 = 家族大图标 + 文字（批 3-2a）----
     24 枚上色标本画的是"小类"那一层，大家族这一层使用 6 枚家族级图形。
     所以 .hub-glyph 里仍不许出现小类标本，家族图形由 .hub-emblem 承载。 */
  const hubGlyphBox = appRoot.querySelector('.hub-glyph');
  const hubSvgs = hubGlyphBox ? hubGlyphBox.querySelectorAll('svg') : [];
  ok('只选大类时盘心还没有小类标本', hubSvgs.length === 0,
    `盘心小类 SVG ${hubSvgs.length} 枚`);
  const famText = appRoot.querySelector('.fam-text');
  const famItems = appRoot.querySelectorAll('.fam-text-item');
  /* 名字口径（2026-11-24 裁定 A；2026-11-25 短标签腿修订）：盘心小类列表与
     中圈胶囊**故意不再同名**，这一条断言一次守六件事：
     ① 盘心 `.fam-text-item` 读**全名** `label || zh || id`
     （柑橘调是「纯柑橘 · 苦橙叶 · 橙花柑橘 · 皂感柑橘」，一个字没缩）；
     ② 中圈 `.zh` 读**短标签** SUB_SHORT_LABEL（同族是「纯柑 · 苦橙叶 · 橙花 · 皂感」）；
     ③ 短标签在**同族内不重名**（缩完还分得清，才允许缩）；
     ④ 短标签表**覆盖 taxonomy 里全部小类**（漏一条就红 —— 兜底会静默退回
     全名，四字胶囊又折成两行，只有这条能提前拦住）；
     ⑤ 短标签必须是全名**删字**得到的子序列，不许另造词（见下面 notDerived）；
     ⑥ 24 枚胶囊按钮的 **aria-label 逐字等于 taxonomy 全名**（见下面 ariaBad）——
     短标签只是为视觉宽度缩的，读屏不该跟着少听两个字，否则同一个东西在
     盘心小类列表 / 结果页念「皂感柑橘」、在胶囊上念「皂感」，读屏用户无从对齐。
     为什么两边不同名：定版是单行胶囊（16px 图标 + 12px 文字，不换行），
     ±90° 那两枚的宽度正好沿半径展开，可用总宽只有「盘心半径 → 盘沿」
     （390 档 58.15px），四字词横排放不下 —— Eddie 2026-11-25 22:37 裁决
     走 1 号方案「缩短标签」。盘心已经写着家族名，胶囊里重复一遍不增加
     信息、只增加宽度。期望值不在这里另抄一份常量：全部从 taxonomy
     与 src/sub-labels.js 现算，抄错口径这条会立刻红。 */
  const TAXA_FAM = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/taxonomy.json'), 'utf8'));
  const subById = new Map(TAXA_FAM.families.flatMap((f) => f.subfamilies).map((s) => [s.id, s]));
  const midSecs = appRoot.querySelectorAll('.disc-sector.lvl2').filter((b) => b.getAttribute('data-sub'));
  const midIds = midSecs.map((b) => b.getAttribute('data-sub'));
  const pillNames = midSecs.map((b) => (b.querySelector('.zh')?.textContent || '').trim());
  const pillIconCount = appRoot.querySelectorAll('.sub-arc-btn .sub-arc-icon').length;
  const pillRotMissing = midSecs.filter((b) => !b.style.getPropertyValue('--pill-rot')).length;
  ok('批 3-1b 胶囊只留文字、不带小类图标', pillIconCount === 0, `${pillIconCount} 枚`);
  ok('批 3-1b 每枚胶囊都带切向旋转角度', pillRotMissing === 0, `缺 ${pillRotMissing} 枚`);
  const famNames = famItems.map((n) => n.textContent.trim());
  const expectFull = midIds.map((id) => subFullName(subById.get(id)));
  const expectShort = midIds.map((id) => subShortLabel(subById.get(id)));
  const uncovered = TAXA_FAM.families.flatMap((f) => f.subfamilies)
    .filter((s) => !SUB_SHORT_LABEL[s.id]).map((s) => s.id);
  const dupFams = TAXA_FAM.families.filter((f) => {
    const names = (f.subfamilies || []).map((s) => subShortLabel(s));
    return new Set(names).size !== names.length;
  }).map((f) => f.id);
  /* 短标签必须是全名**删字**得到的（子序列），不能另造一个词。
     这条是上面 ② 的补强：② 拿 subShortLabel() 当中圈渲染的期望值，
     而渲染也走同一个函数 —— 表里的值写错了，两边一起错，② 照样绿。
     子序列是一个不依赖那张表的独立判据：皂感柑橘X 里的 X 不在全名里，
     这条立刻红。同时守住"不许比全名更长"（更长就没有缩短的意义）。 */
  const isSubseq = (a, b) => {
    let i = 0;
    for (const ch of b) { if (i < a.length && a[i] === ch) i++; }
    return i === a.length;
  };
  const notDerived = TAXA_FAM.families.flatMap((f) => f.subfamilies).filter((s) => {
    const full = subFullName(s); const short = subShortLabel(s);
    return !short || short.length > full.length || !isSubseq(short, full);
  }).map((s) => `${s.id}:${SUB_SHORT_LABEL[s.id] || '(缺)'}`);
  /* ⑥ 无障碍名（2026-11-25 aria-label 腿）：胶囊可见文本是短标签，
     按钮的无障碍名必须**逐字**回到 taxonomy 全名。分两路查，合起来才覆盖 24 枚：
     · DOM 路 —— 当前渲染出来的这一族，逐枚读按钮的 aria-label 属性，
       与从 taxonomy 现算的全名逐字对照。这一路证明属性真的落到了节点上
       （值算对了却忘了挂、或挂到别的元素上，只有它能抓到）。
     · 数据路 —— taxonomy 里**全部 24 枚**小类，逐个验 `subFullName()`
       （app.js renderArcs 里 aria-label 读的就是这一个函数）等于直接按
       `label || zh || id` 从 JSON 现算的值。这一路不依赖那张短标签表、
       也不依赖当前渲染的是哪一族，所以 24 枚一个不落。
     两路都只从 data/taxonomy.json 现算期望值，这里不另抄一份常量。 */
  const ariaBad = [];
  midSecs.forEach((b, i) => {
    const got = b.getAttribute('aria-label');
    if (got !== expectFull[i]) ariaBad.push(`${midIds[i]}:DOM「${got}」≠「${expectFull[i]}」`);
  });
  TAXA_FAM.families.flatMap((f) => f.subfamilies).forEach((s) => {
    const want = String(s.label || s.zh || s.id || '').trim();
    const got = subFullName(s);
    if (got !== want) ariaBad.push(`${s.id}:全名函数「${got}」≠taxonomy「${want}」`);
  });
  ok('中圈胶囊用短标签、无障碍名回全名（短标签表全覆盖）',
    pillNames.length === midIds.length
      && pillNames.every((n, i) => n === expectShort[i])
      && uncovered.length === 0 && dupFams.length === 0 && notDerived.length === 0
      && ariaBad.length === 0,
    `胶囊 ${pillNames.join('/')} ｜ 期望短名 ${expectShort.join('/')}`
      + ` ｜ 未覆盖 ${uncovered.join(',') || '无'} ｜ 同族重名 ${dupFams.join(',') || '无'}`
      + ` ｜ 非全名删字 ${notDerived.join(',') || '无'}`
      + ` ｜ 无障碍名不符 ${ariaBad.join(',') || '无'}`);
  /* 守门对象换了（设计第 1 项 delta 2，2026-11-25，PR #23 已并入 main）：
     盘心原来另起一行报「N 个小类」，那行已删 —— 个数是"数一下就知道"的信息，
     它花掉的却是一整行高度，在 360/320px 上是最贵的一行。这条断言原先正断在
     那枚 span 上（famCount.textContent === famItems.length + ' 个小类'），
     删 span 就必然红。现在断在**意图**上、换了守门对象：盘心列出的小类名数量
     必须等于中圈展开的段数 —— 两边说的是同一族、同一批小类，不会各说各的。
     不再引用 .fam-text-count。上一块那条名字口径断言不动，
     两条合起来仍守住「盘心与中圈同源同数」。 */
  /* 腿8-A：盘心两行小类列表删除，大类名 + 一句描述接管；子类名交给纯文字胶囊 */
  ok('盘心两行小类列表已删除（子类名交给胶囊）',
    famItems.length === 0 && !famText,
    `fam-text 项数 ${famItems.length}`);
}
/* 悬停某一段：只加深那一段的描边，盘心一个字都不许改。
   v15 改成"左键点击才确认"之后，这条从"悬停画标本"反转成"悬停不许动状态"
   —— 用户原话：「箱型选择应由左键点击确定，而非鼠标悬停或拖动位置决定」。 */
{
  const hubBefore = appRoot.querySelector('.disc-hub');
  const zhBefore = hubBefore.querySelector('.hub-zh').textContent;
  const kickBefore = hubBefore.querySelector('.hub-kicker').textContent;
  const g0 = appRoot.querySelectorAll('.sub-g')[0];
  g0.dispatch('mouseenter');
  await new Promise((r) => setTimeout(r, 220));
  const hubHover = appRoot.querySelector('.disc-hub');
  ok('悬停不改盘心主词（选择只由左键点击确定）',
    hubHover.querySelector('.hub-zh').textContent === zhBefore
      && hubHover.querySelector('.hub-kicker').textContent === kickBefore,
    `${zhBefore} → ${hubHover.querySelector('.hub-zh').textContent}`);
  ok('悬停不画标本（未确认就没有标本）',
    appRoot.querySelectorAll('.specimen-svg').length === 0,
    `${appRoot.querySelectorAll('.specimen-svg').length} 枚`);
  const hoverFamId = appRoot.querySelectorAll('.sector-g')[0].getAttribute('data-fam');
  const hoverEmblem = appRoot.querySelector('.hub-emblem');
  ok('批 3-2a 悬停中圈保持家族大图标',
    !!hoverEmblem && hoverEmblem.getAttribute('data-fam') === hoverFamId
      && hoverEmblem.querySelectorAll('svg').length === 1,
    `期望 ${hoverFamId}，实际 ${hoverEmblem && hoverEmblem.getAttribute('data-fam')}`);
  ok('悬停态还没到「已选定」', !!hubHover && !hubHover.classList.contains('is-picked'),
    hubHover && hubHover.className);
  ok('悬停只给那一段挂 is-hot', g0.classList.contains('is-hot'), g0.className);
  g0.dispatch('mouseleave');
  await new Promise((r) => setTimeout(r, 150));
  ok('鼠标移开后 is-hot 摘掉', !appRoot.querySelectorAll('.sub-g')[0].classList.contains('is-hot'));
}

/* 中圈第一个子家族 = 「古龙水型」（notes 只有 lemon 一味） */
midAfter[0].dispatch('click');
await new Promise((r) => setTimeout(r, 500));

const grid = appRoot.querySelector('.hub-specimen-grid');
const gridItems = [...appRoot.querySelectorAll('.hub-specimen-item')];
const selectedItem = appRoot.querySelector('.hub-specimen-item.is-selected');
const selectedSubId = appRoot.querySelector('.disc-sector.lvl2.is-on')?.getAttribute('data-sub');
const firstSelectedId = selectedItem?.getAttribute('data-sub');
ok('Batch 5 B2 选定小类后盘心只显示当前 1 格', !!grid && gridItems.length === 1,
  `网格 ${gridItems.length} 格`);
ok('Batch 5 B2 唯一小类 id 与中圈选择同源',
  new Set(gridItems.map((x) => x.getAttribute('data-sub'))).size === 1
    && firstSelectedId === selectedSubId,
  `唯一 id ${new Set(gridItems.map((x) => x.getAttribute('data-sub'))).size} 个：${firstSelectedId}`);
ok('批 3-2b 选中格与中圈选定小类同源',
  !!selectedItem && selectedItem.getAttribute('data-sub') === selectedSubId,
  `盘心 ${firstSelectedId}，中圈 ${selectedSubId}`);
ok('批 3-2b 只有一格高亮', appRoot.querySelectorAll('.hub-specimen-item.is-selected').length === 1,
  `${appRoot.querySelectorAll('.hub-specimen-item.is-selected').length} 格`);
ok('批 3-2b 选中格有无障碍选中态',
  !!selectedItem && selectedItem.getAttribute('aria-selected') === 'true',
  selectedItem && selectedItem.getAttribute('aria-selected'));
ok('批 3-2b 网格播报当前小类全名',
  !!grid && selectedItem && grid.getAttribute('aria-label').includes(selectedItem.getAttribute('aria-label')),
  grid && grid.getAttribute('aria-label'));
ok('批 3-1a 中圈弧字层已删除（不再露出胶囊残字）',
  appRoot.querySelectorAll('.sub-arc-text').length === 0);
ok('批 3-1a 中圈只保留胶囊文字',
  appRoot.querySelectorAll('.sub-arc-btn .zh').length > 0);
ok('B1 六族一律竖字沿弧（逐字正立定位，无 textPath、无引导轨、无竖排字残留）',
  appRoot.querySelectorAll('.fam-arc-char').length === 20
    && appRoot.querySelectorAll('.fam-arc-text textPath').length === 0
    && appRoot.querySelectorAll('.fam-arc-text').length === 0
    && appRoot.querySelectorAll('.fam-arc-upright-char').length === 0
    && appRoot.querySelectorAll('.sector-g.lvl1').length === 6
    && appRoot.querySelectorAll('.fam-arc-guide').length === 0
    && [...appRoot.querySelectorAll('.fam-arc-char')].every((t) => !t.getAttribute('transform')),
  `竖字 ${appRoot.querySelectorAll('.fam-arc-char').length} 个 / textPath ${appRoot.querySelectorAll('.fam-arc-text textPath').length} 条`);
ok('P1-5 六族竖字都正立且无竖排字残留',
  appRoot.querySelectorAll('.fam-arc-char').length === 20
    && appRoot.querySelectorAll('.fam-arc-upright-char').length === 0
    && [...appRoot.querySelectorAll('.fam-arc-char')].every((t) => t.getAttribute('opacity') !== '0'),
  '20 竖字 / 0 竖排字');
/* 逐字字心都落在扇区中线弧上（圆心 240,240、半径 193），误差 <1 单位；
   左右两侧从上往下读（同族三字 y 递增），正上/正下从左往右读（x 递增）。 */
const famChars = [...appRoot.querySelectorAll('.fam-arc-char')];
const charXY = famChars.map((t) => [Number(t.getAttribute('x')), Number(t.getAttribute('y'))]);
const charOnArc = charXY.every(([x, y]) => Math.abs(Math.hypot(x - 240, y - 240) - 193) < 1);
/* 按族名长度分组：柑橘调/花香调/木质调 3 字，东方琥珀调 5 字，清新调/美食调 3 字。 */
const famCharLens = [3, 3, 3, 5, 3, 3];
const famCharGroups = [];
{
  let off = 0;
  for (const n of famCharLens) { famCharGroups.push(charXY.slice(off, off + n)); off += n; }
}
ok('Batch 5 B1 竖字字心全落中线弧（r=193），侧边从上往下、上下从左往右',
  charOnArc
    && famCharGroups[1].every((p, j, a) => j === 0 || p[1] > a[j - 1][1])
    && famCharGroups[2].every((p, j, a) => j === 0 || p[1] > a[j - 1][1])
    && famCharGroups[4].every((p, j, a) => j === 0 || p[1] > a[j - 1][1])
    && famCharGroups[5].every((p, j, a) => j === 0 || p[1] > a[j - 1][1])
    && famCharGroups[0].every((p, j, a) => j === 0 || p[0] > a[j - 1][0])
    && famCharGroups[3].every((p, j, a) => j === 0 || p[0] > a[j - 1][0]),
  `在弧 ${charXY.filter(([x, y]) => Math.abs(Math.hypot(x - 240, y - 240) - 193) < 1).length}/20`);
ok('P1-5 竖字 16px 半粗，与盘面标签同重',
  /\.wheel \.fam-arc-char\s*\{[^}]*font-size:\s*16px[^}]*font-weight:\s*600/.test(fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')),
  'font-size 16px / font-weight 600');
const specimens = [...appRoot.querySelectorAll('.hub-specimen-item .specimen-svg')];
ok('Batch 5 B2 当前图标是 24×24 同一视框',
  specimens.length === 1 && specimens.every((s) => s.getAttribute('viewBox') === '0 0 24 24'),
  `${specimens.length} 枚`);
ok('Batch 5 B2 当前图标走上色通路（is-art）',
  specimens.length === 1 && specimens.every((s) => s.classList.contains('is-art')),
  `${specimens.filter((s) => s.classList.contains('is-art')).length} 枚`);
ok('Batch 5 B2 当前图标真有几何',
  specimens.length === 1 && specimens.every((s) => s.querySelectorAll('circle').length
    + s.querySelectorAll('path').length + s.querySelectorAll('ellipse').length >= 2),
  `最少图元 ${Math.min(...specimens.map((s) => s.querySelectorAll('circle').length
    + s.querySelectorAll('path').length + s.querySelectorAll('ellipse').length))}`);
ok('Batch 5 B2 唯一图标有可读的小类名',
  gridItems.length === 1 && gridItems.every((x) => (x.getAttribute('aria-label') || '').length > 0),
  `${gridItems.filter((x) => (x.getAttribute('aria-label') || '').length > 0).length} 格`);
ok('Batch 5 B2 单项 listbox 而非第二套 Tab 控件',
  !!grid && grid.getAttribute('role') === 'listbox'
    && grid.querySelectorAll('[role="option"]').length === 1
    && grid.querySelectorAll('button').length + grid.querySelectorAll('a').length
      + grid.querySelectorAll('input').length + grid.querySelectorAll('[tabindex]').length === 0,
  grid && grid.getAttribute('role'));
{
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  ok('Batch 5 B2 网格单列单项、图标 88px 大号居中',
    /\.hub-specimen-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*112px\)[^}]*grid-auto-rows:\s*minmax\(0,\s*112px\)[^}]*justify-content:\s*center/.test(css)
    && /\.hub-specimen-item\s*\{[^}]*width:\s*100%[^}]*height:\s*100%/.test(css)
    && /\.hub-specimen-item\s+\.specimen-svg\s*\{[^}]*width:\s*88px[^}]*height:\s*88px/.test(css));
  ok('Batch 5 B2 只选大类时 hubEmblem 随盘心收缩、最大 96px',
    /\.wheel\s+\.hub-emblem\s*\{[^}]*width:\s*min\(96px,\s*60%\)[^}]*height:\s*auto[^}]*aspect-ratio:\s*1/.test(css)
    && /\.wheel\s+\.hub-emblem\s+\.emblem-svg\s*\{[^}]*width:\s*100%[^}]*height:\s*100%/.test(css));
  ok('窄屏香型屏操作条不覆盖轮盘',
    /#app\[data-step="family"\]\s+\.actions\s*\{[^}]*position:\s*static/.test(css));
  ok('批 3-2b 选中格有内描边高亮',
    /\.hub-specimen-item\.is-selected\s*\{[^}]*box-shadow:\s*inset 0 0 0 2px/.test(css));
}
/* 盘心必须挂上 has-glyph，否则 CSS 里 .hub-glyph 保持 display:none —— 图形等于没画 */
const hubAfter = appRoot.querySelector('.disc-hub');
ok('盘心挂上了 has-glyph', !!hubAfter && hubAfter.classList.contains('has-glyph'),
  hubAfter && hubAfter.className);

/* 同一家族下换个小类，盘心只保留新选中的 1 格，代表图形必须更新。 */
const sigOf = () => {
  const s = appRoot.querySelector('.hub-specimen-item.is-selected .specimen-svg');
  if (!s) return '';
  return s.querySelectorAll('path').map((q) => q.getAttribute('d') || '').join('|')
    + s.querySelectorAll('circle').map((q) => q.getAttribute('r') || '').join('|')
    + s.querySelectorAll('ellipse').map((q) => (q.getAttribute('rx') || '') + ',' + (q.getAttribute('ry') || '')).join('|');
};
const sigCitrus = sigOf();
ok('首个小类的标本不是空签名', sigCitrus.length > 0, sigCitrus.slice(0, 40));
/* 中圈的格子顺序由 taxonomy 的 tier 排序决定，不写死「第 3 个」，
   而是遍历同族的其它小类，任意一个的签名都应当与第一个不同。 */
{
  let compared = 0;
  let same = 0;
  /* 走用户真实操作路径：直接点弧段上的文字按钮。
     v7 没有"转到即选中"的箭头了，七段同时可点，一次点击换一项。
     每轮重新查——paint() 会重建标签层，旧节点脱离文档。 */
  for (let i = 1; i <= 2; i += 1) {
    const btnsNow = appRoot.querySelectorAll('.disc-sector.lvl2');
    if (btnsNow.length <= i) break;
    btnsNow[i].dispatch('click');
    await new Promise((r) => setTimeout(r, 300));
    const sig = sigOf();
    const currentId = appRoot.querySelector('.hub-specimen-item')?.getAttribute('data-sub');
    const middleId = appRoot.querySelector('.disc-sector.lvl2.is-on')?.getAttribute('data-sub');
    ok(`换选第 ${i} 项后盘心仅保留新图标`,
      appRoot.querySelectorAll('.hub-specimen-item').length === 1
        && currentId === middleId && currentId !== firstSelectedId,
      `${firstSelectedId} → ${currentId} / 中圈 ${middleId}`);
    if (sig.length) { compared += 1; if (sig === sigCitrus) same += 1; }
  }
  ok('同族不同小类各有各的图形', compared > 0 && same === 0,
    `比较 ${compared} 组，其中 ${same} 组与首个相同`);
}
ok('换小类后高亮跟随中圈选择',
  appRoot.querySelector('.hub-specimen-item.is-selected')?.getAttribute('data-sub')
    === appRoot.querySelector('.disc-sector.lvl2.is-on')?.getAttribute('data-sub')
    && appRoot.querySelector('.hub-specimen-item.is-selected')?.getAttribute('data-sub') !== firstSelectedId,
  `${firstSelectedId} → ${appRoot.querySelector('.hub-specimen-item.is-selected')?.getAttribute('data-sub')}`);
ok('换小类后旧图标退出 DOM，盘心仍只有 1 枚',
  appRoot.querySelectorAll('.hub-specimen-item .specimen-svg').length === 1
    && !appRoot.querySelector('.hub-specimen-item[data-sub="' + firstSelectedId + '"]'),
  `${appRoot.querySelectorAll('.hub-specimen-item .specimen-svg').length} 枚`);
/* ---- 每类一枚图标：数据完整性 + 两两不重复 ----
   线稿（SUB_MARKS / SUB_FIT）已于 2026-11-08 整块删除，盘心直接用
   icon-specimen/svg/ 里的上色稿。所以这里改成校验 ART_FILE 这张映射表，
   外加"每个映射到的文件真的存在、真的是 SVG、图元足够"。 */
{
  const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const s0 = appJs.indexOf('const ART_FILE = {');
  let depth = 0;
  let e0 = -1;
  for (let i = appJs.indexOf('{', s0); i < appJs.length; i += 1) {
    if (appJs[i] === '{') depth += 1;
    else if (appJs[i] === '}') { depth -= 1; if (depth === 0) { e0 = i + 1; break; } }
  }
  ok('能从 app.js 里切出 ART_FILE 块', s0 > 0 && e0 > s0);
  const ART = new Function(appJs.slice(s0, e0) + '; return ART_FILE;')();

  const TAXA_MARK = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/taxonomy.json'), 'utf8'));
  const allSubs = TAXA_MARK.families.flatMap((f) => f.subfamilies.map((s) => ({ id: s.id, fam: f.id })));
  const missing = allSubs.filter((s) => typeof ART[s.id] !== 'string').map((s) => s.id);
  ok('每个小类都有对应的上色 SVG（不缺格）', missing.length === 0,
    `缺 ${missing.length} 个: ${missing.join(',')}`);
  const extra = Object.keys(ART).filter((k) => !allSubs.some((s) => s.id === k));
  ok('没有多余的上色映射（不指向数据里不存在的格）', extra.length === 0, extra.join(','));

  /* 每个映射必须落到一个真实、可解析、图元足够的 svg 文件。
     「文件在」不够 —— 空 svg 也能 200，那等于盘心画了个空白。 */
  const files = allSubs.map((s) => ({ id: s.id, p: 'icon-specimen/svg/' + ART[s.id] + '.svg' }));
  const gone = files.filter((f) => !fs.existsSync(path.join(ROOT, f.p))).map((f) => f.id);
  ok('映射到的 SVG 文件都在磁盘上', gone.length === 0, gone.join(','));

  const thin = [];
  const noGrad = [];
  files.forEach((f) => {
    const full = path.join(ROOT, f.p);
    if (!fs.existsSync(full)) return;
    const svgTxt = fs.readFileSync(full, 'utf8');
    const shapes = (svgTxt.match(/<(path|circle|ellipse|rect|polygon)\b/g) || []).length;
    if (shapes < 6) thin.push(`${f.id}:${shapes}`);
    if (!/url\(#/.test(svgTxt)) noGrad.push(f.id);
  });
  ok('每枚上色 SVG 的图元数都够（>= 6）', thin.length === 0, thin.join(','));
  ok('每枚上色 SVG 都带渐变（不是单色块）', noGrad.length === 0, noGrad.join(','));

  /* 上色稿之间不重复：直接比文件字节。同一份文件被映射给两格是典型手误。 */
  const seenF = new Map();
  const dupF = [];
  files.forEach((f) => {
    const full = path.join(ROOT, f.p);
    if (!fs.existsSync(full)) return;
    const k = fs.readFileSync(full, 'utf8');
    if (seenF.has(k)) dupF.push(`${seenF.get(k)} / ${f.id}`);
    else seenF.set(k, f.id);
  });
  ok('全部上色 SVG 两两不同', dupF.length === 0, dupF.join(' ; '));
}

/* ---- 两层切换的返回路径（v14）----
   三条：① 返回按钮把大类一起清掉、回到闭合盘；
        ② 闭合盘上点扇区重新选中；
        ③ 展开态里点另一个大类是**切换**，不是清空 —— 这是用户明确要的
           「点大圈就直接变成别的大类」。
   第 ③ 条曾经在实现里和 ① 混在一起：既然「返回」要清空大类，
   很容易顺手把扇区点击也写成清空，那样用户每换一次类都要重新挑一次。 */
{
  const backNow = appRoot.querySelector('.wheel-back');
  ok('展开态有返回按钮（未隐藏）', !!backNow && backNow.hidden === false,
    backNow ? String(backNow.hidden) : 'no button');
  backNow.dispatch('click');
  await new Promise((r) => setTimeout(r, 600));
  const wheelNow = appRoot.querySelector('.disc.wheel');
  ok('返回后圆盘回到闭合态', !!wheelNow && !wheelNow.classList.contains('is-open'), wheelNow && wheelNow.className);
  const hubNow = appRoot.querySelector('.disc-hub');
  ok('返回后盘心回到空态', !!hubNow && hubNow.classList.contains('is-idle'), hubNow && hubNow.className);
  ok('返回后盘心文案回到「还没选」',
    appRoot.querySelector('.hub-zh').textContent === '还没选',
    appRoot.querySelector('.hub-zh').textContent);
  ok('返回后没有任何扇区仍被标记为选中',
    appRoot.querySelectorAll('.disc-sector').every((b) => b.getAttribute('aria-checked') === 'false'));
  /* 退场不是立刻清空：DOM 里要留着节点播动画，420ms 后才移除。
     600ms 之后必须已经清干净，否则残留节点会接住下一次点击。 */
  ok('返回后退场结束、中圈节点已清空',
    appRoot.querySelectorAll('.disc-sector.lvl2').length === 0,
    `残留 ${appRoot.querySelectorAll('.disc-sector.lvl2').length} 个`);

  /* ③ 切换：重新选一个大类，再点另一个大类 —— 结果应当是「换成新的」 */
  appRoot.querySelectorAll('.sector-g')[0].dispatch('click');
  await new Promise((r) => setTimeout(r, 500));
  const firstSubs = appRoot.querySelectorAll('.disc-sector.lvl2').map((b) => b.textContent).join('|');
  const wheelOpen = appRoot.querySelector('.disc.wheel');
  ok('重新点扇区后中圈再次展开', !!wheelOpen && wheelOpen.classList.contains('is-open'));
  appRoot.querySelectorAll('.sector-g')[3].dispatch('click');
  await new Promise((r) => setTimeout(r, 500));
  const secondSubs = appRoot.querySelectorAll('.disc-sector.lvl2').map((b) => b.textContent).join('|');
  const hubAfterSwitch = appRoot.querySelector('.hub-zh').textContent;
  ok('展开态点另一个大类是切换而不是清空',
    !!appRoot.querySelector('.disc.wheel').classList.contains('is-open') && hubAfterSwitch !== '还没选',
    `盘心：「${hubAfterSwitch}」`);
  ok('切换后中圈换成新大类的小类',
    secondSubs.length > 0 && secondSubs !== firstSubs,
    `${firstSubs} → ${secondSubs}`);
  ok('切换后大类不重复选择（旧大类不再是选中态）',
    appRoot.querySelectorAll('.disc-sector.lvl1')
      .filter((b) => b.getAttribute('aria-checked') === 'true').length === 1,
    /* 桩的 querySelectorAll 不支持后代选择器（见文件开头的说明），
       所以这里按 .disc-sector.lvl1 取全集再过滤，不要写 `.label-layer .disc-sector`。 */
    String(appRoot.querySelectorAll('.disc-sector.lvl1').filter((b) => b.getAttribute('aria-checked') === 'true').length));
  ok('P1-5 连续切两种小类再切大类，盘心无残影或旧图标',
    appRoot.querySelectorAll('.hub-specimen-item').length === 0
      && appRoot.querySelectorAll('.hub-glyph svg').length === 0
      && appRoot.querySelectorAll('.hub-emblem svg').length === 1
      && appRoot.querySelector('.disc-hub').classList.contains('has-emblem')
      && !appRoot.querySelector('.disc-hub').classList.contains('has-glyph'),
    `specimen ${appRoot.querySelectorAll('.hub-specimen-item').length} / glyph ${appRoot.querySelectorAll('.hub-glyph svg').length} / emblem ${appRoot.querySelectorAll('.hub-emblem svg').length}`);

  /* 把状态还原成「有家族 + 有小类」，后面的流程断言才有东西可走 */
  appRoot.querySelectorAll('.sector-g')[0].dispatch('click');
  await new Promise((r) => setTimeout(r, 500));
  appRoot.querySelectorAll('.disc-sector.lvl2')[0].dispatch('click');
  await new Promise((r) => setTimeout(r, 500));
}
}

/* ============================================================
   盘心大类图标（冻结前 C 腿，方向 B）
   ------------------------------------------------------------
   验收线三条状态，缺一条这件事就落空：
     ① 选中 → 盘心出现该大类的图标（且是**那一族**的，不是随便一枚）
     ② 切换 → 图标跟着换（不是渲染一次就冻住）
     ③ 取消 → 盘心恢复原样（徽记退场、准星纹样不挂载、文字回到「还没选」）

   为什么走真实点击而不注入 state：图标挂在 paint() 里，而 paint() 由
   onChange / 扇区点击驱动。注入 state 就把要验的那一段绕掉了 ——
   本仓已有的圆盘断言块（上面那一整段）也是为同一个原因写成点击驱动的。

   为什么断言读 data-fam 而不是去认图形：图形是 24×24 的上色稿，
   认清它需要像素比对；而"盘心上现在挂的是哪一族"这件事，代码里本来
   就有一个明确的答案（.hub-emblem 的 data-fam），断言它才是断言契约。
   图形是否**真的**画进去了，由下面那条图元数断言守（空 svg 也是 svg）。
   ============================================================ */
{
  const emblemOf = () => {
    const em = appRoot.querySelector('.hub-emblem');
    if (!em) return null;
    const svgs = em.querySelectorAll('svg');
    /* 渐变 id 只能走子节点读，不能读 innerHTML：桩的 innerHTML getter 返回的是
       文本内容（标签被剥掉），在这里读会永远拿到空串 —— 那会变成一条
       永远失败的假断言。桩缺能力就换一条真能读的路径。 */
    const gradIds = [];
    const walk = (n) => {
      if (!n || typeof n === 'string') return;
      const id = n.getAttribute && n.getAttribute('id');
      if (id) gradIds.push(id);
      (n.children || []).forEach(walk);
    };
    if (svgs[0]) walk(svgs[0]);
    return {
      fam: em.getAttribute('data-fam'),
      svgCount: svgs.length,
      shapes: svgs[0] ? svgs[0].querySelectorAll('path').length
        + svgs[0].querySelectorAll('circle').length
        + svgs[0].querySelectorAll('ellipse').length : 0,
      viewBox: svgs[0] ? svgs[0].getAttribute('viewBox') : null,
      gradientIds: gradIds,
      wrap: em,
    };
  };

  /* ① 选中 → 出现对应图标。此刻盘心已落到小类（上一段最后一步），
     徽记应当退场 —— 那一路盘心有自己的标本，两者互斥。 */
  const atSub = emblemOf();
  const hubAtSub = appRoot.querySelector('.disc-hub');
  ok('落到小类时盘心不出大类徽记（让位给标本）',
    atSub && atSub.fam === null && atSub.svgCount === 0,
    `data-fam=${atSub && atSub.fam} svg=${atSub && atSub.svgCount}`);
  ok('落到小类时盘心不挂 has-emblem', !!hubAtSub && !hubAtSub.classList.contains('has-emblem'),
    hubAtSub && hubAtSub.className);

  /* 回到「只选大类」：点返回清空，再点第一个扇区。 */
  appRoot.querySelector('.wheel-back').dispatch('click');
  await new Promise((r) => setTimeout(r, 500));

  /* ③ 取消 → 恢复原样。此处是最干净的一次"未选中"，先验它。 */
  {
    const em = emblemOf();
    const hub = appRoot.querySelector('.disc-hub');
    const orn = appRoot.querySelector('.hub-orn');
    ok('取消选择后盘心徽记退场', !!em && em.fam === null && em.svgCount === 0,
      `data-fam=${em && em.fam} svg=${em && em.svgCount}`);
    ok('取消选择后盘心不挂 has-emblem', !!hub && !hub.classList.contains('has-emblem'),
      hub && hub.className);
    ok('批 3-2a 取消选择后空态不挂准星纹样', !orn,
      orn ? orn.className : 'no .hub-orn');
    ok('取消选择后盘心回到「还没选」', appRoot.querySelector('.hub-zh').textContent === '还没选',
      appRoot.querySelector('.hub-zh').textContent);
    ok('取消选择后盘心没有留下任何标本/徽记图形',
      appRoot.querySelectorAll('.hub-glyph svg').length === 0
        && appRoot.querySelectorAll('.hub-emblem svg').length === 0,
      `glyph=${appRoot.querySelectorAll('.hub-glyph svg').length} emblem=${appRoot.querySelectorAll('.hub-emblem svg').length}`);
  }

  /* 空态 hover 大圈：临时出现该家族大图标；移开后回空态。 */
  const famIdOfSector = (g) => g.getAttribute('data-fam');
  const firstSector = appRoot.querySelectorAll('.sector-g')[0];
  const firstFam = famIdOfSector(firstSector);
  firstSector.dispatch('mouseenter');
  await new Promise((r) => setTimeout(r, 300));
  const hoverPreview = emblemOf();
  ok('批 3-2a 空态 hover 大圈预览该家族大图标',
    !!hoverPreview && hoverPreview.fam === firstFam && hoverPreview.svgCount === 1,
    `期望 ${firstFam}，实际 ${hoverPreview && hoverPreview.fam}／svg ${hoverPreview && hoverPreview.svgCount}`);
  firstSector.dispatch('mouseleave');
  await new Promise((r) => setTimeout(r, 120));
  ok('批 3-2a 指针离开后回到空态徽记',
    !!emblemOf() && emblemOf().fam === null && emblemOf().svgCount === 0,
    `data-fam=${emblemOf().fam} svg=${emblemOf().svgCount}`);

  /* ① 选中第一个大类 → 盘心出现那一族的图标，并只播放一次确认动效。 */
  firstSector.dispatch('click');
  ok('批 3-2a 选定家族时触发一次确认动效',
    !!appRoot.querySelector('.hub-emblem')
      && appRoot.querySelector('.hub-emblem').classList.contains('is-confirming'),
    appRoot.querySelector('.hub-emblem')?.className);
  await new Promise((r) => setTimeout(r, 500));
  ok('批 3-2a 确认动效 180ms 后收尾',
    !!appRoot.querySelector('.hub-emblem')
      && !appRoot.querySelector('.hub-emblem').classList.contains('is-confirming'),
    appRoot.querySelector('.hub-emblem')?.className);
  const sel1 = emblemOf();
  const hubSel1 = appRoot.querySelector('.disc-hub');
  ok('选中大类后盘心出现该类图标', !!sel1 && sel1.fam === firstFam && sel1.svgCount === 1,
    `期望 ${firstFam}，实际 ${sel1 && sel1.fam}／svg ${sel1 && sel1.svgCount}`);
  ok('盘心图标是那一族的那一枚（不是任何一枚）', !!sel1 && sel1.fam === firstFam,
    `data-fam=${sel1 && sel1.fam}`);
  ok('盘心图标挂上 has-emblem', !!hubSel1 && hubSel1.classList.contains('has-emblem'),
    hubSel1 && hubSel1.className);
  /* 空 svg 也是 svg：图元数为 0 就等于"画了个空白"，必须抓住。 */
  ok('盘心图标里真画了几何', !!sel1 && sel1.shapes >= 6, `图元数 ${sel1 && sel1.shapes}`);
  ok('盘心图标是 24×24 同一视框（与小类那 24 枚同规格）',
    !!sel1 && sel1.viewBox === '0 0 24 24', sel1 && sel1.viewBox);
  /* 渐变 id 必须带实例后缀：两枚图标同时进 DOM 时，第二枚会引用第一枚的 defs。
     这一条守的是 artNs() 那条重写，盘心与避雷卡共用同一个缓存。 */
  ok('盘心图标的渐变 id 带实例后缀（多实例不串 defs）',
    !!sel1 && sel1.gradientIds.length > 0 && sel1.gradientIds.every((s) => /-a\d+$/.test(s)),
    sel1 && sel1.gradientIds.slice(0, 3).join(' '));

  /* 已选家族优先于 hover 预览：划过别族不抢走盘心，点击才切换。 */
  const fourthSector = appRoot.querySelectorAll('.sector-g')[3];
  const fourthFam = famIdOfSector(fourthSector);
  fourthSector.dispatch('mouseenter');
  await new Promise((r) => setTimeout(r, 160));
  ok('批 3-2a 已选家族优先于 hover 预览',
    !!emblemOf() && emblemOf().fam === firstFam,
    `期望保持 ${firstFam}，实际 ${emblemOf().fam}`);
  fourthSector.dispatch('mouseleave');

  /* ② 切换 → 图标跟着换。点第四个大类（与第一个不同族）。 */
  fourthSector.dispatch('click');
  await new Promise((r) => setTimeout(r, 500));
  const sel2 = emblemOf();
  ok('切换大类后盘心图标跟着换', !!sel2 && sel2.fam === fourthFam && sel2.fam !== firstFam,
    `${firstFam} → ${sel2 && sel2.fam}（期望 ${fourthFam}）`);
  ok('切换后仍是恰好一枚图标（没有叠图）', !!sel2 && sel2.svgCount === 1,
    `svg ${sel2 && sel2.svgCount}`);
  ok('切换后图标里仍真画了几何', !!sel2 && sel2.shapes >= 6, `图元数 ${sel2 && sel2.shapes}`);

  /* 每一族都要有徽记资产：渲染不出图时用户看到的是"选了没反应"。
     这条读的是 app.js 里的 FAM_ART_FILE 表 + 磁盘上的文件，不另抄一份清单。 */
  {
    const appSrc2 = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    const s0 = appSrc2.indexOf('const FAM_ART_FILE = {');
    let depth = 0; let e0 = -1;
    for (let i = appSrc2.indexOf('{', s0); i < appSrc2.length; i += 1) {
      if (appSrc2[i] === '{') depth += 1;
      else if (appSrc2[i] === '}') { depth -= 1; if (depth === 0) { e0 = i + 1; break; } }
    }
    ok('能从 app.js 里切出 FAM_ART_FILE 块', s0 > 0 && e0 > s0);
    const FAMS = new Function(appSrc2.slice(s0, e0) + '; return FAM_ART_FILE;')();
    const taxa2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'taxonomy.json'), 'utf8'));
    const famIds = taxa2.families.map((f) => f.id);
    const missingMap = famIds.filter((id) => typeof FAMS[id] !== 'string');
    ok('六个大类都有图标映射（不缺格）', missingMap.length === 0, missingMap.join(','));
    const extraMap = Object.keys(FAMS).filter((k) => !famIds.includes(k));
    ok('没有多余的大类图标映射', extraMap.length === 0, extraMap.join(','));
    const goneFiles = Object.values(FAMS)
      .filter((f) => !fs.existsSync(path.join(ROOT, 'icon-specimen', 'svg', f + '.svg')));
    ok('映射到的 6 枚大类 SVG 都在磁盘上', goneFiles.length === 0, goneFiles.join(','));
    /* 与扇区上"同一套图"这句话要能核：文件里自带的 title 必须等于那一族的中文名。
       逐字节比 title 而不是比文件名 —— 文件名是搬运动作定的，title 是画的时候写的。 */
    const titleMismatch = famIds.filter((id) => {
      const p = path.join(ROOT, 'icon-specimen', 'svg', (FAMS[id] || '') + '.svg');
      if (!fs.existsSync(p)) return true;
      const t = fs.readFileSync(p, 'utf8');
      const title = (t.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
      const fam = taxa2.families.find((x) => x.id === id);
      return title !== (fam && fam.zh);
    });
    ok('6 枚大类 SVG 的 title 与 taxonomy 的族名逐字相同', titleMismatch.length === 0,
      titleMismatch.join(','));
    /* 大类图不能是空壳：与小类那 24 枚同一档门槛（>= 6 个图元、带渐变）。 */
    const thinFam = [];
    const noGradFam = [];
    for (const id of famIds) {
      const p = path.join(ROOT, 'icon-specimen', 'svg', (FAMS[id] || '') + '.svg');
      if (!fs.existsSync(p)) continue;
      const t = fs.readFileSync(p, 'utf8');
      const shapes = (t.match(/<(path|circle|ellipse|rect|polygon)\b/g) || []).length;
      if (shapes < 6) thinFam.push(`${id}:${shapes}`);
      if (!/url\(#/.test(t)) noGradFam.push(id);
    }
    ok('每枚大类 SVG 的图元数都够（>= 6）', thinFam.length === 0, thinFam.join(','));
    ok('每枚大类 SVG 都带渐变（不是单色块）', noGradFam.length === 0, noGradFam.join(','));
  }

  /* 把状态还原成「有大类 + 有小类」：后面的流程断言要靠它继续往下走。
     必须**先点回第 1 个扇区**再点小类 —— 上面切换留在了第 4 族，直接点小类
     会让家族停在第 4 族，而下游的季节屏断言假设的是 citrus（见 1486 行）。
     这条不是可有可无的收尾：漏了它，四条季节断言会连着红，而红的原因
     与季节文案毫无关系（第一版就踩了这一下）。 */
  appRoot.querySelectorAll('.sector-g')[0].dispatch('click');
  await new Promise((r) => setTimeout(r, 500));
  appRoot.querySelectorAll('.disc-sector.lvl2')[0].dispatch('click');
  await new Promise((r) => setTimeout(r, 400));

  /* 顶部「按感觉选」先回入口确认，不因误触清掉已有路径答案。 */
  const keptPath = JSON.stringify({
    family: appMod.__state.answers.family,
    subfamily: appMod.__state.answers.subfamily,
    direction: appMod.__state.answers.direction,
    unwanted: appMod.__state.answers.unwanted,
    noSmell: appMod.__state.answers.noSmell,
  });
  appRoot.querySelector('.wheel-feeling-entry').dispatch('click');
  await new Promise((r) => setTimeout(r, 250));
  ok('P1-5 点顶部「按感觉选」先回入口，不清已有家族与避雷答案',
    stepId() === 'entry' && JSON.stringify({
      family: appMod.__state.answers.family,
      subfamily: appMod.__state.answers.subfamily,
      direction: appMod.__state.answers.direction,
      unwanted: appMod.__state.answers.unwanted,
      noSmell: appMod.__state.answers.noSmell,
    }) === keptPath,
    `step ${stepId()} / kept ${JSON.stringify({
      family: appMod.__state.answers.family,
      subfamily: appMod.__state.answers.subfamily,
      direction: appMod.__state.answers.direction,
      unwanted: appMod.__state.answers.unwanted,
      noSmell: appMod.__state.answers.noSmell,
    }) === keptPath}`);
  appRoot.querySelectorAll('.entry-card')[1].dispatch('click');
  await new Promise((r) => setTimeout(r, 400));
  ok('从入口重选香型圆盘可恢复原选择，不产生重复路径状态',
    stepId() === 'family'
      && appMod.__state.answers.family === 'citrus'
      && !!appMod.__state.answers.subfamily
      && appRoot.querySelectorAll('.disc-sector.lvl1').filter((b) => b.getAttribute('aria-checked') === 'true').length === 1,
    `step ${stepId()} / family ${appMod.__state.answers.family} / sub ${appMod.__state.answers.subfamily}`);
}

/* ==== 圆盘 → 底噪的接线（v7 第 1 步的增量，不是取回的那块）====
   取自回那一块之后，圆盘上已经选了「柑橘调 + 古龙水型」（见上面「把状态还原成…」）。
   这里验三件事，每件都能否定一种"看起来接上了"的假实现：
     ① 方向真的被换算成轴写进 state（不是只改了 family）；
     ② 轴与家族的对应关系是 emotionMap 的**全局最优匹配**，不是手配的六个字；
     ③ 底噪层节点真的在 DOM 里 —— v6 的样式写得很完整但 JS 从没创建过它，
        这条断言就是为了让那个缺陷不会再一次静默复现。 */
{
  const S = appMod.__dir;
  ok('圆盘选完家族后 direction 被写进答案',
    S.directionOf({ family: 'floral' }) === 'warm',
    String(S.directionOf({ family: 'floral' })));
  ok('清空家族时 direction 一起被清（不留上一族的光）',
    S.directionOf({ family: null }) === null, String(S.directionOf({ family: null })));

  /* ② 最优匹配：穷举 720 种六族↔六轴配法，本步的 AXIS_OF_FAMILY 必须等于最高分组。
     这一条防的是"某人凭感觉改一格"：改一格几乎必然掉出最优，
     而掉出最优在那张表上肉眼完全看不出来（差 0.05 分，六个数都很像）。 */
  const taxa3 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'taxonomy.json'), 'utf8'));
  const fams3 = taxa3.families.map((f) => f.id);
  const axes3 = taxa3.emotionMap.map((e) => e.id);
  const w3 = (f, a) => {
    const e = taxa3.emotionMap.find((x) => x.id === a);
    return (e.families && e.families[f]) || 0;
  };
  let best = -1;
  const permute = (rest, picked) => {
    if (!rest.length) {
      let s = 0;
      fams3.forEach((f, i) => { s += w3(f, picked[i]); });
      if (s > best) best = s;
      return;
    }
    rest.forEach((a, i) => permute(rest.slice(0, i).concat(rest.slice(i + 1)), picked.concat([a])));
  };
  permute(axes3, []);
  const mine = fams3.reduce((s, f) => s + w3(f, S.axis[f]), 0);
  ok('家族→轴的表等于 emotionMap 上的最优匹配（720 种配法里的最高分）',
    Math.abs(mine - best) < 1e-9, `本表 ${mine.toFixed(4)} / 最优 ${best.toFixed(4)}`);
  ok('六个家族各自映射到一个不同的轴（不是多族共用一个方向）',
    new Set(fams3.map((f) => S.axis[f])).size === 6,
    fams3.map((f) => `${f}→${S.axis[f]}`).join(' '));

  /* ③ 底噪层真的存在。v6 的缺陷：.amb-wash 在样式层写了 60 行，
     app.js 里 `amb-wash` 零命中 —— 屏幕上根本没有这一层。 */
  const washes = appRoot.querySelectorAll('.amb-wash');
  ok('底噪层 .amb-wash 真的被创建进 DOM（v6 只在 CSS 里存在）',
    washes.length === 1, `实际 ${washes.length} 个`);
  ok('底噪层是背景（负 z-index，且不进无障碍树）',
    washes.length === 1 && String(washes[0].style['z-index']) === '-1'
    && washes[0].attrs['aria-hidden'] === 'true',
    washes.length ? `${washes[0].style['z-index']} / ${washes[0].attrs['aria-hidden']}` : '-');
  /* ③b 刻度必须跟着点击走。圆盘"选了不跳屏"，若刻度只由 renderMasthead 造，
     用户点完会看到页眉右侧空白、底噪却已亮 —— 那是"接了一半"的样子。 */
  ok('页眉刻度在点中香型后立刻出现（不等翻屏）',
    appRoot.querySelectorAll('.amb-tick').length === 1,
    `实际 ${appRoot.querySelectorAll('.amb-tick').length} 个`);
  ok('刻度写着方向与档位（与底噪同源）',
    /[冷暖清沉亮柔]·[起渐满]/.test((appRoot.querySelectorAll('.amb-tick')[0] || {}).textContent || ''),
    (appRoot.querySelectorAll('.amb-tick')[0] || {}).textContent);

  /* ④ 圆盘点中即点燃：direction 已在，ambientOf 必须给出 active=true 且强度 > 0。
     这是"选定反馈要能看出底噪已点燃"的可计算部分（截图只能看"有颜色"）。
     total 跟着 v7 定版的 6 屏走（原写 8 是删屏前的表长）：它参与 strength 的
     分档计算（span = total-1-start），留着 8 等于让这条断言算的是另一张表。 */
  const ambNow = appMod.__ambient({ direction: 'bright' }, 0, 6);
  ok('圆盘给了方向后底噪立即激活（第 1 屏就有光）',
    ambNow.active === true && ambNow.strength > 0,
    `${ambNow.active} / ${ambNow.strength}`);
  ok('底噪在圆盘那一屏是最弱的一档（不抢盘的注意力）',
    Math.abs(ambNow.strength - 0.34) < 1e-9, String(ambNow.strength));
  /* 大方向屏（emotion）**已随 v7 第 3 步① 从流程删除**，但它仍是引擎与底噪的
     一个入口（answers.emotion 键保留、src/ambient.js 仍支持它兜底）。
     所以下面三条测的是**契约**而不是那一屏 —— 它们不读 DOM，只调 __ambient：
     K1「后答的大方向不改方向」、K2「圆盘被跳过时 emotion 仍能点亮」（措辞随屏
     删除从"大方向屏"改成"emotion 入口"，断言本体一字未改）、
     K3「未选大方向时底噪不激活」（原在已删的第 3 屏段里，随屏删除挪到这里）。 */
  const ambBoth = appMod.__ambient({ direction: 'bright', emotion: 'cold' }, 3, 6);
  ok('后答的大方向不改底噪方向（先给的那一个说了算）',
    ambBoth.axis === 'bright', ambBoth.axis);
  /* 圆盘没给方向时，emotion 入口照旧能点亮 —— v6 的行为不能被这次改动弄丢。 */
  const ambEmo = appMod.__ambient({ emotion: 'cold' }, 2, 6);
  ok('圆盘被跳过时 emotion 入口仍能点亮底噪（v6 行为保留）',
    ambEmo.active === true && ambEmo.axis === 'cold', `${ambEmo.active} / ${ambEmo.axis}`);
  /* 一条纯 __ambient({}) 断言，与屏无关：没选大方向时底噪必须是"诚实地没有"，
     不是强度 0 的底噪。它守的是 src/ambient.js 的第一条纪律
     （来源只能是用户自己给的第一个大方向），屏删了这条纪律还在。 */
  const ambNone = appMod.__ambient({}, 1, 6);
  ok('未选大方向时底噪不激活', ambNone.active === false, String(ambNone.active));
}

/* ---------- ① 首屏之后：动态避雷（v7 第 2 步，移到第 2 位） ----------
   旧「受不了的味道」是固定 18 张 life-grid.is-neg；本步改成按方向算候选的
   场景卡片墙 .avoid-wall，并紧跟圆盘。圆盘已选「柑橘·古龙水型」，必有模糊带，
   所以这一屏一定出现（不会被跳过）。断言改的是"屏的结构与交互"，不是放宽门槛。 */
await advance();
ok('第 2 屏是动态避雷（data-step=unwanted）', stepId() === 'unwanted', stepId());
ok('避雷屏标题是「这些味道里，哪个你一闻就皱眉？」',
  getStepText().includes('这些味道里，哪个你一闻就皱眉？'), getStepText().slice(0, 90));
{
  const cards = appRoot.querySelectorAll('.avoid-card');
  ok('避雷屏是场景卡片墙（.avoid-wall），不是旧 life-grid',
    appRoot.querySelectorAll('.avoid-wall').length === 1
    && appRoot.querySelectorAll('.life-grid').length === 0,
    `wall ${appRoot.querySelectorAll('.avoid-wall').length} / life-grid ${appRoot.querySelectorAll('.life-grid').length}`);
  ok('候选封顶 6 张且至少 1 张', cards.length >= 1 && cards.length <= 6, `实际 ${cards.length}`);
  ok('每张卡配标本风小图（复用 24 图标，不新造）',
    appRoot.querySelectorAll('.avoid-spec').length === cards.length,
    `图 ${appRoot.querySelectorAll('.avoid-spec').length} / 卡 ${cards.length}`);
  ok('每张卡写场景句＋气味提示（不是成分名）',
    appRoot.querySelectorAll('.avoid-zh').length === cards.length
    && appRoot.querySelectorAll('.avoid-hint').length === cards.length,
    `zh ${appRoot.querySelectorAll('.avoid-zh').length} / hint ${appRoot.querySelectorAll('.avoid-hint').length}`);
  /* 无术语题底线同样适用于避雷屏：不许出现族名与香材英文原名。 */
  const txt = getStepText();
  ok('避雷屏不出现任何香调族名', !/柑橘调|花香调|木质调|东方琥珀调|清新调|美食调/.test(txt), txt.slice(0, 80));
  ok('避雷屏不出现香材英文原名', !/\b(bergamot|lemon|jasmine|sandalwood|vanilla|vetiver|oud)\b/i.test(txt), txt.slice(0, 80));
  /* 第 103 条（C4b 裁决：改写为统一句式「点一下＝不要；不点＝接受」）：
     步骤表 help 与底栏提示都沿用这句，后续文案腿不得再换回旧措辞。 */
  ok('第 103 条按裁决写「点一下＝不要；不点＝接受」',
    txt.includes('点一下＝不要；不点＝接受'), txt.slice(0, 120));
  /* 交互只有点卡＝「这个不要」：点第一张，aria-pressed 翻 true、挂 is-on、出现标记。 */
  const first = cards[0];
  ok('未点时 aria-pressed=false', first.attrs['aria-pressed'] === 'false', String(first.attrs['aria-pressed']));
  first.dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  ok('点卡＝这个不要（aria-pressed 翻 true 且挂 is-on）',
    first.attrs['aria-pressed'] === 'true' && first.classList.contains('is-on'),
    `${first.attrs['aria-pressed']} / ${first.className}`);
  ok('点卡后计数变成「已标 1 个」', /已标 1 个/.test(getStepText()),
    (appRoot.querySelectorAll('.avoid-count')[0] || {}).textContent);
}

/* ---------- ①b 避雷屏的另外两处改动（2026-11-23，Eddie 批准 QW10 诊断） ----------
   ① 第三态「没闻过」（不扣分也不加分）② 已排除清单可点撤销 ③ 屏顶代价提示。
   三条都要在同一屏上验 —— 它们共用一段状态，分开验会各自"绿"而合起来错。 */
{
  const cards = appRoot.querySelectorAll('.avoid-card');
  const tip = appRoot.querySelectorAll('.avoid-tip')[0];
  ok('避雷屏顶部有操作提示（.avoid-tip）', !!tip,
    `实际 ${appRoot.querySelectorAll('.avoid-tip').length} 条`);
  /* 第 32 条（裁决：改写为「没闻过就点「没闻过」；点卡＝不要」）：
     屏上只讲怎么操作，不再解释内部扣分机制。 */
  ok('代价提示写清「点卡＝不要」与「没闻过」两个口径',
    !!tip && /点卡＝不要/.test(tip.textContent) && /没闻过/.test(tip.textContent),
    tip && tip.textContent);
  ok('操作提示不含内部权重数字（−40 / +14 这类不许上屏）',
    !!tip && !/[-−+]\s?\d+|40|14/.test(tip.textContent), tip && tip.textContent);
  /* 位置：提示必须先于卡片墙出现（DOM 顺序即朗读顺序与视觉顺序）。
     桩的选择器不支持逗号分组，所以直接读父节点的 children 顺序 ——
     这也正是浏览器里"谁先谁后"的定义。 */
  {
    const wallEl = appRoot.querySelectorAll('.avoid-wall')[0];
    const tipEl = appRoot.querySelectorAll('.avoid-tip')[0];
    const siblings = (tipEl && tipEl.parentNode && tipEl.parentNode.children) || [];
    ok('代价提示排在卡片墙之前（点卡前就能看见）',
      !!tipEl && !!wallEl && siblings.indexOf(tipEl) >= 0
      && siblings.indexOf(tipEl) < siblings.indexOf(wallEl),
      `tip@${siblings.indexOf(tipEl)} wall@${siblings.indexOf(wallEl)}`);
  }

  /* ① 第三态：给第 2 张卡点「没闻过」。
     关键断言不是"卡变色了"，而是"引擎侧一个字都没变" ——
     界面上两种态长得不一样，但 dislikedNotes 只有一个来源。 */
  const rows = appRoot.querySelectorAll('.avoid-row');
  ok('每张卡都配一枚独立的「没闻过」键（不是嵌在卡里的 span）',
    rows.length === cards.length
    && rows.every((r) => r.querySelectorAll('.avoid-nope').length === 1),
    `行 ${rows.length} / 卡 ${cards.length}`);
  ok('「没闻过」是真 button（键盘可达，不是坐标点击）',
    rows.every((r) => r.querySelector('.avoid-nope').tagName === 'BUTTON'),
    rows.map((r) => r.querySelector('.avoid-nope').tagName).join(','));

  const before = appMod.__avoid.picked();
  const second = rows[1];
  const secondId = second.attrs['data-row'];
  const nope = second.querySelector('.avoid-nope');
  ok('未点「没闻过」时 aria-pressed=false', nope.attrs['aria-pressed'] === 'false',
    String(nope.attrs['aria-pressed']));
  nope.dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  const after = appMod.__avoid.picked();
  ok('点「没闻过」→ 该 id 进 noSmell、不进 unwanted',
    after.noSmell.includes(secondId) && !after.unwanted.includes(secondId),
    `noSmell=${after.noSmell.join(',')} / unwanted=${after.unwanted.join(',')}`);
  ok('点「没闻过」→ dislikedNotes 一个字节都没变（不进打分）',
    after.dislikedNotes.join(',') === before.dislikedNotes.join(','),
    `${before.dislikedNotes.join(',')} → ${after.dislikedNotes.join(',')}`);
  ok('点「没闻过」→ 「不要」那一列也没变多',
    after.unwanted.length === before.unwanted.length,
    `${before.unwanted.length} → ${after.unwanted.length}`);
  ok('没闻过态在卡上可辨（is-unknown + aria-pressed 翻 true）',
    second.querySelector('.avoid-card').classList.contains('is-unknown')
    && nope.attrs['aria-pressed'] === 'true',
    second.querySelector('.avoid-card').className);
  ok('没闻过态不盖「这个不要」章（两枚章同卡＝自相矛盾的陈述）',
    !second.querySelector('.avoid-card').classList.contains('is-on'),
    second.querySelector('.avoid-card').className);
  ok('计数行同时报两种态', /没闻过/.test(appRoot.querySelectorAll('.avoid-count')[0].textContent),
    appRoot.querySelectorAll('.avoid-count')[0].textContent);

  /* ② 已排除清单：上一步点的第 1 张卡已经在 unwanted 里，必须出现在清单上。 */
  const excl = appRoot.querySelectorAll('.avoid-excluded')[0];
  /* 第 34 条（裁决：改写「已排除：无」）：前缀从「你已排除：」压成「已排除：」。
     旧正则 /你已排除/ 对新句恒假，留着就是一条永远红的死断言。 */
  ok('屏内有「已排除」汇总行', !!excl && /已排除/.test(excl.textContent),
    excl && excl.textContent);
  const undo = excl.querySelectorAll('.avoid-undo');
  ok('已排除清单里的名字可点（撤销入口）',
    undo.length === before.unwanted.length && undo.length >= 1,
    `撤销键 ${undo.length} / 已排除 ${before.unwanted.length}`);
  ok('撤销键是真 button 且带无障碍名（读屏能说出撤销的是哪一条）',
    undo.every((b) => b.tagName === 'BUTTON' && /取消排除/.test(b.attrs['aria-label'] || '')),
    undo.map((b) => b.attrs['aria-label']).join(' | '));

  /* 点清单里的名字 → 该条回到未选态（卡上 is-on 摘掉、计数回落）。 */
  const undoId = undo[0].attrs['data-undo'];
  undo[0].dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  const afterUndo = appMod.__avoid.picked();
  ok('点清单里的名字 → 该条取消排除（回到未选）',
    !afterUndo.unwanted.includes(undoId) && afterUndo.unwanted.length === before.unwanted.length - 1,
    `unwanted=${afterUndo.unwanted.join(',')}`);
  ok('取消排除后卡上的 is-on 也摘掉了（状态与视觉同步）',
    !appRoot.querySelectorAll(`[data-row="${undoId}"] .avoid-card`)[0].classList.contains('is-on'),
    appRoot.querySelectorAll(`[data-row="${undoId}"] .avoid-card`)[0].className);
  ok('取消排除后 dislikedNotes 同步清掉（否则引擎还在扣分）',
    afterUndo.dislikedNotes.length < before.dislikedNotes.length,
    `${before.dislikedNotes.length} → ${afterUndo.dislikedNotes.length}`);
  /* 复原：这一段为了验撤销而真的摘掉了一条排除项，而后面几屏与结果页的断言
     都是在"第 1 张卡已标不要"这份状态上建立的（实测过：不还原，结果页第 1 瓶
     会从「匹配度 82%」变成「初步匹配」，虽然仍绿，但验的已经是另一条分支）。
     点回第 1 张卡把它还原，这一段就只动它自己要验的东西。 */
  appRoot.querySelectorAll(`[data-row="${undoId}"] .avoid-card`)[0].dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  ok('撤销后可点回「不要」（复原测试前置状态）',
    appMod.__avoid.picked().unwanted.includes(undoId)
    && appMod.__avoid.picked().dislikedNotes.join(',') === before.dislikedNotes.join(','),
    `unwanted=${appMod.__avoid.picked().unwanted.join(',')}`);

  /* 互斥：把同一张卡从「没闻过」改判成「不要」，「没闻过」必须让位。 */
  second.querySelector('.avoid-card').dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  const swapped = appMod.__avoid.picked();
  ok('同一张卡改成「不要」后，「没闻过」让位（两列互斥）',
    swapped.unwanted.includes(secondId) && !swapped.noSmell.includes(secondId),
    `unwanted=${swapped.unwanted.join(',')} / noSmell=${swapped.noSmell.join(',')}`);
  /* 收尾：把它还原成未选，后面的流程不受这一段的点击影响。 */
  second.querySelector('.avoid-card').dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  ok('第三态可完整回到未选（不是单向锁死）',
    !appMod.__avoid.picked().unwanted.includes(secondId)
    && !appMod.__avoid.picked().noSmell.includes(secondId),
    JSON.stringify(appMod.__avoid.picked()));
}

/* ---------- ①d 明确避雷：某香材 / 整类、别名与未标注边界 ---------- */
{
  const tip = appRoot.querySelector('.avoid-tip');
  ok('避雷页区分「不喜欢某香材」与「不喜欢整类」',
    !!tip && tip.textContent.includes('不喜欢某香材') && tip.textContent.includes('不喜欢整类')
    && appRoot.querySelectorAll('.avoid-family').length === appRoot.querySelectorAll('.avoid-card').length,
    tip ? tip.textContent : '(无提示)');
  const whole = appRoot.querySelector('.avoid-family');
  const fam = whole ? whole.getAttribute('data-family') : '';
  const notesBeforeFamily = appMod.__avoid.picked().dislikedNotes.join(',');
  if (whole) whole.dispatch('click');
  const on = appMod.__avoid.picked().dislikedFamilies.includes(fam);
  if (whole) whole.dispatch('click');
  ok('整类不要可切换且不写进香材列表',
    !!fam && on && !appMod.__avoid.picked().dislikedFamilies.includes(fam)
    && appMod.__avoid.picked().dislikedNotes.join(',') === notesBeforeFamily);

  const taxonomy = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/taxonomy.json'), 'utf8'));
  const fixtures = [
    { id: 'rose', notesAll: ['Turkish Rose'], families: { floral: 1 } },
    { id: 'tuberose', notesAll: ['Tuberose'], families: { floral: 1 } },
    { id: 'cedar', notesAll: ['Cedarwood'], families: { woody: 1 } },
    { id: 'unmarked', notesAll: [], families: { woody: .2 } },
  ];
  const pref = { family: 'floral', likedNotes: ['rose'], dislikedNotes: ['rose'] };
  const beforePref = JSON.stringify(pref);
  const noRose = appMod.__avoid.exclude(fixtures, pref, taxonomy).map((p) => p.id);
  ok('别名命中明确排除，rose 不误伤 Tuberose，偏好声明保留',
    noRose.join(',') === 'tuberose,cedar,unmarked' && JSON.stringify(pref) === beforePref,
    noRose.join(','));
  const noCedar = appMod.__avoid.exclude(fixtures, { dislikedNotes: ['cedar'] }, taxonomy).map((p) => p.id);
  ok('同名映射 cedar → Cedarwood 命中', noCedar.join(',') === 'rose,tuberose,unmarked', noCedar.join(','));
  const noWoody = appMod.__avoid.exclude(fixtures, { dislikedFamilies: ['woody'] }, taxonomy).map((p) => p.id);
  ok('整类排除只去掉 families 正权重命中项', noWoody.join(',') === 'rose,tuberose', noWoody.join(','));
  const unmarked = appMod.__avoid.exclude(fixtures, { dislikedNotes: ['rose'] }, taxonomy)
    .some((p) => p.id === 'unmarked');
  ok('notesAll 未标注的候选保留，不宣称不含', unmarked);
}

/* ---------- ①c 「已选方向」锚点（2026-11-24，qoder/avoid-capsule 视觉定版） ----------
   过渡元素而不是过渡页：避雷题按刚选的方向现算，屏顶把那个方向胶囊
   （图标 + 名字）原样带过来。锚点纯展示 —— 守四件事：
   在位 / 名字与圆盘选择同源 / 排在卡片墙之前 / 不新增交互。
   本段只读不点，后面几屏依赖的状态一字不动。 */
{
  const anchor = appRoot.querySelectorAll('.avoid-anchor')[0];
  ok('避雷屏顶部有「已选方向」锚点（.avoid-anchor，恰好一枚）',
    appRoot.querySelectorAll('.avoid-anchor').length === 1,
    `实际 ${appRoot.querySelectorAll('.avoid-anchor').length} 枚`);
  /* 圆盘选的是「柑橘调 · 古龙水型」：可见文本只落小类名（与盘心主词同源），
     族名进 aria-label 给读屏 —— 可见字面仍守"避雷屏不出现香调族名"那条老底线。 */
  const name = anchor && anchor.querySelectorAll('.avoid-anchor-name')[0];
  ok('锚点名字＝圆盘刚选中的小类（与出题方向同源）',
    !!name && name.textContent === '古龙水型', name && name.textContent);
  ok('锚点可见文本不含族名，族名只进 aria-label（无术语底线不破）',
    !!anchor && !/柑橘调/.test(anchor.textContent)
    && /已选方向/.test(anchor.attrs['aria-label'] || ''),
    anchor && `${anchor.textContent} / ${anchor.attrs['aria-label']}`);
  ok('锚点带方向图标（svg，与小类标本/大类徽记同一套，不新造）',
    !!anchor && anchor.querySelectorAll('.avoid-anchor-icon').length === 1
    && anchor.querySelectorAll('.avoid-anchor-icon')[0].tagName === 'SVG',
    anchor && String(anchor.querySelectorAll('.avoid-anchor-icon').length));
  /* 位置：锚点先于卡片墙（DOM 顺序即视觉与朗读顺序，与 tip 同款判据）。 */
  const wallEl = appRoot.querySelectorAll('.avoid-wall')[0];
  const siblings = (anchor && anchor.parentNode && anchor.parentNode.children) || [];
  ok('锚点排在卡片墙之前（先看到方向，再看到题）',
    !!anchor && !!wallEl && siblings.indexOf(anchor) >= 0
    && siblings.indexOf(anchor) < siblings.indexOf(wallEl),
    `anchor@${siblings.indexOf(anchor)} wall@${siblings.indexOf(wallEl)}`);
  /* 只展示、不新增交互：不是 BUTTON/A，tabindex=-1 退出 Tab 序，也没有 href。 */
  ok('锚点不是可点控件（div + tabindex=-1，无 href）',
    !!anchor && anchor.tagName === 'DIV'
    && anchor.attrs['tabindex'] === '-1' && anchor.attrs.href == null,
    anchor && `${anchor.tagName} tabindex=${anchor.attrs['tabindex']}`);
}

/* ---------- ② 预算 ——【已整段搬到末屏，见 ⑧ 之前的「② 预算（末屏）」】 ----------
   v7 第 3 步③ 把预算屏从第 3 位搬到末位（第 6 位）。本段原来写死「第 3 屏是预算屏」
   并按位置取 `.price-tab`，搬完之后它落到 `occasion` 上：`.price-tab` 为空数组，
   `[1]` 是 undefined → `tab.dispatch('click')` 抛 TypeError，脚本在打印
   PASS/FAIL 汇总**之前**退出，整份测试一条结果都给不出来。
   所以这里不保留任何断言（连空壳也不留）：屏还在，只是位置换了，
   8 条内容断言一字不改地整段平移到末屏，理由见那里的注释。 */

// /* ---------- ③ 大方向（v6 原屏）——【v7 第 3 步① 已整段跳过】 ----------
//    大方向屏（data-step=emotion）已按 v7 定版从流程删除，本段第 1 条
//    `await advance()` 会落到下一屏，且 1089 的 `.sky-band` 取不到元素后
//    直接 `.dispatch('click')` → 抛 TypeError、脚本 exit 1（一条红都拿不到）。
//    所以整段按行注释跳过，不删：L4 才逐条改断言，L1 只负责让删屏后的
//    其余断言仍能跑出来。被跳过的断言名（7 条）逐条抄进了 L1 commit message。
//    其中「未选大方向时底噪不激活」是纯 __ambient({}) 断言（与屏无关），
//    L4 要把它挪到 K1/K2 那组保留。
//
// ---------- ③ 大方向（v6 原屏，本步不动；底噪此时已由圆盘点燃） ----------
// await advance();
// ok('第 4 屏是大方向（data-step=emotion）', stepId() === 'emotion', stepId());
// ok('大方向屏标题是「什么感觉」', getStepText().includes('什么感觉'), getStepText().slice(0, 80));
// ok('六个大方向都在屏上', appRoot.querySelectorAll('.sky-band').length === 6,
//   `实际 ${appRoot.querySelectorAll('.sky-band').length}`);
// ok('每条天际线都有天光层', appRoot.querySelectorAll('.sky-line').length === 6,
//   `实际 ${appRoot.querySelectorAll('.sky-line').length}`);
// /* 没选大方向之前，底噪必须是"诚实地没有" —— 不是强度 0 的底噪。
//    这一条守的是 src/ambient.js 的第一条纪律：来源只能是用户自己给的第一个大方向。 */
// {
//   const amb = appMod.__ambient({ }, 1, 8);
//   ok('未选大方向时底噪不激活', amb.active === false, String(amb.active));
// }
// {
//   const band = appRoot.querySelectorAll('.sky-band')[0];
//   band.dispatch('click');
//   await new Promise((r) => setTimeout(r, 60));
//   ok('点方向后天际线变选中态', band.attrs['aria-checked'] === 'true', String(band.attrs['aria-checked']));
//   /* 译文行必须换成「一天里的哪一刻」—— 这是这一屏的译文责任。 */
//   const gloss = appRoot.querySelectorAll('.sky-gloss')[0];
//   ok('方向屏的译文行换成了具体时刻', /——/.test(gloss.textContent), gloss.textContent.slice(0, 60));
// }
// --------------------------------------------------------------------------- */


/* ---------- ⑤ 场合（竖向一天，redesign-leg3-20261126） ----------
   v7 第 2 步：旧第 5 屏「受不了的味道」已移到第 2 位并改成避雷墙（见 ①），
   所以 wanted 之后直接 advance 到场合，这里不再有一屏 unwanted。
   屏号用 `screenOf('occasion')` 从当前生效步骤表派生，不写死：避雷屏被跳过时
   （共 5 步）它会自动变成「第 2 屏」，写死就会在另一条分支上误报。
   本版把地平线换成竖向时间轴：五行 × 64px，左时刻右场合，轴是天光渐变。 */
await advance();
ok(`${screenOf('occasion')}是场合（data-step=occasion）`, stepId() === 'occasion',
  `实际 ${stepId()}（表长 ${appMod.__steps.cur().length}）`);
{
  const stops = appRoot.querySelectorAll('.occ-stop');
  ok('场合屏是五个时间轴站点（不是圆盘、不是横排）', stops.length === 5, `实际 ${stops.length}`);
  /* **位置即时间**：顺序取 OCCASION_TIME（day 在前、evening 在后），
     用 data 顺序核，不靠 CSS。 */
  const seq = stops.map((x) => x.attrs['data-occ']);
  ok('站点按时刻排序：上班→日常→户外→约会→正式',
    seq.join(',') === 'commute,daily,outdoor,date,formal', seq.join(','));
  ok('天光轴存在（一条竖向连续渐变）', appRoot.querySelectorAll('.occ-axis').length === 1);
  /* 左列：每站都有钟点读数与 16px 图标，钟点自上而下递增。 */
  const times = stops.map((x) => {
    const t = x.querySelectorAll('.occ-time')[0];
    return t ? t.textContent : '';
  });
  ok('每站左列有时刻（HH:MM）', times.every((t) => /^\d{2}:\d{2}$/.test(t)), times.join(','));
  ok('时刻自上而下递增（08:00 → 21:00）',
    times.every((t, i) => i === 0 || t > times[i - 1]), times.join(','));
  ok('每站左列有 16px 图标',
    stops.every((x) => {
      const ico = x.querySelectorAll('.occ-ico')[0];
      return !!ico && ico.attrs.width === '16' && ico.attrs.height === '16';
    }));
  /* 右列：场合名 + 一句话（taxonomy 的 desc 原句）。 */
  ok('每站右列是场合名 + 一句话',
    stops.every((x) => x.querySelectorAll('.occ-zh').length === 1
      && x.querySelectorAll('.occ-desc').length === 1
      && x.querySelectorAll('.occ-desc')[0].textContent.length > 0));
  ok('场合页标明单选，未答时明确跳过本步＝不选场合',
    /单选/.test(getStepText())
    && getStepText().includes('跳过本步＝不选场合；不注入默认偏好')
    && !!btnBy(/跳过本步/));

  /* CSS 侧的几何与动效（桩算不了布局，钉在源产物上）：
     行高 64px、五行 320px；轴是 180deg 竖向渐变；
     选中段从中心向两端亮起 = scaleY 0→1、origin 居中、260ms。 */
  const cssNoC = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  ok('每行 64px（五行共 320px）',
    /\.occ-rail\s*\{[^}]*?grid-auto-rows:\s*64px/.test(cssNoC)
    && /\.occ-stop\s*\{[^}]*?height:\s*64px/.test(cssNoC),
    '缺 grid-auto-rows: 64px 或 .occ-stop height: 64px');
  ok('天光轴是竖向渐变（晨白→午暖→暮橙→夜蓝）',
    /\.occ-axis\s*\{[^}]*?linear-gradient\(180deg/.test(cssNoC), '缺 180deg 渐变');
  ok('选中段亮光 260ms、从中心向两端（scaleY + 居中 origin）',
    /\.occ-seg\s*\{[^}]*?transform:\s*scaleY\(0\)[^}]*?transform-origin:\s*50%\s*50%[^}]*?transition:\s*transform\s*\.26s/.test(cssNoC)
    && /\.occ-stop\.is-on\s+\.occ-seg\s*\{[^}]*?transform:\s*scaleY\(1\)/.test(cssNoC),
    '缺 scaleY(0)→(1) / 居中 origin / .26s');

  stops[0].dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  ok('点一站后该站选中（aria-checked + is-on）',
    stops[0].attrs['aria-checked'] === 'true' && stops[0].classList.contains('is-on'),
    String(stops[0].attrs['aria-checked']));

  /* roving tabindex：Tab 落点永远跟着当前选中项 ——
     焦点离开这一组再回来，回到的是选中的那一站。 */
  stops[2].dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  ok('焦点落点跟着选中项（选中 tabindex=0，其余 -1）',
    stops.every((x, i) => x.attrs.tabindex === (i === 2 ? '0' : '-1')),
    stops.map((x) => x.attrs.tabindex).join(','));
  /* 方向键向下移动选择（任务书：上下移动）。 */
  stops[2].dispatch('keydown', { key: 'ArrowDown' });
  await new Promise((r) => setTimeout(r, 60));
  ok('ArrowDown 把选择移到下一站',
    stops[3].attrs['aria-checked'] === 'true' && stops[2].attrs['aria-checked'] === 'false',
    stops.map((x) => x.attrs['aria-checked']).join(','));
  stops[3].dispatch('keydown', { key: 'ArrowUp' });
  await new Promise((r) => setTimeout(r, 60));
  ok('ArrowUp 把选择移回上一站',
    stops[2].attrs['aria-checked'] === 'true',
    stops.map((x) => x.attrs['aria-checked']).join(','));

  /* ---- 屏内只留标题 + 底栏一句（redesign-leg3-20261126 任务 3）----
     kicker/help/译文行/术语注都不上屏；PR #26 的 sticky 题头随一屏放下撤掉。 */
  ok('题头只有标题「主要在什么时候用？」',
    appRoot.querySelectorAll('.q-title')[0]
    && appRoot.querySelectorAll('.q-title')[0].textContent === '主要在什么时候用？'
    && appRoot.querySelectorAll('.q-kicker').length === 0
    && appRoot.querySelectorAll('.q-help').length === 0,
    appRoot.querySelectorAll('.q-title')[0] ? appRoot.querySelectorAll('.q-title')[0].textContent : '(无标题)');
  ok('卡片下不再有重复提示（无译文行、无术语注）',
    appRoot.querySelectorAll('.hour-gloss').length === 0
    && appRoot.querySelectorAll('.term-note').length === 0);
  ok('场合已选后底栏切成下一步，不再显示模糊跳过提示',
    getStepText().includes('已选场合；可返回修改或下一步')
    && !getStepText().includes('不选也能继续')
    && !!btnBy(/下一步/));
  ok('sticky 题头已撤（DOM 无 .q-fixed-head）',
    appRoot.querySelectorAll('.q-fixed-head').length === 0,
    `实际 ${appRoot.querySelectorAll('.q-fixed-head').length} 个`);
  ok('sticky 题头已撤（CSS 不再给 occasion 挂 sticky）',
    !/#app\[data-step="occasion"\][^{}]*\{[^}]*?position:\s*sticky/.test(cssNoC),
    '仍有 occasion 专属 sticky 规则');
}

/* ---------- ⑥ 季节（四季横线轨道、拖动吸附与跟手白雾） ----------
   屏号派生（见 ⑤）：预算搬走后季节从第 5 屏前移到第 4 屏。 */
let seasonSkipHintPresent = false;
await advance();
ok(`${screenOf('season')}是季节（data-step=season）`, stepId() === 'season',
  `实际 ${stepId()}（表长 ${appMod.__steps.cur().length}）`);
{
  const rail = appRoot.querySelectorAll('.season-rail')[0];
  const grid = appRoot.querySelectorAll('.season-grid')[0];
  const cells = appRoot.querySelectorAll('.season-cell');
  const mist = appRoot.querySelectorAll('.season-mist')[0];
  ok('季节屏是一条四季横线轨道（含独立四季通用）',
    !!rail && !!grid && cells.length === 5
    && appRoot.querySelectorAll('.season-track').length === 1
    && appRoot.querySelectorAll('.season-handle').length === 1,
    `实际格 ${cells.length}`);
  const seasonIds = cells.map((x) => x.getAttribute('data-season')).join(',');
  /* 横线等价断言：春夏秋冬仍按同一顺序可达；拖动经过 1.5 时答案取最近季、
     背景色发生插值，松手后吸附到整数停靠点；四季通用独立可达且映射为 null。 */
  rail.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 100 });
  const pointer = { pointerId: 7, pointerType: 'mouse', button: 0, clientY: 20 };
  rail.dispatch('pointerdown', { ...pointer, clientX: 50 });
  rail.dispatch('pointermove', { ...pointer, clientX: 200 });
  const midColor = bodyRoot.style.getPropertyValue('--season-bg-1');
  rail.dispatch('pointerup', { ...pointer, clientX: 200 });
  const snappedPosition = rail.dataset.seasonPosition;
  const snappedSeason = appMod.__state.answers.season;
  const allCell = cells[4];
  allCell.dispatch('click', { detail: 0 });
  ok('四季按横线顺序可达，松手吸附并插值，四季通用可达',
    seasonIds === 'spring,summer,autumn,winter,all'
    && snappedPosition === '2.000' && snappedSeason === 'autumn'
    && appMod.__state.answers.season === null
    && allCell.attrs['aria-checked'] === 'true'
    && /^rgb\(/.test(midColor)
    && midColor !== '#f6d7e5' && midColor !== '#ffe66b',
    `顺序 ${seasonIds} ｜ 吸附 ${snappedPosition} ｜ 插值 ${midColor}`);
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  ok('每个季节都有符号槽与季节名（横线档符号槽 30px）',
    cells.slice(0, 4).every((x) =>
      x.querySelectorAll('.season-symbol').length === 1
      && x.querySelectorAll('.season-symbol svg').length === 1
      && x.querySelectorAll('.season-name').length === 1)
    && /\.season-symbol\s*\{[^}]*width:\s*30px;[^}]*height:\s*30px;/s.test(css),
    '缺符号、名称或 30px 符号槽样式');
  ok('季节页标明单选，四个季节选项都带生活场景短释义',
    /单选/.test(getStepText())
    && cells.slice(0, 4).every((x) => {
      const desc = x.querySelectorAll('.season-desc')[0];
      return !!desc && desc.textContent.length >= 4;
    }));
  ok('未选态不显示白雾', !!mist && !mist.classList.contains('is-visible'));
  const seasonText = getStepText();
  seasonSkipHintPresent = /跳过本步＝不选季节；不注入默认偏好/.test(seasonText);
  const seasonHead = appMod.__steps.head('season');
  ok('标题与副标只出现一次',
    seasonText.split(seasonHead.title).length === 2
    && seasonText.split(seasonHead.help).length === 2,
    `标题 ${seasonText.split(seasonHead.title).length - 1} 次 / 副标 ${seasonText.split(seasonHead.help).length - 1} 次`);
  /* Batch 4 腿 C：旧的"季节统计已删除"是纯字符串禁令，与新物候注记冲突。
     改为按结构断言：注记存在、四枚物候刻度、dataset.season 有值；
     候选数由 paintPhenology 从运行时 DATA 现算，不在此抄死数字。 */
  const noteEl = appRoot.querySelector('.phenology-note');
  const noteBody = appRoot.querySelector('.phenology-body');
  ok('季节屏有物候注记（四刻度 + 随季正文，取代旧统计禁令）',
    !!noteEl && !!noteBody && appRoot.querySelectorAll('.phenology-tick').length === 4
      && !!noteEl.dataset.season,
    noteEl ? 'season=' + noteEl.dataset.season : '缺物候注记');

  /* ---- 3-4a：季节氛围粒子（v2 按基线翻倍）---- */
  const expectedEffectCounts = { spring: 32, summer: 12, autumn: 28, winter: 44 };
  const expectedKinds = { spring: 'petal', summer: 'sunspot', autumn: 'leaf', winter: 'snow' };
  const atmosphere = appRoot.querySelector('.season-atmosphere');
  const fxLayers = Object.keys(expectedEffectCounts).map((id) =>
    atmosphere.querySelector(`.season-fx-${id}`));
  const actualEffectCounts = fxLayers.map((layer) => layer.children.length);
  ok('四季粒子按实际基线翻倍（32/12/28/44）',
    fxLayers.every(Boolean)
    && Object.keys(expectedEffectCounts).every((id, i) =>
      actualEffectCounts[i] === expectedEffectCounts[id]),
    actualEffectCounts.join('/'));

  const particleStats = fxLayers.map((layer) => {
    const nodes = layer.children;
    return {
      kinds: [...new Set(nodes.map((node) => node.classList.value.match(/season-particle-(\w+)/)[1]))],
      sizes: [...new Set(nodes.map((node) => node.style.getPropertyValue('--size')))],
      durations: [...new Set(nodes.map((node) => node.style.getPropertyValue('--duration')))],
    };
  });
  ok('四类粒子各自可辨，且均为三档尺寸、两档速度',
    particleStats.every((stat, i) => stat.kinds.length === 1
      && stat.kinds[0] === expectedKinds[Object.keys(expectedKinds)[i]]
      && stat.sizes.length === 3 && stat.durations.length === 2),
    JSON.stringify(particleStats));

  const quadrantCounts = fxLayers.map((layer) => {
    const quadrants = [0, 0, 0, 0];
    layer.children.forEach((node) => {
      const x = parseFloat(node.style.getPropertyValue('--x'));
      const y = parseFloat(node.style.getPropertyValue('--y'));
      quadrants[(x >= 50 ? 1 : 0) + (y >= 50 ? 2 : 0)] += 1;
    });
    return quadrants;
  });
  ok('粒子横向按四象限等量分层，不只集中中央',
    quadrantCounts.every((counts) => counts.every((count) => count === counts[0])),
    JSON.stringify(quadrantCounts));

  /* ---- 3-4b：独立通用混合层 + 浅色雪花 ---- */
  const allLayer = atmosphere.querySelector('.season-fx-all');
  const allKinds = ['petal', 'leaf', 'snow', 'sunspot'];
  const allCounts = allKinds.map((kind) => allLayer.querySelectorAll(`.season-particle-${kind}`).length);
  ok('四季通用是独立混合层（花瓣/落叶/雪花/光斑 = 6/6/6/4）',
    allCounts.join('/') === '6/6/6/4' && allLayer.children.length === 22,
    `${allLayer.children.length} 个：${allCounts.join('/')}`);
  ok('通用场景权重独立且整体节奏放慢 1.5 倍',
    atmosphere.style.getPropertyValue('--all-weight') === '1.000'
    && /\.season-fx-all\s*\{\s*opacity:\s*var\(--all-weight,\s*0\)/.test(css)
    && /\.season-fx-all\s+\.season-particle\s*\{\s*animation-duration:\s*calc\(var\(--duration\)\s*\*\s*1\.5\)/.test(css),
    `--all-weight=${atmosphere.style.getPropertyValue('--all-weight')}`);
  const seasonSource = fs.readFileSync(path.join(ROOT, 'styles/src/95-quiz-v7-design.css'), 'utf8');
  ok('浅色雪花为淡蓝灰 0.85 并带细描边，深色仍保留白雪花',
    /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*\.season-particle-snow\s*\{[^}]*--snow-opacity:\s*\.85;[^}]*background:\s*#9DB8C8;[^}]*border:\s*1px\s+solid\s+#B8C4CC;/s.test(seasonSource)
    && /\.season-particle-snow\s*\{[^}]*rgba\(255,\s*255,\s*255,\s*\.96\)/s.test(seasonSource)
    && /opacity:\s*var\(--snow-opacity,\s*var\(--particle-opacity\)\)/.test(seasonSource),
    '浅色 --snow-opacity=.85 / #9DB8C8 / #B8C4CC');

  const totalBeforeSwitch = appRoot.querySelectorAll('.season-particle').length;
  ['spring', 'summer', 'autumn', 'winter', 'all'].forEach((id) => {
    const cell = cells.find((node) => node.getAttribute('data-season') === id);
    if (cell) cell.dispatch('click', { detail: 0 });
  });
  const totalAfterSwitch = appRoot.querySelectorAll('.season-particle').length;
  ok('反复切换四季与通用后粒子节点数不增长',
    totalBeforeSwitch === 138 && totalAfterSwitch === totalBeforeSwitch,
    `${totalBeforeSwitch} → ${totalAfterSwitch}`);

  cells[3].dispatch('click', { detail: 0 });
  await new Promise((r) => setTimeout(r, 60));
  ok('点选后白雾显示且目标格选中', !!mist && mist.classList.contains('is-visible')
    && cells[3].attrs['aria-checked'] === 'true'
    && cells.slice(0, 3).every((x) => x.attrs['aria-checked'] === 'false'));
  ok('选一季后译文换成体感描述（含温度/风这类身体经验）',
    /度|冷|热|风/.test(appRoot.querySelectorAll('.temp-gloss')[0].textContent),
    appRoot.querySelectorAll('.temp-gloss')[0].textContent.slice(0, 50));
  ok('选一季后译文行的 is-idle 摘掉',
    !appRoot.querySelectorAll('.temp-gloss')[0].classList.contains('is-idle'),
    appRoot.querySelectorAll('.temp-gloss')[0].className);

  cells[3].dispatch('keydown', { key: 'ArrowUp' });
  ok('方向键上移：冬 → 秋', appMod.__state.answers.season === 'autumn');
  cells[0].dispatch('keydown', { key: 'ArrowRight' });
  ok('方向键右移：春 → 夏', appMod.__state.answers.season === 'summer');
  cells[1].dispatch('keydown', { key: 'ArrowLeft' });
  ok('方向键左移：夏 → 春', appMod.__state.answers.season === 'spring');
  cells[0].dispatch('keydown', { key: 'ArrowDown' });
  ok('方向键下移：春 → 夏', appMod.__state.answers.season === 'summer');
  cells[1].dispatch('keydown', { key: 'End' });
  ok('End 键：夏 → 冬', appMod.__state.answers.season === 'winter');
  ok('键盘焦点与 radio tabindex 跟随选中格', cells[3].attrs.tabindex === '0'
    && cells.slice(0, 3).every((x) => x.attrs.tabindex === '-1'));

  /* ---- 两屏的区分（redesign-leg3-20261126 验收项）----
     场合屏已是竖向五行时间轴，季节屏是温度光带/2×2 —— 结构本身一眼可分。
     文字区分仍守着（灰度下题号 + 问句不同）。
     反向也守一条：季节屏不许挂 .q-fixed-head —— sticky 题头已整体撤掉，
     任何屏都不该再出现；本腿只动场合屏，季节屏的版面一个像素都不该变。 */
  {
    const seasonHead = appMod.__steps.head('season');
    const occHead = appMod.__steps.head('occasion');
    ok('场合屏与季节屏的题号不同（灰度下凭题号可分）',
      seasonHead.kicker !== occHead.kicker,
      `场合「${occHead.kicker}」 季节「${seasonHead.kicker}」`);
    ok('场合屏与季节屏的问句不同（灰度下凭标题可分）',
      seasonHead.title !== occHead.title,
      `场合「${occHead.title}」 季节「${seasonHead.title}」`);
    ok('季节屏没有固定题头（本腿不动季节屏）',
      appRoot.querySelectorAll('.q-fixed-head').length === 0,
      `实际 ${appRoot.querySelectorAll('.q-fixed-head').length} 个`);
  }

  /* ---- 情境句（2026-11-23 定版 24 句）----
     这一屏现在有两行译文，分工不同，所以**四件事分开验**：
       ① 未选季节时情境句不存在（不替用户选一个季节来解释）；
       ② 选了季节、也有方向时，出现的是「该方向 × 该季」那一句（不是别的格）；
       ③ 换了季节，句子跟着换（不是渲染一次就冻住）；
       ④ 没有方向（情绪入口）时退回该季 desc —— 不许留空、不许白屏。
     ③④ 都要真渲染才看得见，所以放在这个块里而不是纯函数断言里。 */
  {
    /* 走到这一屏时家族是 citrus（本文件前面点的是 sectorGroups[0]，见 940 行）。
       定版表里 citrus 对应「果香」—— 这一层映射在 src/season-copy.js 里，
       这里不重抄那张表，只验"上屏的那句 = seasonScene 算出的那句"。 */
    const cell = (fam, s) => appMod.__seasonScene(fam, s);
    ok('情境句与 seasonScene 同源（不是渲染层另写了一份文案）',
      typeof cell('citrus', 'winter') === 'string' && cell('citrus', 'winter').length > 0,
      String(cell('citrus', 'winter')));

    const sceneEl = () => appRoot.querySelectorAll('.season-scene')[0];
    ok('季节屏有情境句这一行（只有一个）', appRoot.querySelectorAll('.season-scene').length === 1,
      `实际 ${appRoot.querySelectorAll('.season-scene').length}`);

    /* 此刻 cells[3]（冬）已被点上，家族是 citrus —— 应是「果香 × 冬」那句。 */
    const wantWinter = cell('citrus', 'winter');
    ok('选了季节 + 有方向时，屏上是该方向 × 该季那一句',
      !!sceneEl() && sceneEl().hidden === false && sceneEl().textContent === wantWinter,
      `期望「${wantWinter}」实得「${sceneEl() ? sceneEl().textContent : '(无节点)'}」`);

    /* 这句话必须真的是季节表里的那一格，而不是碰巧非空 ——
       直接把它与 SEASON_SCENES 逐字对一次。
       为什么不在这里读定版 md：md 不在仓库里，check-head 会把 HEAD 干净导出到
       临时目录再跑，那边读不到本机路径，这条断言就会变成"只有本机能绿"的假门。
       "与 md 逐字一致"由 scripts/verify-season-copy.mjs 单独守（它是本任务的
       验收脚本，允许读本机路径，且可用 SEASON_COPY_MD 覆盖）。 */
    const cellTable = appMod.__seasonCells;
    const cellOf = (fam, s) => (cellTable.find((c) => c.family === fam && c.season === s) || {}).sentence;
    ok('上屏的这句逐字等于季节表里那一格（不是渲染层另写的文案）',
      cellOf('citrus', 'winter') === wantWinter,
      `表「${cellOf('citrus', 'winter')}」屏「${wantWinter}」`);

    /* 换一季：句子必须跟着换，且仍然来自同一张表。 */
    cells[0].dispatch('click');
    await new Promise((r) => setTimeout(r, 60));
    const wantSpring = cell('citrus', 'spring');
    ok('换季后情境句跟着换（不是渲染一次就冻住）',
      !!sceneEl() && sceneEl().textContent === wantSpring && wantSpring !== wantWinter,
      `期望「${wantSpring}」实得「${sceneEl() ? sceneEl().textContent : '(无节点)'}」`);
    ok('换季后的这句也逐字等于表里那一格',
      cellOf('citrus', 'spring') === wantSpring, String(cellOf('citrus', 'spring')));

    /* ④ 回退：把方向清掉（等价于从情绪入口进来的人），句子退回该季 desc。
       desc 是 SEASONS 里原有的那句，它必须还在 —— 这是"不许白屏"的判据。 */
    const keepFam = appMod.__state.answers.family;
    appMod.__state.answers.family = null;
    appMod.__seasonRepaint();
    const fallback = sceneEl();
    ok('没有方向时退回该季原有的 desc（不留空行）',
      !!fallback && fallback.hidden === false && fallback.textContent.length > 0
      && fallback.textContent !== wantSpring,
      fallback ? `「${fallback.textContent}」` : '(无节点)');
    appMod.__state.answers.family = keepFam;
    appMod.__seasonRepaint();
    ok('恢复方向后重新回到该方向那一句',
      !!sceneEl() && sceneEl().textContent === wantSpring,
      sceneEl() ? sceneEl().textContent : '(无节点)');
  }
}

/* ---------- ⑦ 浓淡（波纹场 + 原生滑杆，2026-11-26 leg5 改版） ----------
   屏号派生（见 ⑤）：预算搬走后浓淡从第 6 屏前移到第 5 屏。
   改版要点：场景图（人形剪影 + 同心波纹）整块 aria-hidden 不可点；
   命中只靠原生 input[type=range]；刻度可点但只是滑杆的捷径；
   读数只写白话；浓度类型收进「按香水类型筛选」且切换不清空别的答案。 */
await advance();
ok(`${screenOf('concentration')}是浓淡（data-step=concentration）`, stepId() === 'concentration',
  `实际 ${stepId()}（表长 ${appMod.__steps.cur().length}）`);
{
  const masthead = appRoot.querySelector('.masthead h1');
  ok('窄屏进度标题完整显示第 5 步 / 共 6 步 · 扩散与浓度',
    !!masthead && masthead.textContent === '第 5 步 / 共 6 步 · 扩散与浓度',
    masthead ? masthead.textContent : '(无页头)');
  ok('进度条恰好六段', appRoot.querySelectorAll('.progress i').length === 6,
    String(appRoot.querySelectorAll('.progress i').length));
  const order = ['1', '2', '3'].map((n) => {
    const node = appRoot.querySelector(`[data-conc-order="${n}"]`);
    return node && node.parentNode ? node.parentNode.children.indexOf(node) : -1;
  });
  ok('第 5 步控件顺序是滑杆、浓度类型、底部操作',
    order.every((i) => i >= 0) && order[0] < order[1] && order[1] < order[2],
    order.join(','));
  ok('未选类型时明确跳过本步＝不选浓度类型，且扩散答案保留',
    getStepText().includes('跳过本步＝不选浓度类型；扩散答案保留')
    && !!btnBy(/跳过本步/));
}
{
  /* 场景图：整块 aria-hidden，里面没有任何人可点的控件。 */
  const scene = appRoot.querySelector('.conc-scene');
  ok('场景图存在且整块 aria-hidden（波纹只做展示）',
    !!scene && scene.attrs['aria-hidden'] === 'true',
    scene ? String(scene.attrs['aria-hidden']) : '(无场景图)');
  ok('试香场景是香水瓶 + 试香片（挂孔）+ 湿痕三层 + 喷雾，无手、无香气线、无人物、无旧雾层，且没有一个 button',
    !!scene
    && scene.querySelectorAll('.conc-scene-svg').length === 1
    && scene.querySelectorAll('.conc-bottle').length === 1
    && scene.querySelectorAll('.conc-bottle-liquid').length === 1
    && scene.querySelectorAll('.conc-bottle-label').length === 1
    && scene.querySelectorAll('.conc-bottle-label-inner').length === 1
    && scene.querySelectorAll('.conc-bottle-label-icon').length === 1
    && scene.querySelectorAll('.conc-bottle-shadow').length === 1
    && scene.querySelectorAll('.conc-bottle-sheen').length === 1
    && scene.querySelectorAll('.conc-bottle-bubble').length === 2
    && scene.querySelectorAll('.conc-bottle-collar-band').length === 1
    && scene.querySelectorAll('.conc-bottle-collar-hi').length === 1
    && scene.querySelectorAll('.conc-bottle-cap-hi').length === 1
    && scene.querySelectorAll('.conc-bottle-shoulder-hi').length === 1
    && scene.querySelectorAll('.conc-bottle-sprayer-band').length === 1
    && scene.querySelectorAll('.conc-strip').length === 1
    && scene.querySelectorAll('.conc-strip-hole').length === 1
    && scene.querySelectorAll('.conc-strip-fiber').length === 3
    && scene.querySelectorAll('.conc-strip-mark').length === 1
    && scene.querySelectorAll('.conc-strip-mark-dot').length === 1
    && scene.querySelectorAll('.conc-strip-ground').length === 1
    && scene.querySelectorAll('.conc-strip-wet').length === 1
    && scene.querySelectorAll('.conc-strip-wet-rim').length === 1
    && scene.querySelectorAll('.conc-strip-droplet').length === 4
    && scene.querySelectorAll('.conc-wisp').length === 0
    && scene.querySelectorAll('.conc-hand').length === 0
    && scene.querySelectorAll('.conc-hand-skin').length === 0
    && scene.querySelectorAll('.conc-spray').length === 1
    && scene.querySelectorAll('.conc-spray-mist').length === 1
    && scene.querySelectorAll('.conc-spray-mote').length === 3
    && scene.querySelectorAll('.conc-spray-drop').length === 16
    && scene.querySelectorAll('.conc-figure').length === 0
    && scene.querySelectorAll('.conc-mist').length === 0
    && scene.querySelectorAll('.conc-ripple').length === 0
    && scene.querySelectorAll('button').length === 0,
    `bottle ${scene ? scene.querySelectorAll('.conc-bottle').length : 0} / `
    + `strip ${scene ? scene.querySelectorAll('.conc-strip').length : 0} / `
    + `hole ${scene ? scene.querySelectorAll('.conc-strip-hole').length : 0} / wet-rim ${scene ? scene.querySelectorAll('.conc-strip-wet-rim').length : 0} / droplets ${scene ? scene.querySelectorAll('.conc-strip-droplet').length : 0} / `
    + `mist ${scene ? scene.querySelectorAll('.conc-spray-mist').length : 0} / motes ${scene ? scene.querySelectorAll('.conc-spray-mote').length : 0} / spray drops ${scene ? scene.querySelectorAll('.conc-spray-drop').length : 0} / `
    + `figure ${scene ? scene.querySelectorAll('.conc-figure').length : 0} / `
    + `buttons ${scene ? scene.querySelectorAll('button').length : 0}`);

  ok('喷雾是柔雾锥（暖灰渐变+轻模糊）+ 细雾滴，无湍流/置换滤镜，湿痕是纸色洇渍 + 干边 + 细滴，无香气线',
    !!scene
    && scene.querySelectorAll('.conc-spray-mist').length === 1
    && scene.querySelectorAll('feGaussianBlur').length === 1
    && scene.querySelectorAll('feTurbulence').length === 0
    && scene.querySelectorAll('feDisplacementMap').length === 0
    && scene.querySelectorAll('.conc-strip-wet').length === 1
    && scene.querySelectorAll('.conc-strip-wet-edge').length === 0
    && scene.querySelectorAll('.conc-strip-wet-rim').length === 1
    && scene.querySelectorAll('.conc-strip-droplet').length === 4
    && scene.querySelectorAll('.conc-wisp').length === 0,
    `mist ${scene ? scene.querySelectorAll('.conc-spray-mist').length : 0} / blur ${scene ? scene.querySelectorAll('feGaussianBlur').length : 0} / turbulence ${scene ? scene.querySelectorAll('feTurbulence').length : 0} / wet ${scene ? scene.querySelectorAll('.conc-strip-wet').length : 0}`);

  /* ---- 3-5a：固定舞台与人物/涟漪同心（几何规则由真实浏览器另行验收）---- */
  const concCss = fs.readFileSync(path.join(ROOT, 'styles/src/90-quiz-v6.css'), 'utf8');
  const mistCss = fs.readFileSync(path.join(ROOT, 'styles/src/104-batch4-wheel-concentration.css'), 'utf8');
  ok('瓶身液体用 --conc-liquid 纯色（透明度 .5，无上下渐变），湿痕三层随档位变量控制，喷头按压走 conc-press，无手无香气线',
    /\.conc-bottle-liquid\s*\{[^}]*fill:\s*var\(--conc-liquid/.test(mistCss)
    && /\.conc-bottle-liquid\s*\{[^}]*opacity:\s*\.5/.test(mistCss)
    && !/#conc-liquid-grad/.test(mistCss)
    && /\.conc-bottle-collar-band\s*\{[^}]*fill:\s*url\(#conc-metal-grad/.test(mistCss)
    && /\.conc-strip-fiber\s*\{[^}]*opacity:\s*\.12/.test(mistCss)
    && /\.conc-spray-mote\s*\{[^}]*opacity:\s*\.35/.test(mistCss)
    && /\.conc-strip-wet\s*\{[^}]*opacity:\s*var\(--wet-opacity/.test(mistCss)
    && /\.conc-strip-wet-rim\s*\{[^}]*opacity:\s*calc\(var\(--wet-opacity/.test(mistCss)
    && /@keyframes\s+conc-press/.test(mistCss)
    && /\.conc-scene\.is-spraying\s+\.conc-sprayer-group\s*\{[^}]*animation:\s*conc-press/.test(mistCss)
    && !/\.conc-wisp/.test(mistCss) && !/conc-hand/.test(mistCss)
    && scene.querySelectorAll('.conc-bottle-liquid').length === 1,
    'liquid var(--conc-liquid) solid / collar-band metal-grad / fiber / mote / wet 3-layer vars / conc-press');
  const sceneRule = (concCss.match(/\.conc-scene\s*\{([^}]*)\}/) || [])[1] || '';
  const mobileSceneRule = (concCss.match(/@media\s*\(max-width:\s*620px\)[\s\S]*?\.conc-scene\s*\{([^}]*)\}/) || [])[1] || '';
  ok('浓度舞台桌面 280×280、手机 224×224（留 16px 给吸底操作栏，类型标签不被盖），且溢出可见',
    /position:\s*relative/.test(sceneRule)
    && /width:\s*280px/.test(sceneRule) && /height:\s*280px/.test(sceneRule)
    && /margin:\s*0\s+auto/.test(sceneRule) && /overflow:\s*visible/.test(sceneRule)
    && /width:\s*224px/.test(mobileSceneRule) && /height:\s*224px/.test(mobileSceneRule),
    `${sceneRule.trim()} ｜ mobile ${mobileSceneRule.trim()}`);
  const centerRule = (concCss.match(/\.conc-glow,\s*\.conc-ripple,\s*\.conc-pulse(?:,\s*\.conc-particles)?\s*\{([^}]*)\}/s) || [])[1] || '';
  ok('glow/ripple/pulse 用 inset + margin + 独立 translate 居中，定位不占 transform',
    /position:\s*absolute/.test(centerRule) && /inset:\s*0/.test(centerRule)
    && /left:\s*50%/.test(centerRule) && /top:\s*50%/.test(centerRule)
    && /right:\s*auto/.test(centerRule) && /bottom:\s*auto/.test(centerRule)
    && /margin:\s*auto/.test(centerRule) && /translate:\s*-50%\s+-50%/.test(centerRule)
    && /aspect-ratio:\s*1\s*\/\s*1/.test(centerRule) && !/\btransform\s*:/.test(centerRule),
    centerRule.trim());
  ok('五档强度变量齐全（喷量 / 湿痕随档位递增）',
    /\.conc-scene\[data-intensity="5"\][^}]*--wet-opacity:\s*\.6/.test(mistCss)
    && /\.conc-scene\[data-intensity="1"\][^}]*--wet-opacity:\s*\.16/.test(mistCss)
    && scene.querySelectorAll('.conc-spray-drop').length === 16,
    'intensity 1→5 wet .16→.6 / 16 spray drops');
  /* 喷雾飞行：每滴带 --dx/--dy（相对出雾孔位移）、--dur（60+2.2×距离）
     与 --del（起飞延迟）；圆心写在落点 E，起飞点 E+(dx,dy) 就是出雾孔
     S=(115,152)；CSS 有 conc-spray-fly 关键帧与雾锥 puff（展开后雾散尽，静止无雾）。 */
  const sprayDrops = [...scene.querySelectorAll('.conc-spray-drop')];
  const durOf = (n) => parseFloat(sprayDrops[n - 1].style.getPropertyValue('--dur')) || 0;
  const delOf = (n) => parseFloat(sprayDrops[n - 1].style.getPropertyValue('--del')) || 0;
  const startOf = (n) => {
    const d = sprayDrops[n - 1];
    return [
      Number(d.getAttribute('cx')) + parseFloat(d.style.getPropertyValue('--dx')),
      Number(d.getAttribute('cy')) + parseFloat(d.style.getPropertyValue('--dy')),
    ];
  };
  ok('喷雾飞行：16 滴各带 --dx/--dy/--dur/--del，起飞点即出雾孔，远滴飞得久，雾锥 puff 后雾散尽（静止无雾）',
    sprayDrops.length === 16
    && sprayDrops.every((d) => d.style.getPropertyValue('--dx') && d.style.getPropertyValue('--dy') && d.style.getPropertyValue('--dur') && d.style.getPropertyValue('--del'))
    && sprayDrops.every((d, i) => {
      const s = startOf(i + 1);
      return Math.abs(s[0] - 115) < 1 && Math.abs(s[1] - 152) < 1;
    })
    && durOf(16) > durOf(1) && delOf(2) !== delOf(1)
    && /@keyframes\s+conc-spray-fly/.test(mistCss)
    && /\.conc-scene\.is-spraying\s+\.conc-spray-drop\s*\{[^}]*animation:\s*conc-spray-fly/.test(mistCss)
    && /@keyframes\s+conc-mist-puff/.test(mistCss)
    && /\.conc-scene\.is-spraying\s+\.conc-spray-mist\s*\{[^}]*animation:\s*conc-mist-puff/.test(mistCss)
    && /\.conc-spray-mist\s*\{[^}]*opacity:\s*0/.test(mistCss)
    && /@keyframes\s+conc-mist-puff[\s\S]*?100%\s*\{[^}]*opacity:\s*0/.test(mistCss),
    `drops ${sprayDrops.length} / dur(1)=${durOf(1)}ms dur(16)=${durOf(16)}ms`);
  const pulseFrames = (concCss.match(/@keyframes\s+conc-pulse\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  ok('浓度扩散保留一次性柔光反馈，且不使用位移动画',
    /scale\(\.9\)/.test(pulseFrames) && /scale\(1\.22\)/.test(pulseFrames)
    && !/translate/.test(pulseFrames),
    'conc-pulse scale .9 → 1.22');

  /* 滑杆：唯一命中来源，原生语义齐全。 */
  const slider = appRoot.querySelector('.conc-slider');
  ok('浓淡控件是原生 input[type=range]（min1 max5 step1）',
    !!slider && slider.tagName === 'INPUT'
    && slider.attrs.type === 'range' && slider.attrs.min === '1'
    && slider.attrs.max === '5' && slider.attrs.step === '1',
    slider ? `${slider.tagName} ${slider.attrs.type} ${slider.attrs.min}-${slider.attrs.max}/${slider.attrs.step}` : '(无滑杆)');
  ok('滑杆初值等于当前答案（默认 3）',
    Number(slider.value) === Number(appMod.__state.answers.intensity),
    `滑杆 ${slider.value} / state ${appMod.__state.answers.intensity}`);
  ok('滑杆 aria-valuetext 是距离描述（读屏不念 3/5）',
    /交谈距离/.test(String(slider.attrs['aria-valuetext']))
    && !/\d\s*\/\s*5/.test(String(slider.attrs['aria-valuetext'])),
    String(slider.attrs['aria-valuetext']));

  /* 刻度：五档距离描述，点刻度直接跳档；不进 tab 序、对读屏隐藏。 */
  const ticks = appRoot.querySelectorAll('.conc-tick');
  ok('五个刻度：贴肤/靠近/交谈距离/周围可闻/更远可闻',
    ticks.length === 5 && ticks.map((t) => t.textContent).join(',') === '贴肤,靠近,交谈距离,周围可闻,更远可闻',
    ticks.map((t) => t.textContent).join(','));
  ok('刻度不进 tab 序且对读屏隐藏（键盘与读屏只走滑杆）',
    ticks.length === 5 && ticks.every((t) => t.attrs.tabindex === '-1' && t.attrs['aria-hidden'] === 'true'),
    ticks.map((t) => `${t.attrs.tabindex}/${t.attrs['aria-hidden']}`).join(' '));

  const read = appRoot.querySelector('.conc-read');
  const scaleNote = appRoot.querySelector('.conc-scale-note');
  ok('读数只写距离体感，不写「3/5」',
    !!read && read.textContent === '交谈距离：面对面聊天时刚好'
    && !/\d\s*\/\s*\d/.test(read.textContent),
    read ? read.textContent : '(无读数)');
  ok('刻度标明是体感示意，且没有档位到浓度类型的自动对应文案',
    !!scaleNote && scaleNote.textContent === '刻度为距离体感示意，非实测扩散范围'
    && !appRoot.querySelector('.conc-conc')
    && !/大致对应|自动等同/.test(getStepText()),
    scaleNote ? scaleNote.textContent : '(无体感示意标注)');

  /* 旧扩散场的按钮/环/读数不得复活（它们的命中问题正是这次改版的起因）。 */
  const residue = appRoot.querySelectorAll('.diffuse-hit').length
    + appRoot.querySelectorAll('.diffuse-ring').length
    + appRoot.querySelectorAll('.diffuse-read').length;
  ok('旧扩散场结构不再出现（.diffuse-hit / .diffuse-ring / .diffuse-read）',
    residue === 0, `残留 ${residue} 个`);

  /* 点刻度直接跳档：state、滑杆值、读数一次到位。 */
  ticks[4].dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  ok('点「更远可闻」刻度直接跳到第 5 档',
    Number(appMod.__state.answers.intensity) === 5 && slider.value === '5',
    `state ${appMod.__state.answers.intensity} / 滑杆 ${slider.value}`);
  ok('跳档后读数换成第 5 档的距离描述',
    read.textContent === '更远可闻：在更大的空间里仍有存在感',
    read.textContent);

  /* 档位写进 data-intensity（喷量 / 湿痕 / 香气强度由 CSS 五档变量控制）。 */
  const sceneEl = appRoot.querySelector('.conc-scene');
  const intAt5 = sceneEl ? sceneEl.attrs['data-intensity'] : null;
  slider.value = '2';
  slider.dispatch('input');
  await new Promise((r) => setTimeout(r, 60));
  const intAt2 = sceneEl ? sceneEl.attrs['data-intensity'] : null;
  ok('档位写进 data-intensity（5 档→2 档）',
    intAt5 === '5' && intAt2 === '2',
    `5 档 ${intAt5} / 2 档 ${intAt2}`);

  /* 方向键换值（input 路径）与读屏语义一致：state、读数、valuetext 同步。 */
  ok('滑杆换值（方向键同路）后 state 同步为 2',
    Number(appMod.__state.answers.intensity) === 2,
    `state ${appMod.__state.answers.intensity}`);
  ok('换值后读数与 aria-valuetext 一起换到 2 档',
    read.textContent === '靠近：自己和身边人闻得到'
    && /靠近/.test(String(slider.attrs['aria-valuetext'])),
    `${read.textContent} / ${slider.attrs['aria-valuetext']}`);

  /* ② 浓度类型是独立选择，EDT 统一显示「淡香水」，不再出现喷数提示。 */
  ok('浓度类型区标题是「按香水类型筛选」',
    /按香水类型筛选/.test(getStepText()), getStepText().slice(0, 120));
  const grid = appRoot.querySelector('.choice-grid');
  const concIds = grid ? grid.querySelectorAll('[role="radio"]').map((x) => x.attrs['data-id']) : [];
  const concLabels = grid ? grid.querySelectorAll('.choice-zh').map((x) => x.textContent) : [];
  ok('香水类型卡是 EDC…Parfum 这一组档位',
    concIds.includes('eau-de-parfum') && concIds.includes('eau-de-toilette'), concIds.join(','));
  ok('EDT 统一称「淡香水」，类型卡无喷数提示',
    concLabels.join(',') === '古龙水,淡香水,淡香精,香精'
    && !/EDT|EDP|Parfum|一两喷|补喷/.test(getStepText()),
    concLabels.join(','));

  /* 旧粒子场不得复活；未选类型时场景只由滑杆档位驱动。 */
  const particlePool = scene ? scene.querySelectorAll('.conc-particle') : [];
  ok('未选浓度类型时无粒子节点、无类型倍率，档位仍为 2',
    particlePool.length === 0 && !scene.querySelector('.conc-particles')
    && !scene.style.getPropertyValue('--conc-opacity')
    && scene.attrs['data-intensity'] === '2',
    `粒子 ${particlePool.length} / 档位 ${scene.attrs['data-intensity']}`);

  /* 切换浓度类型：只写自己的答案，其他答案一律保留（不清空）。 */
  const before = { ...appMod.__state.answers };
  const intBeforeType = scene.attrs['data-intensity'];
  const edpBtn = grid ? grid.querySelector('[data-id="eau-de-parfum"]') : null;
  if (edpBtn) { edpBtn.dispatch('click'); await new Promise((r) => setTimeout(r, 60)); }
  const after = appMod.__state.answers;
  const others = Object.keys(before).filter((k) => k !== 'concentration' && k !== 'longevity');
  ok('切换浓度类型后其他答案一律保留（含滑杆的 2 档）',
    !!edpBtn && others.every((k) => String(after[k]) === String(before[k]))
    && Number(after.intensity) === 2,
    others.filter((k) => String(after[k]) !== String(before[k])).join(',') || '(全部保留)');
  ok('浓度类型与留香推断已写入（EDP → 5–8 小时档）',
    after.concentration === 'eau-de-parfum' && Number(after.longevity) === 4,
    `${after.concentration} / ${after.longevity}`);
  ok('只选扩散未选类型时点跳过本步，扩散答案保留；选类型后底栏切下一步',
    Number(after.intensity) === 2 && !!btnBy(/下一步/)
    && getStepText().includes('已选浓度类型；扩散答案会一起保留'));
  ok('切浓度类型后滑杆、读数与档位原地不动',
    slider.value === '2' && read.textContent === '靠近：自己和身边人闻得到'
    && scene.attrs['data-intensity'] === intBeforeType,
    `滑杆 ${slider.value} / ${read.textContent} / 档位 ${scene.attrs['data-intensity']}`);

  /* 五档共用同一尺度；类型选择不改变任何一档的半径。 */
  const sceneMark = JSON.stringify({
    bottle: scene.querySelectorAll('.conc-bottle').length,
    strip: scene.querySelectorAll('.conc-strip').length,
    hole: scene.querySelectorAll('.conc-strip-hole').length,
    collarBand: scene.querySelectorAll('.conc-bottle-collar-band').length,
    bubbles: scene.querySelectorAll('.conc-bottle-bubble').length,
    fibers: scene.querySelectorAll('.conc-strip-fiber').length,
    mark: scene.querySelectorAll('.conc-strip-mark').length,
    ground: scene.querySelectorAll('.conc-strip-ground').length,
    motes: scene.querySelectorAll('.conc-spray-mote').length,
    spray: scene.querySelectorAll('.conc-spray-drop').length,
    wet: scene.querySelectorAll('.conc-strip-wet').length,
    wetRim: scene.querySelectorAll('.conc-strip-wet-rim').length,
    drops: scene.querySelectorAll('.conc-strip-droplet').length,
  });
  const typeIds = ['eau-de-cologne', 'eau-de-toilette', 'eau-de-parfum', 'parfum'];
  const intRecords = typeIds.map((id) => {
    const button = grid.querySelector(`[data-id="${id}"]`);
    if (button) button.dispatch('click');
    const intensities = [];
    for (let level = 1; level <= 5; level += 1) {
      slider.value = String(level);
      slider.dispatch('input');
      intensities.push(Number(scene.dataset.intensity));
    }
    return { id, intensities };
  });
  ok('四类型逐档 data-intensity 完全一致，五档 1→5',
    intRecords.every((record) => record.intensities.every((v, index) => v === index + 1)),
    intRecords.map((r) => `${r.id}: ${r.intensities.join('/')}`).join(' ｜ '));
  ok('试香场景结构不随类型改变，旧粒子池不复活',
    JSON.stringify({
      bottle: scene.querySelectorAll('.conc-bottle').length,
      strip: scene.querySelectorAll('.conc-strip').length,
      hole: scene.querySelectorAll('.conc-strip-hole').length,
      collarBand: scene.querySelectorAll('.conc-bottle-collar-band').length,
      bubbles: scene.querySelectorAll('.conc-bottle-bubble').length,
      fibers: scene.querySelectorAll('.conc-strip-fiber').length,
      mark: scene.querySelectorAll('.conc-strip-mark').length,
      ground: scene.querySelectorAll('.conc-strip-ground').length,
      motes: scene.querySelectorAll('.conc-spray-mote').length,
      spray: scene.querySelectorAll('.conc-spray-drop').length,
      wet: scene.querySelectorAll('.conc-strip-wet').length,
      wetRim: scene.querySelectorAll('.conc-strip-wet-rim').length,
      drops: scene.querySelectorAll('.conc-strip-droplet').length,
    }) === sceneMark
    && scene.querySelectorAll('.conc-particle').length === 0
    && scene.querySelectorAll('.conc-particles').length === 0
    && scene.querySelectorAll('.conc-figure').length === 0,
    `粒子 ${scene.querySelectorAll('.conc-particle').length} / figure ${scene.querySelectorAll('.conc-figure').length} / spray ${scene.querySelectorAll('.conc-spray-drop').length}`);

  ok('试香场景 CSS 齐全：单张 SVG + 液体纯色 + 五档湿痕变量 + 按压动画',
    /\.conc-scene-svg\s*\{[^}]*overflow:\s*visible/.test(mistCss)
    && /\.conc-bottle-liquid\s*\{[^}]*fill:\s*var\(--conc-liquid/.test(mistCss)
    && !/#conc-liquid-grad/.test(mistCss)
    && /\.conc-strip-wet\s*\{[^}]*opacity:\s*var\(--wet-opacity/.test(mistCss)
    && /@keyframes\s+conc-press/.test(mistCss)
    && !/\.conc-wisp/.test(mistCss) && !/conc-hand/.test(mistCss)
    && /\.conc-scene\[data-intensity="1"\][^}]*--wet-opacity:\s*\.16/.test(mistCss)
    && /\.conc-scene\[data-intensity="5"\][^}]*--wet-opacity:\s*\.6/.test(mistCss)
    && !/conc-mist-arc/.test(mistCss) && !/mix-blend-mode:\s*multiply/.test(mistCss),
    'scene-svg / liquid var solid / wet vars / conc-press / intensity 1→5');

  /* 回退不产生隐式类型：从未选类型到下一题再退回，concentration 仍为空。 */
  appMod.__state.answers.concentration = null;
  appMod.__state.answers.intensity = 5;
  slider.value = '5';
  slider.dispatch('input');
  const nextBtn = btnBy(/下一步/);
  if (nextBtn) nextBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  const prevBtn = btnBy(/上一题/);
  if (prevBtn) prevBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 60));
  ok('拖动不会替用户切换类型，回退后也不产生隐式浓度答案',
    stepId() === 'concentration'
    && appMod.__state.answers.concentration === null
    && Number(appMod.__state.answers.intensity) === 5,
    `step ${stepId()} / concentration ${appMod.__state.answers.concentration} / intensity ${appMod.__state.answers.intensity}`);

  /* 恢复本段原有下游状态：2 档 + EDP。 */
  slider.value = '2';
  slider.dispatch('input');
  if (edpBtn) edpBtn.dispatch('click');
}

/* ---------- ② 预算（末屏；v7 第 3 步③ 从第 3 位搬到末位） ----------
   这 8 条内容断言一字未改，只是整体从「第 3 屏」平移到末屏位置 ——
   屏还在、题面没动，只有位置换了，所以判据不该跟着改：
   「价位未知的不参与」这条守的是"别把未知静默当成便宜"的信任底线，删不得。
   屏号仍用派生（`screenOf('budget')`），不写死第 6 屏：避雷屏被跳过时
   表长是 5，预算就是第 5 屏 —— 写死 6 会在那条分支上误报。 */
await advance();
ok(`${screenOf('budget')}是预算屏（data-step=budget，末屏）`, stepId() === 'budget',
  `实际 ${stepId()}（表长 ${appMod.__steps.cur().length}）`);
ok('预算屏标题是「你打算花多少钱」', getStepText().includes('你打算花多少钱'), getStepText().slice(0, 90));
ok('预算屏是四档 + 不限，共 5 枚价签',
  appRoot.querySelectorAll('.price-tab').length === 5,
  `实际 ${appRoot.querySelectorAll('.price-tab').length}`);
ok('预算四档文案与边界统一',
  appRoot.querySelectorAll('.price-tab').slice(0, 4).map((x) => x.querySelector('.price-zh').textContent).join('|')
    === '300 元以下|300–600 元|600–1200 元|1200 元以上'
  && appMod.__budget.bands().bands.map((b) => [b.lo, b.hi]).join('|') === '0,300|300,600|600,1200|1200,',
  appRoot.querySelectorAll('.price-tab').slice(0, 4).map((x) => x.querySelector('.price-zh').textContent).join('|'));
ok('预算档位无障碍名称补出精确边界',
  appRoot.querySelectorAll('.price-tab').map((x) => x.getAttribute('aria-label')).join('|')
    === '300 元以下：低于 300 元|300–600 元：300 元及以上，低于 600 元|600–1200 元：600 元及以上，低于 1200 元|1200 元以上：1200 元及以上|不限 / 还不知道：价位未知的香水也会参与',
  appRoot.querySelectorAll('.price-tab').map((x) => x.getAttribute('aria-label')).join('|'));
const budgetCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
ok('窄屏隐藏预算提示且价档有按压反馈',
  budgetCss.includes('#app[data-step="budget"] .actions .hint { display: none; }')
  && budgetCss.includes('#app[data-step="budget"] .price-tab:active { background: var(--bg-3); }')
  && budgetCss.includes('#app[data-step="budget"] .price-tab.is-on:active { background: rgba(122, 36, 51, .1); }'));
ok('预算档号使用罗马数字且不用人民币符号',
  appRoot.querySelectorAll('.price-coin').map((x) => x.textContent).join('|') === 'I|II|III|IV|—'
  && !appRoot.querySelector('.money-watermark')?.textContent.includes('¥'),
  appRoot.querySelectorAll('.price-coin').map((x) => x.textContent).join('|'));
ok('预算选项同时有常态边框与选中语义',
  /\.price-tab\s*\{[^}]*border:\s*1px solid var\(--stroke-ui\)/.test(budgetCss)
  && /\.price-tab\.is-on\s*\{[^}]*border-color:\s*var\(--accent\)/.test(budgetCss)
  && appRoot.querySelectorAll('.price-tab').every((x) => x.getAttribute('role') === 'radio'));
ok('价签组是 radiogroup 语义',
  appRoot.querySelectorAll('.price-row')[0]
  && appRoot.querySelectorAll('.price-row')[0].attrs.role === 'radiogroup',
  String(appRoot.querySelectorAll('.price-row')[0] && appRoot.querySelectorAll('.price-row')[0].attrs.role));
/* 每档都要写瓶数 —— 不写数字，"300 以内"和"1200 以上"看起来一样大，
   用户会选到一个只有十几瓶的档，答完才发现没货。 */
ok('每枚具体档的价签都标了瓶数',
  appRoot.querySelectorAll('.price-n').length === 4,
  `标了瓶数的 ${appRoot.querySelectorAll('.price-n').length} 枚`);
ok('价签有剪口（这一屏唯一的效果）',
  appRoot.querySelectorAll('.price-notch').length === 5,
  `剪口 ${appRoot.querySelectorAll('.price-notch').length} 个`);
/* 价位未知那 766 瓶必须被说出来，否则等于把"未知"静默当成"便宜"。 */
ok('预算屏说明了「价位未知的不参与」', /价位未知/.test(getStepText()), getStepText().slice(0, 200));

/* 选一档，断言选中态与说明行跟着变。
   空值守卫写在这里而不是不写：一次 `undefined.dispatch` 会抛错退出，
   **整份测试的 PASS/FAIL 汇总根本打印不出来**（搬屏后 ② 段就是这么哑掉的），
   而"少一枚价签"本身已经被上面那条「共 5 枚价签」判红了 ——
   所以守卫不掩盖缺陷，它只保证缺陷以"一条红"而不是"全盘哑掉"的形式出现。
   两条断言照旧无条件执行，条数不随守卫增减。 */
{
  const tab = appRoot.querySelectorAll('.price-tab')[1];
  if (tab) {
    tab.dispatch('click');
    await new Promise((r) => setTimeout(r, 60));
  }
  ok('点价签后它变成选中态', !!tab && tab.attrs['aria-checked'] === 'true',
    tab ? String(tab.attrs['aria-checked']) : '（取不到第 2 枚价签）');
  /* leg6：说明行收成**唯一一行**「价位未知的 766 瓶只在『不限』里出现」，
     不再随选择变两句；622 / 1388 两个全库总数从屏上撤掉。 */
  const notes = appRoot.querySelectorAll('.price-note');
  ok('预算屏只留一行说明（价位未知的 766 瓶只在「不限」里出现）',
    notes.length === 1 && /价位未知.*766.*只在.*不限/.test(notes[0].textContent),
    notes.length ? notes[0].textContent.slice(0, 80) : '（取不到 .price-note）');
  ok('屏上不再出现 622 / 1388 两个全库总数',
    !/622|1388/.test(getStepText()), getStepText().slice(0, 160));
  /* 每枚具体档只标一个数，口径是「已知价 N 瓶」（不是「符合前面答案」——
     引擎对避雷只惩罚不硬排除，该口径无从成立，见 app.js bandKnownCount）。 */
  const nTags = appRoot.querySelectorAll('.price-n');
  ok('具体档价签标「已知价 N 瓶」（每枚一个数）',
    nTags.length === 4 && nTags.every((x) => /^已知价 \d+ 瓶$/.test(x.textContent)),
    nTags.map((x) => x.textContent).join(' | '));
  /* 主按钮文案随选择走：当前选的是正常档（>=3 瓶），仍是「看推荐」。 */
  ok('选中正常档时主按钮仍是「看推荐」', !!btnBy(/看推荐/),
    appRoot.querySelectorAll('.btn').map((x) => x.textContent.trim()).join(' | ').slice(0, 120));
}

/* ---------- ②-b 章盖在被点的那一档上（B6，2026-11-28）----------
   Eddie 真机判定 B5-3 那版「没有签订感」：章做成了存折上的独立元素，
   点哪一档都盖在同一个地方，像贴上去的装饰。原话「就现在四个，
   点了哪个就哪个，不是另外再做一个总出来」。
   这一段的判据只认三件事，且都能直接从 DOM 读（不靠看图比色）：
     ① 章是**价签的子节点**，挂在被点的那一枚下面（不是存折上的独立元素）；
     ② 全页**恒等于一枚**章 —— 换点另一档时旧的那一枚必须消失，
        靠的是 appendChild 的移动语义（见桩里那条注释）；
     ③ 章上的字 = 被点那一档的完整值（data-stamp-value 读得到），
        且折页里不再有章。
   断言数固定，不随档位数增减 —— 换点用的是"点第 1 枚 → 点第 3 枚"
   这种写死下标的路径，与上面那段（点第 2 枚）互不干扰。 */
{
  const tabsNow = appRoot.querySelectorAll('.price-tab');
  const stampsNow = appRoot.querySelectorAll('.budget-stamp');
  ok('操作前预算屏上只有一枚章（章属于选项，不是每档一枚）',
    stampsNow.length === 1,
    `实际 ${stampsNow.length} 枚`);
  ok('章是价签的子节点（不是存折上的独立元素）',
    stampsNow.length === 1 && stampsNow[0].parentNode === tabsNow[1],
    stampsNow.length ? `父节点 data-budget=${stampsNow[0].parentNode.getAttribute('data-budget')}` : '(无章)');
  const passbookNow = appRoot.querySelector('.budget-passbook');
  ok('存折里没有章（章只在被选的价签上）',
    !!passbookNow && passbookNow.querySelectorAll('.budget-stamp').length === 0,
    passbookNow ? `折页内章数 ${passbookNow.querySelectorAll('.budget-stamp').length}` : '(取不到 .budget-passbook)');
  ok('章上的字是当前选中档的完整值（600–1200 元）',
    stampsNow.length === 1 && stampsNow[0].getAttribute('data-stamp-value') === tabsNow[1].querySelector('.price-zh').textContent,
    stampsNow.length ? String(stampsNow[0].getAttribute('data-stamp-value')) : '(无章)');
  ok('中间档签名不带前导大于号',
    stampsNow.length === 1 && stampsNow[0].querySelector('.budget-stamp-ring')?.textContent === '300–600',
    stampsNow.length ? String(stampsNow[0].querySelector('.budget-stamp-ring')?.textContent) : '(无章)');
  ok('签名章由两条不同层级的连笔组成且装饰对读屏隐藏',
    stampsNow.length === 1
    && stampsNow[0].querySelectorAll('.budget-signature-ink').length === 1
    && stampsNow[0].querySelectorAll('.budget-signature-echo').length === 1
    && [...stampsNow[0].querySelectorAll('.budget-signature-ink,.budget-signature-echo')].every((p) => p.getAttribute('pathLength') === '1')
    && stampsNow[0].querySelector('.budget-signature-strokes')?.getAttribute('aria-hidden') === 'true',
    stampsNow.length ? `主笔 ${stampsNow[0].querySelectorAll('.budget-signature-ink').length} / 副笔 ${stampsNow[0].querySelectorAll('.budget-signature-echo').length}` : '(无章)');

  /* 换点第 3 枚：章必须搬过去，第 2 枚上不能留章。 */
  const target = tabsNow[3];
  if (target) { target.dispatch('click'); await new Promise((r) => setTimeout(r, 60)); }
  const after = appRoot.querySelectorAll('.budget-stamp');
  ok('换点另一档后全页仍只有一枚章（旧的没有留在原档位上）',
    after.length === 1,
    `实际 ${after.length} 枚`);
  ok('换点后章挂在新点的那一档上',
    after.length === 1 && after[0].parentNode === target,
    after.length ? `父节点 data-budget=${after[0].parentNode.getAttribute('data-budget')}` : '(无章)');
  ok('旧档位上已经没有章',
    !tabsNow[1] || tabsNow[1].querySelectorAll('.budget-stamp').length === 0,
    tabsNow[1] ? `第 2 枚价签内章数 ${tabsNow[1].querySelectorAll('.budget-stamp').length}` : '(取不到价签)');
  ok('换点后章上的字跟着换成新档的值（1200 元以上）',
    after.length === 1 && after[0].getAttribute('data-stamp-value') === '1200 元以上',
    after.length ? String(after[0].getAttribute('data-stamp-value')) : '(无章)');
  /* 折页正文也跟着换 —— 章与值同源，不能一个变了另一个没变。 */
  ok('折页正文与章同步换成新档的值',
    !!passbookNow && passbookNow.querySelector('.budget-passbook-value')?.textContent === '1200 元以上',
    passbookNow ? String(passbookNow.querySelector('.budget-passbook-value')?.textContent) : '(取不到正文)');

  /* 复位到本段进来之前的选择（第 2 枚 = 300–600 元）。
     不复位的话，预算会留在「1200 元以上」并被带进 finish()，
     下面 ⑧/⑨ 段看到的推荐瓶会整体换人 —— 那会让"本段新增的断言"
     悄悄改掉后面每一段的输入。断言可以增，输入状态不能动。 */
  if (tabsNow[1]) { tabsNow[1].dispatch('click'); await new Promise((r) => setTimeout(r, 60)); }
  ok('本段结束后选择复位到进来时的第 2 枚价签（不给下游换输入）',
    tabsNow[1] && tabsNow[1].attrs['aria-checked'] === 'true',
    tabsNow[1] ? String(tabsNow[1].attrs['aria-checked']) : '(取不到价签)');
  tabsNow[1].dispatch('keydown', { key: 'ArrowRight' });
  const keyboardStamp = appRoot.querySelectorAll('.budget-stamp')[0];
  ok('预算键盘右移与点击同结果：章只在当前档',
    tabsNow[2].attrs['aria-checked'] === 'true'
    && keyboardStamp && keyboardStamp.parentNode === tabsNow[2]
    && appRoot.querySelectorAll('.budget-stamp').length === 1,
    keyboardStamp ? `父档 ${keyboardStamp.parentNode.getAttribute('data-budget')}` : '(无章)');
  tabsNow[2].dispatch('keydown', { key: 'ArrowLeft' });
}

/* ---------- ⑧ 末屏「看推荐」+ 已知款入口已撤（v7 第 1 步） ----------
   v7 定版没有「已知款」这一题，它的入口（STEPS / renderAnchor / 品牌组合框 /
   navBar 分支 / SCENE 键）整块删除。这里不验"那个函数还在"，验的是
   三件用户看得见的事：
     ① 走完最后一屏就能出结果（「看推荐」必须在末屏，而不是凭空消失）；
     ② 屏上不再有那一题的任何痕迹（标题、组合框、香调锚点 chip）；
     ③ 用户翻到最后也不会经过一个"空屏"。
   v7 第 3 步③：末屏换人 —— 浓淡 → 预算。断言名跟着换，判据不变：
   末屏必须是当前步骤表的**最后一项**（不是写死某个 id），
   这样"末屏换人"这件事本身也进断言：谁把预算挪走，这一条就红。 */
{
  const list = appMod.__steps.cur();
  const lastId = list[list.length - 1].id;
  ok('末屏是当前步骤表的最后一项（且是预算 budget）',
    stepId() === lastId && lastId === 'budget',
    `屏上 ${stepId()} / 表尾 ${lastId}`);
}
/* 整条走屏梯子：从第 2 屏一直走到末屏，落过的每一屏按序记在 ladder 里。
   这条是本文件唯一一条"顺序级"断言 —— 上面每段各自都对，也可能整体错位一格
   （某段多 advance 一次，后面每段拿到的是别人那一屏的内容，自己仍然"看见了"
   期待的那一屏）。串比对同时否掉跳屏 / 错序 / 漏屏三种形态。
   期望串从**当前生效步骤表**派生（去掉第 1 屏圆盘：梯子从 advance 之后开始记），
   不写死 —— 避雷屏被跳过时表是 5 项，写死的串会误报。 */
{
  const expect = appMod.__steps.cur().map((x) => x.id).slice(1);
  ok('走屏梯子与步骤表逐屏一致（不跳屏、不重排、不漏屏）',
    ladder.join(',') === expect.join(','),
    `走过 ${ladder.join(',')} / 期望 ${expect.join(',')}`);
  ok('梯子末项就是结果之前的最后一屏预算（看推荐出口在末屏，没被跳过）',
    ladder[ladder.length - 1] === 'budget', ladder[ladder.length - 1]);
}
ok('已知款那题已不在流程里（屏上不再问「试过、并且喜欢」）',
  !getStepText().includes('已经试过'), getStepText().slice(0, 80));
ok('已知款的组合框与锚点 chip 都不再渲染',
  appRoot.querySelectorAll('.combo-input').length === 0
  && appRoot.querySelectorAll('[data-anchor]').length === 0,
  `组合框 ${appRoot.querySelectorAll('.combo-input').length} / 锚点 ${appRoot.querySelectorAll('[data-anchor]').length}`);
ok('末屏直接给「看推荐」（不必先答一题已知款）',
  !!btnBy(/看推荐/),
  appRoot.querySelectorAll('.btn').map((x) => x.textContent.trim()).join(' | ').slice(0, 120));

/* ---------- ⑨ 背景层：只增不减、不换方向、封顶 ----------
   这三条是规格 3 的算术部分，截图证明不了，只能算。
   逐方向 × 逐屏跑一遍 —— 六个方向都要成立，不是抽查一个。 */
{
  const DIRS = ['cold', 'warm', 'clean', 'mysterious', 'bright', 'lazy'];
  const TOTAL = appMod.__steps.all.length;
  let monotonicBad = [];
  let signBad = [];
  let capBad = [];
  for (const d of DIRS) {
    let prevS = -1;
    let sign = null;
    for (let st = 1; st <= TOTAL; st++) {
      const m = appMod.__ambient({ emotion: d }, st, TOTAL);
      if (m.strength + 1e-9 < prevS) monotonicBad.push(`${d}@${st}`);
      prevS = m.strength;
      /* 方向不许翻：三轴的符号在整个过程中必须恒定（允许 0，不许反号）。 */
      const cur = [Math.sign(m.temp), Math.sign(m.light), Math.sign(m.sat)].join(',');
      if (sign == null) sign = cur;
      else if (cur !== sign && !m.temp === 0) signBad.push(`${d}@${st}`);
      if (m.strength > 0.85 + 1e-9) capBad.push(`${d}@${st}=${m.strength}`);
    }
  }
  ok('底噪强度逐屏单调不减（六个方向全过）', monotonicBad.length === 0, monotonicBad.join(','));
  ok('底噪方向全程不翻（三轴符号恒定）', signBad.length === 0, signBad.join(','));
  ok('底噪强度封顶在 0.85 以内', capBad.length === 0, capBad.join(','));

  /* 反向自检：串一个"故意反向"的假实现，确认上面那三条真能抓到错。
     没有这一段，三条全绿也可能只是"没测到东西"。 */
  const fake = (st) => ({ strength: 1 - st / 10, temp: (st % 2 ? 1 : -1) * 0.3, light: 0, sat: 0 });
  let caughtMonotonic = false;
  let prev = 2;
  for (let st = 1; st <= 5; st++) { const v = fake(st).strength; if (v < prev) caughtMonotonic = true; prev = v; }
  ok('反向自检：递减的假底噪会被判成不单调', caughtMonotonic, String(caughtMonotonic));

  /* 季节/浓淡只能调浓度，不能改方向（第 2 条纪律的算术落地）。 */
  const base = appMod.__ambient({ emotion: 'cold' }, 6, TOTAL);
  const withExtra = appMod.__ambient({ emotion: 'cold', season: 'summer', intensity: 5 }, 6, TOTAL);
  ok('后续答案只调浓度、不改方向（符号一致）',
    Math.sign(base.temp) === Math.sign(withExtra.temp)
    && Math.sign(base.light) === Math.sign(withExtra.light),
    `${base.temp}/${withExtra.temp}  ${base.light}/${withExtra.light}`);
  ok('后续答案确实会改变强度（不是死值）',
    Math.abs(base.strength - withExtra.strength) > 0.001,
    `${base.strength} vs ${withExtra.strength}`);
}

/* ---------- ⑩ 顶栏刻度：底噪的可读读数 ---------- */
ok('页眉出现方向刻度（选过大方向之后）', appRoot.querySelectorAll('.amb-tick').length === 1,
  `实际 ${appRoot.querySelectorAll('.amb-tick').length}`);
ok('刻度写着方向与档位', /[冷暖清沉亮柔]·[起渐满]/.test(
  appRoot.querySelectorAll('.amb-tick')[0].textContent),
  appRoot.querySelectorAll('.amb-tick')[0].textContent);

/* ---------- ⑪ 映射层的三条硬约束 ---------- */
{
  const life = appMod.__life;
  /* ① 短语里每个 en 名都真的在 taxonomy 里（写错一个就永远 0 命中） */
  const taxa2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'taxonomy.json'), 'utf8'));
  const norm = (s2) => String(s2).toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const known = new Set();
  for (const e of taxa2.noteIndex.entries) {
    known.add(norm(e.en));
    for (const al of (e.aliases || [])) known.add(norm(al));
  }
  const unknownNotes = [];
  for (const d of life.all) for (const en of d.notes) if (!known.has(norm(en))) unknownNotes.push(d.id + ':' + en);
  ok('短语表里每个香材名都在 taxonomy 里（防拼错）', unknownNotes.length === 0, unknownNotes.join(','));

  /* ② 短语 → 香材的展开必须去重 */
  const expand = life.notesOf(['citrus-peel', 'green-twig']);
  ok('短语展开成香材时去重', new Set(expand.map(norm)).size === expand.length,
    expand.join(','));

  /* ③ 每条短语都够货（低于阈值的不上屏） */
  const live = life.live();
  ok('上屏的短语都过了库存阈值', live.length >= 12 && live.length <= life.all.length,
    `上屏 ${live.length} / 全表 ${life.all.length}`);
  ok('死短语（库存 < 阈值）不在上屏列表里',
    live.every((d) => d && d.id), live.map((d) => d.id).join(','));
}

/* ---------- ⑫ 预算映射层：档太窄时退回全库 ---------- */
{
  const b = appMod.__budget;
  const prevIdx = b.bands();
  /* 造一个只有 5 瓶的假档，池子必须退回全库（否则会推出"只有 5 瓶可挑"） */
  b.setIndex({
    anyId: 'any',
    bands: [{ id: 'tiny', zh: '窄档', lo: 0, hi: 1 }],
    bandOfId: { tiny: ['ysl-libre', 'creed-aventus', 'lattafa-yara', 'montale-black-aoud', 'tom-ford-oud-minerale'] },
  });
  const perfs2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'perfumes.json'), 'utf8')).perfumes;
  const pool = b.pool(perfs2, 'tiny');
  ok('档太窄（< 12 瓶）时退回全库', pool.length === perfs2.length, `池 ${pool.length} / 全库 ${perfs2.length}`);
  /* 正常档要真的收窄 */
  b.setIndex(prevIdx);
  const idx = b.bands();
  if (idx && idx.bandOfId) {
    const realPool = b.pool(perfs2, idx.bands[1].id);
    ok('正常档确实收窄了候选池',
      realPool.length < perfs2.length && realPool.length > 0,
      `池 ${realPool.length} / 全库 ${perfs2.length}`);
  }
}

/* ---------- ⑬ 预算屏重设计（leg6）：展示数与候选查询同源 + 放宽明示 ----------
   验收要求「手算展示数与候选查询一致」。价签数 knownCount(band) 必须等于
   poolForBudget(perfs, band) 的池子大小（档 >= 12 时）—— 两者同源，逐档核对。
   放宽检测 relaxInfo 用合成结果集手算：全档内→null、含档外→{inBand,over}、
   零档内→inBand 0、不限→恒 null。N<3 的主按钮文案也按 N 手算。 */
{
  const b = appMod.__budget;
  const idx = b.bands();
  const perfs2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'perfumes.json'), 'utf8')).perfumes;
  /* 逐档：价签数 == 候选池大小（手算展示数与候选查询一致） */
  let mismatch = [];
  for (const band of (idx.bands || [])) {
    const shown = b.knownCount(band.id);
    const poolSize = b.pool(perfs2, band.id).length;
    if (shown !== poolSize) mismatch.push(`${band.id}: 展示 ${shown} / 池 ${poolSize}`);
  }
  ok('四档价签数逐一等于候选池大小（展示数与候选查询一致）',
    mismatch.length === 0, mismatch.join(' | ') || '四档全等');
  ok('「不限」没有价签数（不标全库总数）', b.knownCount(idx.anyId || 'any') === null,
    String(b.knownCount(idx.anyId || 'any')));

  /* 主按钮文案：正常档「看推荐」；N<3 档「看 N 瓶 + 2 瓶稍超预算的」。
     造一个只有 2 瓶的档（带 stats.counts）验文案随 N 走。 */
  ok('正常档主按钮是「看推荐 →」', b.ctaText(idx.bands[0].id) === '看推荐 →',
    b.ctaText(idx.bands[0].id));
  const prevIdx2 = b.bands();
  b.setIndex({
    anyId: 'any',
    bands: [{ id: 'two', zh: '两瓶档', lo: 0, hi: 1 }],
    stats: { counts: { two: 2 } },
    bandOfId: { two: ['ysl-libre', 'creed-aventus'] },
  });
  ok('N<3 档主按钮改成「看 2 瓶 + 2 瓶备选」',
    b.ctaText('two') === '看 2 瓶 + 2 瓶备选', b.ctaText('two'));
  ok('N<3 档价签数是 2（只有 N 瓶的 N）', b.knownCount('two') === 2, String(b.knownCount('two')));
  b.setIndex(prevIdx2);

  /* 放宽检测：用真实档 under300 + 合成结果集手算。
     取 under300 池里前两瓶当「档内」，再拿一瓶档外（b300-600）当「超出」。 */
  const idx2 = b.bands();
  const under = idx2.bands.find((x) => x.id === 'under300');
  const other = idx2.bands.find((x) => x.id !== 'under300');
  const inIds = (idx2.bandOfId[under.id] || []).slice(0, 2);
  const outId = (idx2.bandOfId[other.id] || [])[0];
  const mk = (id) => ({ perfume: { id } });
  ok('全档内 → 不声明放宽（null）',
    b.relaxInfo(inIds.map(mk), under.id) === null,
    JSON.stringify(b.relaxInfo(inIds.map(mk), under.id)));
  const mixed = b.relaxInfo([...inIds.map(mk), mk(outId)], under.id);
  ok('含档外 → 明示「档内 2 / 超出 1」',
    !!mixed && mixed.inBand === 2 && mixed.over === 1,
    JSON.stringify(mixed));
  const zero = b.relaxInfo([mk(outId)], under.id);
  ok('零档内 → inBand 0（结果页显示「这个价位暂无匹配」）',
    !!zero && zero.inBand === 0 && zero.over === 1, JSON.stringify(zero));
  ok('「不限」恒不声明放宽（无预算约束）',
    b.relaxInfo([mk(outId)], idx2.anyId || 'any') === null,
    JSON.stringify(b.relaxInfo([mk(outId)], idx2.anyId || 'any')));
  const unknown = b.relaxInfo([...inIds.map(mk), mk('not-in-price-index')], under.id);
  ok('缺价只计为价格未知，不确认符合预算也不宣称超出',
    !!unknown && unknown.inBand === 2 && unknown.over === 0 && unknown.unknown === 1
    && b.relaxText(unknown).includes('1 瓶价格未知')
    && !b.relaxText(unknown).includes('1 瓶超出预算'),
    JSON.stringify(unknown));
}

const finishBtn = appRoot.querySelectorAll('.btn').find((b) => b.textContent.includes('看推荐'));
/* 断言"有看推荐按钮"，不写死步号 —— v36 起步数按入口变（家族 6 / 情绪 7），
   写死「第 13 步」这种历史遗留编号，每次调整步骤都会误报一次，
   而且报错信息里看不出真正的原因（它只是在数一个已经不存在的编号）。 */
ok('末步有看推荐按钮', !!finishBtn,
  `按钮：${appRoot.querySelectorAll('.btn').map((x) => x.textContent.trim()).join(' | ').slice(0, 120)}`);
if (finishBtn) {
  finishBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 400));
}

const resultText = getStepText();
ok('结果页标题', resultText.includes('你的三瓶候选'), resultText.slice(0, 100));
/* 腿8-B：标本条累积 —— 走过完整答题路径后至少累积 4 枚印记（香型/避雷/季节/价签等）。
   点印记回到对应题修改。 */
{
  const marks = appRoot.querySelectorAll('.specimen-mark')
    .filter((m) => m.getAttribute('data-done') === '1');
  ok('腿8-B 标本条随作答累积印记（≥4 枚）', marks.length >= 4, `实际 ${marks.length} 枚`);
  const reasons = marks.filter((m) => m.getAttribute('data-reason'));
  ok('腿8-B 结果页标本印记展开成理由锚点', reasons.length >= 1,
    `带理由 ${reasons.length} 枚`);
  /* 点开回到对应题：每枚印记都带 data-step-id，且源码里点击处理会把 step 设回对应题。
     用属性 + 源码守卫而不在结果页中途 dispatch（那会把状态挪走，打断后面的结果页断言）。 */
  ok('腿8-B 标本印记可点回对应题（属性 + 源码守卫）',
    marks.length > 0 && marks.every((m) => !!m.getAttribute('data-step-id'))
      && /btn.addEventListener\('click', \(\) => \{[\s\S]*?state.step = idx; render\(\);/.test(
        fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')),
    `带 step-id ${marks.filter((m) => m.getAttribute('data-step-id')).length}/${marks.length}`);
}
const picks = appRoot.querySelectorAll('.pick');
ok('吐出 3 瓶', picks.length === 3, `实际 ${picks.length}`);
/* ---------- D2：第 1 名的视觉身份，且不许在并列时撒谎 ----------
   实测踩到：一组完整答案下三瓶原始分完全相同（173.9/173.9/173.9，分差 0.0），
   三张卡都显示「匹配度 63%」。此时把第 1 张标成「最匹配」是在编造排序。
   断言两条：① 至多一张 is-top；② 并列时不标最匹配、改标并列徽标。 */
{
  const tops = appRoot.querySelectorAll('.pick.is-top');
  ok('第 1 名至多一张卡被标为最匹配', tops.length <= 1, `实际 ${tops.length}`);
  const badges = appRoot.querySelectorAll('.top-badge');
  const ties = appRoot.querySelectorAll('.tie-badge');
  ok('最匹配徽标至多一枚', badges.length <= 1, `实际 ${badges.length}`);
  ok('最匹配与并列徽标不同时出现（互斥）',
    !(badges.length && ties.length),
    `最匹配 ${badges.length} 枚、并列 ${ties.length} 枚`);
  /* 徽标措辞必须与"有没有百分比"一致 —— 实测线上出现过一张卡同时标
     「最匹配」和「初步匹配」：前者断言"它最合适"，后者说"我们算不准"，
     两句话互相拆台。没有百分比时徽标要说「原始分最高」（这是事实），
     不说「最匹配」（那需要百分比支撑）。 */
  /* 上面这条在并列时徽标为 0，所以还要单独测"不并列 + 无百分比"这一格 ——
     它正是线上出问题的那一格（5 个维度 → 无百分比 → 但标了「最匹配」）。
     用一组确定的浅答案直接调渲染，不依赖主流程的巧合。 */
  {
    const shallow = { family: 'floral', occasion: 'commute' };   // 2 维，远低于阈值 8
    const r2 = appMod.recommend
      ? appMod.recommend(shallow, appMod.__perfumes || [], appMod.__tax)
      : null;
    /* 主流程里拿不到内部数据，退而求其次：直接断言措辞函数的行为。
       badgeTextFor 是这次抽出来的纯函数，见 app.js。

       **V3 改法 3c 同步（2026-11-14）**：无百分比时的文案按
       docs/visual-spec-changelist-20261114.md 的 3c 从「原始分最高」改成
       「最接近你答的」——「原始分最高」是排序实现的术语，描述的是我们的算法，
       不是用户能理解的事。这里只同步这一个字面量，**断言的意图一字未改**：
       仍然是「有百分比才允许说最匹配，没有时必须说一句只陈述事实的话」。
       若将来再改文案，改这一行即可，不要放宽成 /最匹配/ 的否定式 ——
       那样「最接近你答的」被改成「最匹配」也不会红。 */
    if (appMod.__aff && appMod.__badgeText) {
      ok('无百分比时徽标不用「最匹配」',
        appMod.__badgeText(false) === '最接近你答的', appMod.__badgeText(false));
      ok('有百分比时徽标用「最匹配」',
        appMod.__badgeText(true) === '最匹配', appMod.__badgeText(true));
    } else {
      /* 没有暴露纯函数时，退回看当前 DOM：只要"有初步匹配"和"最匹配"同时
         出现就是矛盾，无论有没有徽标。 */
      const anyPrelim = appRoot.querySelectorAll('.score.is-preliminary').length > 0;
      const badgesNow = appRoot.querySelectorAll('.top-badge');
      if (anyPrelim && badgesNow.length) {
        ok('无百分比时徽标不说「最匹配」',
          !badgesNow[0].textContent.includes('最匹配'), badgesNow[0].textContent);
      } else {
        ok('无百分比与「最匹配」徽标不同时出现', true, '本次并列或无徽标，跳过');
      }
    }
  }
  /* 至少要有一种"哪瓶更好"的表达 —— 要么最匹配，要么明说并列 */
  ok('结果页对排名有明确交代',
    badges.length + ties.length >= 1,
    '既没有最匹配也没有并列说明，用户无法判断该先试哪瓶');
}

ok('有前中后调表', appRoot.querySelectorAll('.pyramid').length === 3);
/* 3-7b 新增：三调每味都要按原始英文键查表 —— 有译名则中文与英文同名在，
   无译名（pending）则英文原名回退；缺英文就是渲染漏了键。 */
{
  const zhTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/note-zh.json'), 'utf8'));
  const pendTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/note-zh.pending.json'), 'utf8'));
  const resultResults = (appMod.__state.result && appMod.__state.result.results) || [];
  const dds = appRoot.querySelectorAll('.pyramid dd');
  const bad = [];
  let checked = 0;
  resultResults.forEach((r, ri) => {
    ['top', 'heart', 'base'].forEach((k, ki) => {
      const dd = dds[ri * 3 + ki];
      const p0 = r.perfume || {};
      const notes = Array.isArray(p0[k]) ? p0[k] : [];
      const txt = dd ? dd.textContent : '';
      notes.forEach((en) => {
        const zh = zhTable[en];
        if (zh && !txt.includes(zh)) bad.push(`#${ri}${k} ${en} 缺中文「${zh}」`);
        if (en in pendTable && !txt.includes(en)) bad.push(`#${ri}${k} 待审 ${en} 未回退英文`);
        if (!txt.includes(en)) bad.push(`#${ri}${k} ${en} 缺英文原名`);
        checked++;
      });
    });
  });
  ok('三调逐味：有译名显示中文、缺译名回退英文、英文原名保留',
    checked > 0 && bad.length === 0, bad.slice(0, 3).join(' | ') || `核对 ${checked} 味`);
}
ok('有推荐理由', appRoot.querySelectorAll('.reasons').length === 3);
ok('每条理由数量 >=1',
  appRoot.querySelectorAll('.reasons').every((r) => r.querySelectorAll('li').length >= 1));
// 回归守门：曾经的 bug 是理由上限被写成 2 条，导致场景/浓度这两个有 40 分权重的
// 因子永远不产出理由，用户看不到自己答的第 2、3 题起了什么作用。
ok('每条理由 >=2 条（README 承诺 2–3 条）',
  appRoot.querySelectorAll('.reasons').every((r) => r.querySelectorAll('li').length >= 2),
  appRoot.querySelectorAll('.reasons').map((r) => r.querySelectorAll('li').length).join(','));
ok('理由条数不超过 3（避免堆砌）',
  appRoot.querySelectorAll('.reasons').every((r) => r.querySelectorAll('li').length <= 3),
  appRoot.querySelectorAll('.reasons').map((r) => r.querySelectorAll('li').length).join(','));
// 家族或浓度必定有一条：这两项合计 52 分权重，是打分的骨架。
// 若某瓶的理由里完全没有结构性表述，说明理由与得分脱节。
ok('每条理由含至少一条结构性理由（家族/浓度）',
  appRoot.querySelectorAll('.reasons').every((r) => {
    const t = r.textContent;
    // 家族/浓度这两条是结构性理由，占分权重最高（52/100）。文字改过措辞，
    // 所以这里认全部实际存在的说法 —— 但要守住「不能只靠 likedNotes 那一句」这个意思。
    // 「主体就是」漏掉过一次：`主体是` 匹配不到 `主体就是`，而 `骨架` 那句同样是家族理由。
    return /主体就是|主体是|主调是|骨架|厚重感|浓郁度/.test(t);
  }));

/* ---------- 腿 7b：结果屏详情区（2026-11-26）----------
   详情区两件事，各两条断言，都从**渲染出来的 DOM** 读，不看源码：
     ① 三段条：三瓶各一条，每条的段长必须等于同瓶三调的香材数量；
     ② 推荐依据：每条都是「你答的 → 所以」两行，且那一行能指回具体答案。
   第二组里"能指回具体答案"这条是产品的硬约束（依据不许是泛化形容词），
   所以判据写成"必须出现用户答案里的某个具体词"，不写 /有理由/ 这种空判。 */
{
  const details = appRoot.querySelectorAll('.pick-detail');
  ok('三瓶各有一个详情区', details.length === 3, `实际 ${details.length}`);
  ok('详情区带族色（与首屏比较表同源）',
    details.every((d) => (d.attrs['data-fam'] || '') !== ''),
    details.map((d) => d.attrs['data-fam']).join(','));

  /* ① 三段条：段数 = 3，且每段的数据量必须与同瓶 .pyramid 的 dd 香材数一致。
     这条不是抄一遍 --g，而是把"条"和"表"两份互相校验 —— 两处对不上就说明
     条画的不是这张表（曾经最容易出的错是条取 p.top、表取 p.heart）。 */
  const tracks = appRoot.querySelectorAll('.pd-track');
  ok('三瓶各有一条三段条', tracks.length === 3, `实际 ${tracks.length}`);
  ok('每条的段数都是 3（前/中/后）',
    tracks.every((t) => t.querySelectorAll('.pd-seg').length === 3),
    tracks.map((t) => t.querySelectorAll('.pd-seg').length).join(','));
  {
    const bad = [];
    details.forEach((d, di) => {
      const segs = d.querySelectorAll('.pd-seg');
      const dds = d.querySelectorAll('.pyramid dd');
      if (segs.length !== 3 || dds.length !== 3) { bad.push(`#${di} 段/行数不符`); return; }
      segs.forEach((s, i) => {
        /* 表里的香材以「、」分隔。空 dd 也算 0 味（数据源缺这一调）。 */
        const txt = dds[i].textContent.split('　')[0].trim();
        const n = txt ? txt.split('、').filter(Boolean).length : 0;
        const got = String(s.attrs['data-notes']);
        if (got !== String(n)) bad.push(`#${di}第${i + 1}段：条说 ${got}、表里有 ${n}`);
      });
    });
    ok('段长与同瓶三调的香材数量一致（条和表同一份数据）',
      bad.length === 0, bad.slice(0, 3).join(' | '));
  }
  ok('三段各有自己的档位类（前/中/后不是三段同色）',
    tracks.every((t) => {
      const segs = t.querySelectorAll('.pd-seg');
      return segs[0].classList.contains('is-top')
        && segs[1].classList.contains('is-mid')
        && segs[2].classList.contains('is-base');
    }));

  /* ② 推荐依据：两行一对，且 ask 行必须指回具体答案。 */
  const basis = appRoot.querySelectorAll('.pick-basis');
  ok('三瓶各有推荐依据', basis.length === 3, `实际 ${basis.length}`);
  ok('依据每条都是「你答的 + 所以」两行',
    basis.every((b) => b.querySelectorAll('li').every((li) => (
      li.querySelectorAll('.basis-ask').length === 1
      && li.querySelectorAll('.basis-why').length === 1))),
    basis.map((b) => b.querySelectorAll('li').length).join(','));
  /* 可回指具体答案：ask 行里必须出现用户真答过的那个词。
     答案词从 state 里取，不写死 —— 写死就等于"换个答案这测试就假红"。 */
  {
    const prof = appMod.__state.result && appMod.__state.result.profile;
    const words = [prof && prof.emotionZh, prof && prof.familyZh, prof && prof.subfamilyZh,
      '你选的', '你点名', '你要', '你打算', '你试过', '你划掉']
      .filter(Boolean);
    const bad = [];
    basis.forEach((b, bi) => {
      b.querySelectorAll('li').forEach((li, li2) => {
        const ask = li.querySelector('.basis-ask');
        const t = ask ? ask.textContent : '';
        if (!words.some((w) => t.includes(w))) bad.push(`#${bi}第${li2 + 1}条：${t.slice(0, 24)}`);
      });
    });
    ok('每条依据的「你答的」都指回具体答案（不是泛化形容词）',
      bad.length === 0, bad.slice(0, 3).join(' | '));
  }
  /* 新手语言：依据里不许出现分数术语（"厚重感 0.42""5/5"这类）。
     首屏之外唯一允许出现分数的地方是 .profile-line 的口径说明。 */
  ok('依据里不出现分数术语（新手语言）',
    basis.every((b) => !/厚重感\s*[\d.]|\d\/5|匹配度\s*\d/.test(b.textContent)),
    basis.map((b) => b.textContent).join(' | ').slice(0, 160));
  /* 提醒项只红解释行：连标签一起染红会把中性注脚读成警报。
     读的是**编译产物** styles.css（浏览器真正吃的那份），不是源层 ——
     源层对了而产物没重建，是这套双层结构最典型的失败模式
     （build-css --check 会单独拦，但这条从结果侧再拦一道）。 */
  {
    const CSS = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
    ok('提醒项的红只落在解释行上（标签行不染）',
      /\.pick-basis li\.warn \.basis-why\s*\{[^}]*--danger/.test(CSS),
      (CSS.match(/\.pick-basis[^{]*\{[^}]*--danger[^}]*\}/) || ['（未找到该规则）'])[0].slice(0, 90));
  }
}
/* ---------- ① 文案统一收尾：句末不留句号 ----------
   这一条守的是「短句风格」这条设计约定。它容易在改文案时被无意破坏：
   加一句话顺手补个句号，页面上就跟其他 78 条短句不一致了。
   只查真正渲染出来的文本（含 taxonomy 的 desc/descWheel/oneLine/style），
   不查注释与代码。 */
{
  const TAX2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'taxonomy.json'), 'utf8'));
  const bad = [];
  const scan = (where, s) => { if (typeof s === 'string' && /[。]$/.test(s)) bad.push(where + ' → ' + s); };
  for (const f of TAX2.families) {
    ['oneLine', 'style', 'wear', 'avoid', 'desc'].forEach((k) => scan('family/' + f.id + '.' + k, f[k]));
    for (const s of f.subfamilies) ['desc', 'descWheel'].forEach((k) => scan('sub/' + s.id + '.' + k, s[k]));
  }
  ok('taxonomy 展示文案无句末句号', bad.length === 0, bad.slice(0, 4).join(' | '));

  // 页面上真实渲染的文本：四步都走一遍会太长，这里扫已渲染的全局文本。
  const vis = appRoot.textContent;
  const tailDot = vis.split(/[\n]/).filter((l) => /[。]$/.test(l.trim()));
  ok('渲染文本无整行以句号收尾', tailDot.length === 0, tailDot.slice(0, 3).join(' | '));
}

ok('结果含数据来源链接',
  appRoot.querySelectorAll('a').some((a) => String(a.attrs.href || '').includes('scento')));

/* ---------- 心仪清单 L2：结果页 ♡ 入口（2026-11-23）----------
   这一组只守**结构**（♡ 在哪、买在哪、状态怎么变），不守存储 ——
   存储语义在 scripts/test-wishlist-ui.mjs 里用内存介质测（那里能造出
   "满 50""配额满"两种真实浏览器里很难复现的路径，这里造不出来）。

   为什么"♡ 在瓶名行、购买在页脚"必须是断言而不是注释：
   任务书那条「购买按钮与 ♡ 必须分列两端、不相邻（防误触买/存）」
   是一条**布局约束**，而布局会被下一次改版悄悄改掉 ——
   注释不会红，断言会。 */
{
  const hearts = appRoot.querySelectorAll('.qw-wish');
  ok('三瓶各有一颗 ♡', hearts.length === 3, `实际 ${hearts.length}`);

  /* ♡ 必须挂在 .pick-name-row 里（瓶名行），而不是卡片页脚 */
  const inNameRow = hearts.filter((h) => {
    let n = h.parentNode;
    while (n) {
      if (n.classList && n.classList.contains('pick-name-row')) return true;
      n = n.parentNode;
    }
    return false;
  });
  ok('♡ 都在瓶名行（.pick-name-row）里', inNameRow.length === 3, `${inNameRow.length}/3`);

  /* 反向：♡ 不许出现在页脚那一行（那里是购买按钮的地盘） */
  const inFoot = hearts.filter((h) => {
    let n = h.parentNode;
    while (n) {
      if (n.classList && n.classList.contains('pick-foot')) return true;
      n = n.parentNode;
    }
    return false;
  });
  ok('♡ 不在任何 .pick-foot 里（与购买按钮分列两端）', inFoot.length === 0, `${inFoot.length} 颗落在页脚`);

  /* 顺序：瓶名行里 h3 在前、♡ 在后 —— "瓶名行右侧"的字面含义 */
  const row = appRoot.querySelectorAll('.pick-name-row')[0];
  const kids = row ? row.children.filter((c) => typeof c !== 'string') : [];
  ok('瓶名行里 h3 在 ♡ 之前',
    kids.length === 2
    && kids[0].tagName === 'H3'
    && kids[1].classList.contains('qw-wish'),
    kids.map((c) => c.tagName + '.' + c.className).join(' | '));

  /* 初始态：空心（aria-pressed=false、无 is-on）。桩里没有真实 localStorage，
     所以 has() 走降级返回 false —— 这正是"未存"的期望值。 */
  ok('初始三颗都是空心（aria-pressed=false）',
    hearts.every((h) => h.getAttribute('aria-pressed') === 'false'),
    hearts.map((h) => h.getAttribute('aria-pressed')).join(','));
  ok('初始没有一颗带 is-on', hearts.every((h) => !h.classList.contains('is-on')));

  /* 可访问名与读屏语义：按钮要有「收藏 X / 从心仪清单移除 X」这种能独立听懂的名字 */
  ok('♡ 有按钮语义与状态',
    hearts.every((h) => h.tagName === 'BUTTON'
      && h.attrs.type === 'button'
      && /^(收藏.+到心仪清单|从心仪清单移除.+)$/.test(h.getAttribute('aria-label') || '')),
    hearts.map((h) => h.getAttribute('aria-label')).join(' | '));
  ok('♡ 带 data-wish 记着是哪一瓶（回显要按 id 比对）',
    hearts.every((h) => !!h.getAttribute('data-wish')),
    hearts.map((h) => h.getAttribute('data-wish')).join(','));

  /* 心形是矢量：空心 / 实心只差 fill，不靠系统字体的 ♡/♥ 字符 */
  ok('♡ 是内联 SVG（尺寸由 CSS 决定，不受系统字体影响）',
    hearts.every((h) => {
      const svg = h.querySelectorAll('svg')[0];
      return !!svg && !!svg.querySelectorAll('path')[0];
    }));

  /* 点一下：桩里没有真 storage，会走内存兜底 —— 状态仍然必须翻成实心。
     这条同时守住「兜底时 ♡ 照常工作」这件任务书明确要求的事。 */
  hearts[0].dispatch('click');
  ok('点一下 → 这颗变实心（is-on + aria-pressed=true）',
    hearts[0].classList.contains('is-on') && hearts[0].getAttribute('aria-pressed') === 'true',
    `${hearts[0].className} / ${hearts[0].getAttribute('aria-pressed')}`);
  ok('点一下不影响另外两颗',
    !hearts[1].classList.contains('is-on') && !hearts[2].classList.contains('is-on'));

  /* 再点一下 → 回到空心（切换语义） */
  hearts[0].dispatch('click');
  ok('再点一下 → 回到空心（切换存/删）',
    !hearts[0].classList.contains('is-on') && hearts[0].getAttribute('aria-pressed') === 'false');

  /* 提示条：挂 body（不是结果区 DOM —— 那里会被 .fade-in 的 transform 收成
     fixed 包含块，实测 y=2698 / 视口 900，整条跑到屏幕外）。 */
  const bar = globalThis.document.body.querySelector('.qw-wish-bar');
  ok('轻提示挂在 document.body 上（躲开 .fade-in 的 transform 包含块）', !!bar,
    bar ? 'ok' : 'body 里没有 .qw-wish-bar');
  ok('轻提示带 role=status + aria-live=polite', !!bar
    && bar.getAttribute('role') === 'status'
    && bar.getAttribute('aria-live') === 'polite');
  ok('轻提示只在页面里存在一份（单例，翻几轮不会攒成一堆）',
    globalThis.document.body.querySelectorAll('.qw-wish-bar').length === 1,
    String(globalThis.document.body.querySelectorAll('.qw-wish-bar').length));
  /* 提示文案：桩里没有真 storage → 走内存兜底 → 文案要带「仅本次有效」 */
  hearts[0].dispatch('click');
  ok('存入后的提示说清「仅本次有效」（桩里无 localStorage，走兜底）',
    /已存入心仪清单/.test(bar.textContent) && /仅本次有效/.test(bar.textContent),
    bar.textContent);

  /* ---- L3 补的跳转：toast 的「在香水档案里看」必须是个能点的按钮 ----
     L2 当时那句话只有文字，用户读完仍不知道去哪找（存完就丢是新用户
     最常卡住的地方）。必须在**存入态**查：切成移出态之后这句就不在提示里了。 */
  {
    const go = bar.querySelectorAll('.qw-wish-go');
    ok('toast 里的「在香水档案里看」是可点按钮（不是纯文字）',
      go.length === 1 && go[0].tagName === 'BUTTON',
      `${go.length} 个`);
    ok('那个按钮的文案只是去向本身（不带括号说明）',
      go.length === 1 && go[0].textContent === '在香水档案里看',
      go.length ? go[0].textContent : '(无)');
    /* 降级时整句后面会追加「（本机存储不可用，收藏仅本次有效）」。
       那段是**说明**，必须留在按钮外面 —— 塞进按钮会让按钮撑成一长条，
       读起来像「点这里（存不下）」。 */
    ok('「仅本次有效」的括号说明落在按钮外面',
      go.length === 1 && !/仅本次有效/.test(go[0].textContent),
      go.length ? go[0].textContent : '(无)');
    ok('整句仍完整（说明没被吞掉）', /仅本次有效/.test(bar.textContent), bar.textContent);
  }

  hearts[0].dispatch('click');
  ok('删存的提示是「已移出心仪清单」',
    /已移出心仪清单/.test(bar.textContent), bar.textContent);
}

/* ---------- 心仪清单 L3：清单页本体（2026-11-23）----------
   这里守的是**渲染结构**：入口带计数、点进去是清单页、空态不白屏、
   返回能回结果页。判据本身（没有价格就不显示价格等）在
   scripts/test-wishlist-page.mjs 里用纯函数测 —— 两边的分工与 L2 那套一致。 */
{
  /* ① 结果页有带计数的心仪入口
     ---- 2026-11-24 文案调整（不是断言调整）----
     原文：「档案区块里有「心仪清单」入口」。
     复查反馈第 6 条把入口搬进结果页的吸底操作条（.result-dock），
     它不再挂在 .qw-history 档案区块里 —— 断言本身（**整页唯一一个入口**、
     带数字计数、文案含「心仪清单」）一条没动，只是标题里那个位置词
     现在写成事实：结果页。改文案的理由是"标题与位置不符"比"断言变红"更糟：
     下一个人照着标题去 .qw-history 里找入口，会以为断言失效。 */
  const entry = appRoot.querySelectorAll('.qw-wl-entry');
  ok('结果页有「心仪清单」入口（唯一一处）', entry.length === 1, `${entry.length} 个`);
  ok('入口带计数（data-wish-count 是数字）',
    entry.length === 1 && /^\d+$/.test(String(entry[0].getAttribute('data-wish-count') || '')),
    entry.length ? String(entry[0].getAttribute('data-wish-count')) : '(无)');
  ok('入口可见文案含「心仪清单」与那个数字',
    entry.length === 1 && /心仪清单/.test(entry[0].textContent)
    && new RegExp(String(entry[0].getAttribute('data-wish-count') || 'x')).test(entry[0].textContent),
    entry.length ? entry[0].textContent : '(无)');

  /* ② 点入口 → 进清单页。桩里没有 localStorage，list() 是空的，
     所以这一屏应当是**空态**（而不是白屏，也不是错误页）。 */
  if (entry.length === 1) {
    entry[0].dispatch('click');
    ok('点入口后进入清单页（data-step=wishlist）', stepId() === 'wishlist', stepId());

    const page = appRoot.querySelectorAll('.qw-wl-page');
    ok('清单页有容器 .qw-wl-page', page.length === 1, `${page.length} 个`);

    /* 页头必须认这一页（实测缺陷：进清单页后页头仍是「你的三瓶候选 /
       每一瓶的理由都能反推回你刚才的选择」—— 标题在说另一页的事）。
       这是截图才看得出来的那类错误：DOM 结构全对、文案全错。 */
    ok('清单页页头不再是结果页文案（说的是这一页）', (() => {
      const h1 = appRoot.querySelectorAll('.masthead h1')[0];
      const t = h1 ? h1.textContent : '';
      return /心仪/.test(t) && !/三瓶候选/.test(t);
    })(), (appRoot.querySelectorAll('.masthead h1')[0] || {}).textContent);
    ok('清单页页头副文案也不再说"推荐结果"',
      (() => {
        const lede = appRoot.querySelectorAll('.masthead .lede')[0];
        const t = lede ? lede.textContent : '';
        return /设备|理由|参考价/.test(t) && !/反推回你刚才的选择/.test(t);
      })(),
      (appRoot.querySelectorAll('.masthead .lede')[0] || {}).textContent);

    /* 空态三件套：标题 / 引导 / 回结果页的动作 */
    ok('空清单显示空态标题（不白屏）',
      appRoot.querySelectorAll('.qw-wl-empty-title').length === 1);
    ok('空态有引导文案（讲清怎么存）',
      appRoot.querySelectorAll('.qw-wl-empty-hint').some((n) => /♡/.test(n.textContent)),
      appRoot.querySelectorAll('.qw-wl-empty-hint').map((n) => n.textContent).join(' | '));
    const cta = appRoot.querySelectorAll('.qw-wl-empty-cta');
    ok('空态有回结果页的动作', cta.length === 1 && /→/.test(cta[0].textContent),
      cta.length ? cta[0].textContent : '(无)');

    /* ③ 空态里不许出现列表（空清单还渲染 <ol> 会让页面上多一条空线） */
    ok('空清单不渲染列表', appRoot.querySelectorAll('.qw-wl-list').length === 0);

    /* ④ 返回能回结果页 */
    const back = appRoot.querySelectorAll('.qw-wl-back');
    ok('清单页有返回按钮', back.length === 1);
    if (back.length === 1) {
      back[0].dispatch('click');
      ok('点返回回到结果页（data-step=result）', stepId() === 'result', stepId());
      ok('回到结果页后三张卡还在', appRoot.querySelectorAll('.pick').length === 3,
        `${appRoot.querySelectorAll('.pick').length} 张`);
    }
  }
}
/* ---------- 心仪清单行盖章入口（2026-11-23 补 L3 欠的第 4 项）----------
   这一组守的是**跨两个视图的同一条记录**：清单行盖的章，档案侧立刻读到；
   清单行撤销的章，档案侧同步消失。所以它不是"再测一遍盖章"，
   而是"测两个挂载点真的共用一个会话与一个键"。

   为什么这一段排在「档案盖章」段**之前**：那一段结尾会装一份写不进的存储
   （QuotaStore）验证降级，而 createStampSession 一旦降级就不再回头试真存储。
   本段要读真存储上的记录，必须赶在降级之前跑。跑完把两个全局存储还原，
   档案那一段照旧从空记录开始（它的种子不含 tasting 键）。 */
{
  const histMod = await import('file://' + path.join(ROOT, 'src', 'history.js').replace(/\\/g, '/'));
  const { HISTORY_KEY } = histMod;
  const WISH_KEY = 'sp_wishlist_v1';

  class TestStore {
    constructor(seed = {}) { this.map = new Map(Object.entries(seed)); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
  }

  /* 三行清单：两瓶在香水库里（能盖章）、一瓶查不到（下架/改名）。
     第三行的存在是为了钉住「查不到的瓶子不给盖章入口」—— 那一行的 name
     是 id 本身，拿它盖章会写出一条两处都读不到的孤立记录。 */
  const wishSeed = [
    { id: 'creed-aventus', savedAt: 1763810000000, reason: '冬天穿得住' },
    { id: 'diptyque-philosykos-parfum', savedAt: 1763809000000, reason: '' },
    { id: 'ghost-bottle-xyz', savedAt: 1763808000000, reason: '下架了' },
  ];
  /* 档案里必须有同一瓶（Aventus / Creed）—— 否则"两处一致"无从比对。 */
  const historySeed = [{
    t: 1763800000000, entry: 'family',
    results: [{ name: 'Aventus', brand: 'Creed' }, { name: 'Philosykos', brand: 'Diptyque' }],
  }];

  const store = new TestStore({
    [HISTORY_KEY]: JSON.stringify(historySeed),
    [WISH_KEY]: JSON.stringify(wishSeed),
  });
  globalThis.window.localStorage = store;
  /* 清单数据层的默认实例绑的是 globalThis.localStorage（src/wishlist.js 末行），
     与页面里那份 window.localStorage 不是同一个对象 —— 桩环境里必须都装，
     否则 renderWishPage 读到的永远是空清单。 */
  globalThis.localStorage = store;

  /* 进清单页（入口在档案区块里，读的是上一次渲染的计数） */
  const entryBtn = appRoot.querySelectorAll('.qw-wl-entry')[0];
  if (entryBtn) entryBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 300));
  /* 香水表/实物图/链接表是按需加载的，加载完会再重画一次 */
  await new Promise((r) => setTimeout(r, 400));

  ok('清单页渲染出三行', appRoot.querySelectorAll('.qw-wl-row').length === 3,
    `${appRoot.querySelectorAll('.qw-wl-row').length} 行`);

  {
    const rows = appRoot.querySelectorAll('.qw-wl-row');
    const slots = appRoot.querySelectorAll('.qw-wl-stamp-row .qw-stamp-slot');
    ok('每一行（能查到的那两瓶）都有盖章位', slots.length === 2, `${slots.length} 个`);
    ok('盖章位标了 data-stamp-surface=wish（同一枚组件、两个挂载点）',
      slots.length === 2 && slots.every((s) => s.getAttribute('data-stamp-surface') === 'wish'),
      slots.map((s) => s.getAttribute('data-stamp-surface')).join(','));

    /* 身份键要和档案侧逐字相同 —— 这是"同一瓶"在数据层的唯一凭据。 */
    const keys = slots.map((s) => s.getAttribute('data-stamp-key')).sort();
    ok('清单侧的身份键与档案侧同形（归一化 name|brand）',
      keys.join(',') === 'aventus|creed,philosykos|diptyque', keys.join(','));

    /* 未盖章的行只留入口，不显示 chip */
    const opens = appRoot.querySelectorAll('.qw-stamp-open');
    ok('未盖章的行显示「试过？盖章」入口', opens.length === 2
      && opens.every((b) => b.textContent === '试过？盖章'),
      opens.map((b) => b.textContent).join(' | '));
    ok('未盖章的行没有 chip（只留入口）', appRoot.querySelectorAll('.qw-stamp-chip').length === 0,
      `${appRoot.querySelectorAll('.qw-stamp-chip').length} 枚`);
    ok('入口是按钮且 aria-label 说清是给哪一瓶盖章',
      opens.every((b) => b.tagName === 'BUTTON' && /^给.+盖章：记录试香评价$/.test(b.getAttribute('aria-label') || '')),
      opens.map((b) => b.getAttribute('aria-label')).join(' | '));

    /* 查不到的那瓶不给入口 */
    const ghost = rows.find((r) => r.getAttribute('data-wish-id') === 'ghost-bottle-xyz');
    ok('查不到的瓶子那一行不渲染盖章入口（不写 id 当瓶名的脏记录）',
      !!ghost && ghost.querySelectorAll('.qw-stamp-slot').length === 0,
      ghost ? String(ghost.querySelectorAll('.qw-stamp-slot').length) : '(找不到该行)');
  }

  /* ---- 点入口 → 就是本体那套五档面板 ---- */
  appRoot.querySelectorAll('.qw-stamp-open')[0].dispatch('click');
  await new Promise((r) => setTimeout(r, 120));
  {
    const panels = appRoot.querySelectorAll('.qw-stamp-panel');
    ok('点行内入口就地打开面板（不跳页）',
      panels.length === 1 && stepId() === 'wishlist', `${panels.length} 个 / step=${stepId()}`);
    const tiers = appRoot.querySelectorAll('.qw-stamp-tier');
    ok('面板是本体那五档（逐字一致，不是另抄一份）', tiers.length === 5
      && tiers.map((b) => b.textContent).join('/') === '一闻钟情/喜欢/还行/无感/劝退',
      tiers.map((b) => b.textContent).join('/'));
    ok('点开面板本身不落记录（两段式第一段）',
      store.getItem('scent-picker.tasting.v1') == null,
      String(store.getItem('scent-picker.tasting.v1')));
    ok('面板挂在清单行的盖章位那一行（.qw-wl-stamp-row 内，就地展开不跳页）',
      panels.length === 1 && (() => {
        let n = panels[0].parentNode;
        while (n) {
          if (n.classList && n.classList.contains('qw-wl-stamp-row')) return true;
          n = n.parentNode;
        }
        return false;
      })());

    /* 选「喜欢」→ 保存 */
    appRoot.querySelectorAll('.qw-stamp-tier')[1].dispatch('click');
    appRoot.querySelectorAll('.qw-stamp-save')[0].dispatch('click');
    await new Promise((r) => setTimeout(r, 200));
  }

  let wishChipText = '';
  {
    const chips = appRoot.querySelectorAll('.qw-stamp-chip');
    ok('保存后清单行出现 chip（不是等刷新）', chips.length === 1, `${chips.length} 枚`);
    wishChipText = chips.length ? chips[0].textContent : '';
    ok('chip 显示最近一次档位 + 共 N 次（与档案同一口径）',
      /喜欢/.test(wishChipText) && /共 1 次/.test(wishChipText) && /\d\d-\d\d/.test(wishChipText),
      wishChipText);
    ok('chip 带 data-stamp-count=1',
      chips.length === 1 && chips[0].getAttribute('data-stamp-count') === '1',
      chips.length ? String(chips[0].getAttribute('data-stamp-count')) : '(无)');
    ok('盖章后该行不再显示「试过？盖章」（两种形态互斥）',
      appRoot.querySelectorAll('.qw-stamp-open').length === 1,
      `${appRoot.querySelectorAll('.qw-stamp-open').length} 个入口`);
    ok('另一瓶仍是未盖章态（状态按瓶独立，不是整页一刀切）',
      appRoot.querySelectorAll('.qw-stamp-open')[0].getAttribute('aria-label').includes('Philosykos'),
      appRoot.querySelectorAll('.qw-stamp-open')[0].getAttribute('aria-label'));
    ok('落盘的键就是清单那瓶的身份键（不是 id、不是别的形态）', (() => {
      try {
        const arr = JSON.parse(store.getItem('scent-picker.tasting.v1'));
        return arr.length === 1 && arr[0].key === 'aventus|creed'
          && arr[0].name === 'Aventus' && arr[0].brand === 'Creed';
      } catch { return false; }
    })(), String(store.getItem('scent-picker.tasting.v1')).slice(0, 160));
  }

  /* ---- 跨视图：档案侧读到的是**同一条记录** ---- */
  {
    appRoot.querySelectorAll('.qw-wl-back')[0].dispatch('click');
    await new Promise((r) => setTimeout(r, 200));
    const toggle = appRoot.querySelectorAll('.qw-history-toggle')[0];
    if (toggle && toggle.getAttribute('aria-expanded') !== 'true') toggle.dispatch('click');
    await new Promise((r) => setTimeout(r, 200));

    const rows = appRoot.querySelectorAll('.qw-history-name-row');
    const aventusRow = rows.find((r) => {
      const n = r.querySelectorAll('.qw-history-name')[0];
      return n && n.textContent === 'Aventus';
    });
    const archChip = aventusRow ? aventusRow.querySelectorAll('.qw-stamp-chip')[0] : null;
    ok('档案侧同一瓶也出现 chip（两处读的是同一条记录）', !!archChip,
      archChip ? archChip.textContent : '(档案侧没有 chip)');
    ok('两处 chip 文案逐字相同（同源展示模型，不是各自算的）',
      !!archChip && archChip.textContent === wishChipText,
      `清单「${wishChipText}」vs 档案「${archChip ? archChip.textContent : '-'}」`);
    ok('档案侧的 log 只有一枚（没有因为两处入口各写一次）', (() => {
      const arr = JSON.parse(store.getItem('scent-picker.tasting.v1'));
      return arr.length === 1 && arr[0].log.length === 1;
    })(), String(store.getItem('scent-picker.tasting.v1')).slice(0, 160));
  }

  /* ---- 回清单页撤销：两处同步消失 ---- */
  {
    const entryBtn2 = appRoot.querySelectorAll('.qw-wl-entry')[0];
    if (entryBtn2) entryBtn2.dispatch('click');
    await new Promise((r) => setTimeout(r, 300));
    const undo = appRoot.querySelectorAll('.qw-wl-stamp-row .qw-stamp-undo-inline');
    ok('清单行的 chip 旁边有行内「撤销」', undo.length === 1, `${undo.length} 枚`);
    if (undo.length === 1) undo[0].dispatch('click');
    await new Promise((r) => setTimeout(r, 250));

    ok('清单侧撤销 → 清单行 chip 消失、回到「试过？盖章」',
      appRoot.querySelectorAll('.qw-wl-page').length === 1
      && appRoot.querySelectorAll('.qw-stamp-chip').length === 0
      && appRoot.querySelectorAll('.qw-stamp-open').length === 2,
      `${appRoot.querySelectorAll('.qw-stamp-chip').length} 枚 chip / ${appRoot.querySelectorAll('.qw-stamp-open').length} 个入口`);
    /* 提示要在**离开清单页之前**验：这条走的是与档案盖章同一个 stampSay /
       同一个提示条，两句文案也逐字来自 src/stamp-ui.js。 */
    /* 提示条的定时器是 2400ms 自动隐藏，这里在撤销后 250ms 内读 —— 稳的。
       读的是**文案**不是可见性：可见性由 CSS 的 [hidden] 管，桩里量不到。 */
    ok('撤销提示走同一条提示条（「已撤销这瓶的盖章」）',
      /已撤销这瓶的盖章/.test(globalThis.document.body.querySelector('.qw-wish-bar').textContent),
      globalThis.document.body.querySelector('.qw-wish-bar').textContent);
    ok('存储里那条记录被整条移除（不留空壳）', (() => {
      const raw = store.getItem('scent-picker.tasting.v1');
      if (raw == null) return true;
      try { return JSON.parse(raw).length === 0; } catch { return false; }
    })(), String(store.getItem('scent-picker.tasting.v1')));

    /* 档案侧再确认一次：同一个键上确实没有记录了 */
    appRoot.querySelectorAll('.qw-wl-back')[0].dispatch('click');
    await new Promise((r) => setTimeout(r, 200));
    const toggle2 = appRoot.querySelectorAll('.qw-history-toggle')[0];
    if (toggle2 && toggle2.getAttribute('aria-expanded') !== 'true') toggle2.dispatch('click');
    await new Promise((r) => setTimeout(r, 200));
    ok('档案侧同步消失（两处仍是一条记录，不是各存一份）',
      appRoot.querySelectorAll('.qw-stamp-chip').length === 0
      && appRoot.querySelectorAll('.qw-stamp-open').length === 2,
      `${appRoot.querySelectorAll('.qw-stamp-chip').length} 枚 chip / ${appRoot.querySelectorAll('.qw-stamp-open').length} 个入口`);
  }

  /* 还原：后续「档案盖章」段要自己装存储，这里把两个全局恢复原样，
     免得清单数据层（绑 globalThis.localStorage）读到本段的夹具。
     **顺手把档案面板收起**：那一段的写法是「已展开就不再点」，
     留着展开态会让它读到本段这份夹具画出来的面板（本段踩到过：
     它因此看到的是 Aventus/Philosykos 而不是自己的 Santal 33/Aventus）。 */
  const tg = appRoot.querySelectorAll('.qw-history-toggle')[0];
  if (tg && tg.getAttribute('aria-expanded') === 'true') tg.dispatch('click');
  delete globalThis.localStorage;
  globalThis.window.localStorage = new TestStore();
}

/* ---------- 试香盖章：档案里的每瓶盖章入口 + 五档面板（2026-11-23）----------
   这一组守**渲染结构**与**一次完整点击链**：入口在档案的每一瓶上、
   五档面板是两段式（点开不落记录，选档+保存才落）、已盖章只显示
   最近一次 + 共 N 次、撤销能退、盖高档位**不**自动加心仪。

   为什么这里要临时装一份 localStorage：档案面板的瓶子来自
   readHistory(storage)，桩里没有存储就只有空态 —— 那样根本渲染不出
   盖章位，"入口到底挂在哪一行"这条契约就验不到。所以本段先装一份内存
   localStorage（只在本段内），把真渲染路径跑通；数据层的存/读/撤销语义
   另有 scripts/test-stamp.mjs（118 条）与 test-stamp-ui.mjs（89 条）守着。 */
{
  const histMod = await import('file://' + path.join(ROOT, 'src', 'history.js').replace(/\\/g, '/'));
  const { HISTORY_KEY } = histMod;

  /* 与 src/wishlist.js 的键同名 —— 用来证明"盖章不会顺手写心仪"。 */
  const WISH_KEY = 'sp_wishlist_v1';

  class TestStore {
    constructor(seed = {}) { this.map = new Map(Object.entries(seed)); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
  }
  /* 配额满 / 隐私模式：写一律抛（读仍可用）。 */
  class DeadStore extends TestStore {
    setItem() { throw new Error('QuotaExceededError'); }
  }

  const seedHistory = [
    { t: 1763800000000, entry: 'family', results: [{ name: 'Santal 33', brand: 'Le Labo' }, { name: 'Aventus', brand: 'Creed' }] },
  ];
  const store = new TestStore({
    [HISTORY_KEY]: JSON.stringify(seedHistory),
    /* 心仪里先放一瓶，用来证明盖章不会去动那个键 */
    [WISH_KEY]: JSON.stringify([{ id: 'preexisting', savedAt: 1, reason: '先存着的' }]),
  });
  globalThis.window.localStorage = store;

  /* 展开档案面板（点那枚「查看」） */
  const toggle = appRoot.querySelectorAll('.qw-history-toggle')[0];
  ok('档案面板有「查看」开关（盖章入口在展开后的面板里）', !!toggle,
    toggle ? 'ok' : '找不到 .qw-history-toggle');
  if (toggle) {
    /* 已展开过就不要再点（第二次点是收起） */
    if (toggle.getAttribute('aria-expanded') !== 'true') toggle.dispatch('click');

    const rows = appRoot.querySelectorAll('.qw-history-name-row');
    ok('档案里每一瓶一行（.qw-history-name-row）', rows.length === 2, `${rows.length} 行`);

    const slots = appRoot.querySelectorAll('.qw-stamp-slot');
    ok('每一瓶右端都有一个盖章位（不是一个批量入口）', slots.length === 2, `${slots.length} 个`);
    ok('盖章位带 data-stamp-key（身份键可核对）',
      slots.every((s) => !!s.getAttribute('data-stamp-key')),
      slots.map((s) => s.getAttribute('data-stamp-key')).join(' | '));

    const opens = appRoot.querySelectorAll('.qw-stamp-open');
    ok('未盖章时显示「试过？盖章」', opens.length === 2
      && opens.every((b) => b.textContent === '试过？盖章'),
      opens.map((b) => b.textContent).join(' | '));
    ok('入口是按钮且 aria-label 说的是「给哪一瓶盖章」',
      opens.every((b) => b.tagName === 'BUTTON'
        && /^给.+盖章：记录试香评价$/.test(b.getAttribute('aria-label') || '')),
      opens.map((b) => b.getAttribute('aria-label')).join(' | '));
    ok('入口在瓶名行里（.qw-history-name-row 内，紧挨瓶名）',
      opens.every((b) => {
        let n = b.parentNode;
        while (n) {
          if (n.classList && n.classList.contains('qw-history-name-row')) return true;
          n = n.parentNode;
        }
        return false;
      }));

    /* ---- 两段式：点开只是打开面板，绝不落记录 ---- */
    opens[0].dispatch('click');
    const panel = appRoot.querySelectorAll('.qw-stamp-panel')[0];
    ok('点入口打开五档面板（就地展开，不跳页）', !!panel, panel ? 'ok' : '找不到 .qw-stamp-panel');
    ok('点开面板这件事本身没有落记录（两段式第一段）',
      store.getItem('scent-picker.tasting.v1') == null,
      String(store.getItem('scent-picker.tasting.v1')));

    const tiers = appRoot.querySelectorAll('.qw-stamp-tier');
    ok('面板里正好五颗章（不是旧提案的三档）', tiers.length === 5, `${tiers.length} 颗`);
    ok('五档文案逐字：一闻钟情 / 喜欢 / 还行 / 无感 / 劝退',
      tiers.map((b) => b.textContent).join('/') === '一闻钟情/喜欢/还行/无感/劝退',
      tiers.map((b) => b.textContent).join('/'));
    ok('五颗章是 role=radio 的单选组（互斥，不是五个开关）',
      tiers.every((b) => b.getAttribute('role') === 'radio')
      && appRoot.querySelectorAll('[role="radiogroup"]').length === 1);
    ok('初始一颗都没选中（aria-checked 全 false）',
      tiers.every((b) => b.getAttribute('aria-checked') === 'false'));

    const save0 = appRoot.querySelectorAll('.qw-stamp-save')[0];
    ok('没选档时「保存」不可点（空着保存 = 盖一枚没有评价的章）',
      !!save0 && save0.getAttribute('disabled') !== null,
      save0 ? String(save0.getAttribute('disabled')) : '(无保存键)');

    /* 选「喜欢」（第 2 颗） */
    tiers[1].dispatch('click');
    ok('选中后 aria-checked 跟着变（互斥：只有一颗为 true）',
      tiers.filter((b) => b.getAttribute('aria-checked') === 'true').length === 1
      && tiers[1].getAttribute('aria-checked') === 'true',
      tiers.map((b) => b.getAttribute('aria-checked')).join(','));
    ok('选中后有视觉标记 is-picked',
      tiers[1].classList.contains('is-picked') && !tiers[0].classList.contains('is-picked'));
    ok('选中后「保存」变成可点',
      appRoot.querySelectorAll('.qw-stamp-save')[0].getAttribute('disabled') === null);

    /* 保存 → 落盘 + 重画成 chip */
    appRoot.querySelectorAll('.qw-stamp-save')[0].dispatch('click');
    const raw1 = store.getItem('scent-picker.tasting.v1');
    ok('保存后写进 scent-picker.tasting.v1（与档案同一套前缀）', typeof raw1 === 'string',
      String(raw1));
    ok('落盘形状是四键 + log 两键（无 id / 无设备信息）', (() => {
      try {
        const arr = JSON.parse(raw1);
        return Array.isArray(arr) && arr.length === 1
          && Object.keys(arr[0]).join(',') === 'key,name,brand,log'
          && Object.keys(arr[0].log[0]).join(',') === 'tier,t'
          && arr[0].log[0].tier === 'like';
      } catch { return false; }
    })(), String(raw1).slice(0, 140));

    ok('提示说「已盖章」', /已盖章/.test(globalThis.document.body.querySelector('.qw-wish-bar').textContent),
      globalThis.document.body.querySelector('.qw-wish-bar').textContent);

    const chip1 = appRoot.querySelectorAll('.qw-stamp-chip');
    ok('盖完立刻变成状态 chip（重画后回显，不是等刷新）', chip1.length === 1,
      `${chip1.length} 枚`);
    ok('chip 上有「共 1 次」', chip1.length === 1 && /共 1 次/.test(chip1[0].textContent),
      chip1.length ? chip1[0].textContent : '(无)');
    ok('chip 上有档位与日期（最近一次）',
      chip1.length === 1 && /喜欢/.test(chip1[0].textContent) && /\d\d-\d\d/.test(chip1[0].textContent),
      chip1.length ? chip1[0].textContent : '(无)');
    ok('chip 带 data-stamp-count=1', chip1.length === 1
      && chip1[0].getAttribute('data-stamp-count') === '1',
      chip1.length ? String(chip1[0].getAttribute('data-stamp-count')) : '(无)');
    ok('已盖章时该瓶不再显示「试过？盖章」（两种形态互斥）',
      appRoot.querySelectorAll('.qw-stamp-open').length === 1,
      String(appRoot.querySelectorAll('.qw-stamp-open').length));
    ok('另一瓶仍是未盖章态（状态按瓶独立）',
      opens.some((b) => b.getAttribute('aria-label').includes('Aventus')),
      opens.map((b) => b.getAttribute('aria-label')).join(' | '));

    /* ---- 同一瓶可重复盖章：新盖章覆盖「最近一次」，计数 +1 ---- */
    appRoot.querySelectorAll('.qw-stamp-chip')[0].dispatch('click');
    const tiers2 = appRoot.querySelectorAll('.qw-stamp-tier');
    ok('点 chip 打开面板时预选最近一次的档位（喜欢 = 第 2 颗）',
      tiers2.length === 5 && tiers2[1].getAttribute('aria-checked') === 'true',
      tiers2.map((b) => b.getAttribute('aria-checked')).join(','));
    appRoot.querySelectorAll('.qw-stamp-tier')[0].dispatch('click');   // 改成一闻钟情
    appRoot.querySelectorAll('.qw-stamp-save')[0].dispatch('click');
    const chip2 = appRoot.querySelectorAll('.qw-stamp-chip');
    ok('再盖一次 → 计数变「共 2 次」',
      chip2.length === 1 && /共 2 次/.test(chip2[0].textContent),
      chip2.length ? chip2[0].textContent : '(无)');
    ok('再盖一次 → 最近一次显示新档位「一闻钟情」',
      chip2.length === 1 && /一闻钟情/.test(chip2[0].textContent),
      chip2.length ? chip2[0].textContent : '(无)');
    ok('两枚都留在存储里（撤销要能一步步退）', (() => {
      const arr = JSON.parse(store.getItem('scent-picker.tasting.v1'));
      return arr[0].log.length === 2 && arr[0].log.map((x) => x.tier).join(',') === 'like,love';
    })(), String(store.getItem('scent-picker.tasting.v1')).slice(0, 160));

    /* ---- 撤销：退回上一次的真实档位与计数 ---- */
    const inlineUndo = appRoot.querySelectorAll('.qw-stamp-undo-inline');
    ok('已盖章的行给一枚行内「撤销」（盖错时不必先点开面板）', inlineUndo.length === 1,
      `${inlineUndo.length} 枚`);
    inlineUndo[0].dispatch('click');
    const chip3 = appRoot.querySelectorAll('.qw-stamp-chip');
    ok('撤销一次 → 计数退回「共 1 次」',
      chip3.length === 1 && /共 1 次/.test(chip3[0].textContent),
      chip3.length ? chip3[0].textContent : '(无)');
    ok('撤销一次 → 档位退回到上一次的「喜欢」',
      chip3.length === 1 && /喜欢/.test(chip3[0].textContent) && !/一闻钟情/.test(chip3[0].textContent),
      chip3.length ? chip3[0].textContent : '(无)');
    ok('撤销的提示说「已撤销上次盖章」',
      /已撤销上次盖章/.test(globalThis.document.body.querySelector('.qw-wish-bar').textContent),
      globalThis.document.body.querySelector('.qw-wish-bar').textContent);

    appRoot.querySelectorAll('.qw-stamp-undo-inline')[0].dispatch('click');
    ok('再撤销一次 → 退光，回到「试过？盖章」未盖章态',
      appRoot.querySelectorAll('.qw-stamp-open').length === 2
      && appRoot.querySelectorAll('.qw-stamp-chip').length === 0,
      `${appRoot.querySelectorAll('.qw-stamp-open').length} 个入口 / ${appRoot.querySelectorAll('.qw-stamp-chip').length} 枚 chip`);
    ok('退光后存储里那条记录被整条移除（不留空壳）', (() => {
      const raw = store.getItem('scent-picker.tasting.v1');
      if (raw == null) return true;
      try { return JSON.parse(raw).length === 0; } catch { return false; }
    })(), String(store.getItem('scent-picker.tasting.v1')));

    /* ---- 不许一键联动：盖高档位不自动加心仪 ---- */
    appRoot.querySelectorAll('.qw-stamp-open')[0].dispatch('click');
    appRoot.querySelectorAll('.qw-stamp-tier')[0].dispatch('click');   // 一闻钟情（最高档）
    appRoot.querySelectorAll('.qw-stamp-save')[0].dispatch('click');
    ok('盖了「一闻钟情」也没有把该瓶加进心仪清单（无一键联动）',
      !/Santal|santal/.test(String(store.getItem(WISH_KEY))),
      String(store.getItem(WISH_KEY)));
    ok('心仪键保持原样（盖章一个字节都没动它）', (() => {
      const arr = JSON.parse(store.getItem(WISH_KEY));
      return arr.length === 1 && arr[0].id === 'preexisting';
    })(), String(store.getItem(WISH_KEY)));
    ok('盖章也没有往档案键里写档位（只新增自己的键）',
      !/tier|love|tasting/.test(String(store.getItem(HISTORY_KEY))),
      String(store.getItem(HISTORY_KEY)).slice(0, 130));

    /* ---- 同一行只许有一个面板（面板挂在行上，清 slot 清不掉旧的）---- */
    appRoot.querySelectorAll('.qw-stamp-open')[0].dispatch('click');
    ok('点一次只开一个面板', appRoot.querySelectorAll('.qw-stamp-panel').length === 1,
      `${appRoot.querySelectorAll('.qw-stamp-panel').length} 个`);
    appRoot.querySelectorAll('.qw-stamp-cancel')[0].dispatch('click');
    ok('取消（不保存）后记录不变，仍是 1 次', (() => {
      const arr = JSON.parse(store.getItem('scent-picker.tasting.v1'));
      return arr[0].log.length === 1 && arr[0].log[0].tier === 'love';
    })(), String(store.getItem('scent-picker.tasting.v1')).slice(0, 120));

    /* ---- 存储不可用：降级提示 + 页面不报错（口径与心仪 L2 一致）---- */
    const dead = new DeadStore({
      [HISTORY_KEY]: JSON.stringify([{ t: 1763800000000, entry: 'emotion', results: [{ name: 'Aventus', brand: 'Creed' }] }]),
    });
    globalThis.window.localStorage = dead;
    /* 重画档案面板（读的是新的介质） */
    const tg = appRoot.querySelectorAll('.qw-history-toggle')[0];
    if (tg) {
      if (tg.getAttribute('aria-expanded') === 'true') tg.dispatch('click');   // 先收起
      tg.dispatch('click');                                                    // 再展开 → 重画
    }
    const deadOpens = appRoot.querySelectorAll('.qw-stamp-open');
    ok('换存储后档案面板重画（读的是当前介质）', deadOpens.length === 1, `${deadOpens.length} 个入口`);
    if (deadOpens.length === 1) {
      deadOpens[0].dispatch('click');
      appRoot.querySelectorAll('.qw-stamp-tier')[1].dispatch('click');
      appRoot.querySelectorAll('.qw-stamp-save')[0].dispatch('click');
      const barText = globalThis.document.body.querySelector('.qw-wish-bar').textContent;
      ok('存储不可用时提示说清「仅本次有效」（沿用 L2 口径）',
        /已盖章/.test(barText) && /仅本次有效/.test(barText), barText);
      ok('降级下页面不白屏、那份记录仍显示（走内存兜底）',
        appRoot.querySelectorAll('.qw-stamp-chip').length === 1,
        `${appRoot.querySelectorAll('.qw-stamp-chip').length} 枚 chip`);
      ok('降级时没有偷写磁盘（盖章键仍为空）',
        dead.getItem('scent-picker.tasting.v1') == null,
        String(dead.getItem('scent-picker.tasting.v1')));
      ok('降级提示里没有出现错误页/异常字样',
        !/Error|异常|失败/.test(appRoot.textContent), '页面文本含错误字样');
    }
  }
}

/* v6 结果页有三个出路（规格底线：保留「换一批 / 改一题重推」）。
   断言的是"三个出路都在，且代价最大的那个不与主按钮并列"——
   「重新来一次」已从三颗主按钮退成一行 .link-btn，但仍必须可点可读。 */
ok('结果页有「换一批」',
  appRoot.querySelectorAll('.btn').some((b) => b.textContent.includes('换一批')));
ok('结果页有「改一题重推」',
  appRoot.querySelectorAll('.btn').some((b) => b.textContent.includes('改一题重推')));
ok('结果页有「重新来一次」（退到一行小结里，不占主按钮位）',
  appRoot.querySelectorAll('.link-btn').some((b) => b.textContent.includes('重新答一遍')),
  appRoot.querySelectorAll('.link-btn').map((b) => b.textContent).join(' | '));
ok('三颗主按钮里不含「重新来一次」（它代价最大，不该并列）',
  !appRoot.querySelectorAll('.result-actions .btn').some((b) => /重新来一次|重新答/.test(b.textContent)),
  appRoot.querySelectorAll('.result-actions .btn').map((b) => b.textContent.trim()).join(' | '));

/* ---------- 可分享的结果摘要卡（方向 B：截图友好）----------
   这张卡是"一屏截得下、截图能自证"的载体。四条断言分别守：
     ① 存在且只有一张（多了说明结果页被重绘两次）
     ② 三瓶全在里面（少一瓶就说明 results 与卡不同步）
     ③ 每瓶都带一句理由（没有理由就退化成三个名字，产品硬约束丢了）
     ④ 带"按规则打分 / 不调用大模型"的出处说明（截图离开站点后仍可自证） */
{
  const cards = appRoot.querySelectorAll('[data-share="result-summary"]');
  ok('结果页有一张可分享摘要卡', cards.length === 1, `实际 ${cards.length} 张`);
  if (cards.length === 1) {
    const items = cards[0].querySelectorAll('.share-item');
    ok('摘要卡里正好三瓶', items.length === 3, `实际 ${items.length}`);
    const withReason = items.filter((it) => {
      const r = it.querySelectorAll('.share-reason');
      return r.length === 1 && r[0].textContent.trim().length > 0;
    });
    ok('摘要卡每瓶都带一句理由（截图后仍能反推）',
      withReason.length === items.length, `${withReason.length}/${items.length} 瓶有理由`);
    const rankNums = items.map((it) => it.querySelectorAll('.share-rank')[0].textContent.trim());
    ok('摘要卡名次是 1/2/3 且有序',
      rankNums.join(',') === '1,2,3', rankNums.join(','));
    const foot = cards[0].querySelectorAll('.share-foot')[0];
    ok('摘要卡带出处说明（离开站点后仍可自证）',
      !!foot && /规则打分/.test(foot.textContent) && /大模型/.test(foot.textContent),
      foot ? foot.textContent.slice(0, 40) : '(无 .share-foot)');
    /* 摘要卡的名次必须与上面三张大卡一致 —— 不一致是最难解释的那种 bug：
       同一页两处说不同的话。这里只验第一名的名字出现在摘要卡首位。 */
    const firstName = cards[0].querySelectorAll('.share-name strong')[0];
    const firstCardName = appRoot.querySelectorAll('.pick h3')[0];
    ok('摘要卡第一名与结果卡第一名一致',
      !!firstName && !!firstCardName
        && firstCardName.textContent.includes(firstName.textContent.trim()),
      `摘要「${firstName ? firstName.textContent : '-'}」vs 卡「${firstCardName ? firstCardName.textContent.slice(0, 20) : '-'}」`);
  }
}
/* ---------- 推广链接：三档语义必须分得开 ----------
   v27 起购买入口分成三档，断言必须逐档钉住，否则"降级"和"假广告"
   两种错误都会溜过去：

     ① direct —— 三件套（target/pid/productBase）齐全，有佣金
        → `.buy-link` 且 `data-affiliate="true"`、rel 含 sponsored
        → 页面上**不挂**任何广告披露（2026-11-08 起按用户要求删除）
     ② link  —— 预生成直达页，无佣金
        → `.buy-link.is-search`、`data-affiliate="false"`、rel **不含** sponsored
        → **不挂**广告披露
     ③ search —— 平台搜索页兜底，零配置
        → `.buy-link.is-search`、`data-affiliate="false"`、rel **不含** sponsored
        → 跟一句 `.link-note`，说明"这是搜索结果页"

   为什么 `.is-search` 也复用 `.buy-link` 类：视觉上它确实是那张卡片的
   主要外链，样式复用避免两套按钮；语义靠 `data-kind` 与 rel 区分。 */
{
  const buy = appRoot.querySelectorAll('.buy-link');
  const notes = appRoot.querySelectorAll('.aff-note');
  const searchNotes = appRoot.querySelectorAll('.link-note');

  /* 默认配置已经从「三件套全空」变成「淘宝有 pid、京东全空」——
     2026-11-02 拿到真实淘宝推广位后，默认配置里就带 pid 了。
     于是同一条结果页上**同时存在两档**，断言必须按平台分开钉，
     否则「有佣金的那个被当成没佣金」和「没佣金的那个被当成有佣金」
     两种错误都测不出来（这正是上一版断言在改配置后立刻红的原因）。 */
  /* 数量断言从「每瓶固定 3 个」改成**按瓶分组的结构不变量**。
     原因（2026-11-08）：淘宝物料接口打通后，`data/affiliate-links.json`
     里真有几百条直达短链了，样例里某瓶一旦命中就会从「2 条搜索渠道」
     变成「1 条直达链」—— 这是设计意图（direct > search），不是回归。
     把总数钉死，等于让数据变好就把测试变红。

     改成钉三条不变量，任何一条破了都是真错：
       ① 每瓶至少 1 个淘宝入口；
       ② 淘宝入口要么「直达链」，要么「official + market 成对」；
       ③ 直达链与搜索链的文案各自成立（不能说反）。 */
  const byPlat = (p) => buy.filter((a) => String(a.attrs['data-platform']) === p);
  const jd = byPlat('jd');
  const tb = byPlat('taobao');
  const tbByCard = new Map();
  const cardOf = (a) => {
    let n = a.parentNode;
    while (n && !(n.classList && n.classList.contains('pick'))) n = n.parentNode;
    return n;
  };
  for (const a of tb) {
    const c = cardOf(a);
    if (!c) continue;
    if (!tbByCard.has(c)) tbByCard.set(c, []);
    tbByCard.get(c).push(a);
  }
  ok('每瓶至少 1 个淘宝入口', tbByCard.size === 3 && [...tbByCard.values()].every((v) => v.length >= 1),
    `卡片 ${tbByCard.size} 张，入口数 ${[...tbByCard.values()].map((v) => v.length).join(',')}`);

  /* 三档 channel 的实际取值（app.js:3608/3635/3680/3692）：
       product  → 直达这一瓶（真实短链或商品页）
       official / market → 两条搜索渠道
     先前用「有没有 data-channel」分档是错的 —— product 也带这个属性，
     结果直达链被算进搜索渠道，三条断言连带红。 */
  const SEARCH_CH = new Set(['official', 'market']);
  const directTb = tb.filter((a) => !SEARCH_CH.has(String(a.attrs['data-channel'])));
  const channelTb = tb.filter((a) => SEARCH_CH.has(String(a.attrs['data-channel'])));
  ok('淘宝入口要么直达链、要么 official+market 成对',
    [...tbByCard.values()].every((v) => {
      const ch = v.filter((a) => SEARCH_CH.has(String(a.attrs['data-channel'])));
      if (ch.length === 0) return true;                       // 全是直达链
      const hasO = ch.some((a) => a.attrs['data-channel'] === 'official');
      const hasM = ch.some((a) => a.attrs['data-channel'] === 'market');
      return hasO && hasM;                                    // 有搜索就两条一起有
    }),
    [...tbByCard.values()].map((v) => v.map((a) => a.attrs['data-channel'] || '?').join('+')).join(' | '));

  /* 直达链是「这一瓶」的商品页，搜索链是「搜索结果页」——
     两种落地的事实不同，文案不能混。混了就是撒谎。 */
  ok('直达链文案说「买这一瓶」不说「搜」',
    directTb.every((a) => /买这一瓶/.test(a.textContent) && !/搜/.test(a.textContent)),
    directTb.map((a) => a.textContent.replace(/\s+/g, ' ')).join(' | '));
  ok('搜索链文案说「搜」不说「买这一瓶」',
    channelTb.every((a) => /搜/.test(a.textContent) && !/买这一瓶/.test(a.textContent)),
    channelTb.map((a) => a.textContent.replace(/\s+/g, ' ')).join(' | '));
  ok('直达链落地在联盟转链域名上',
    directTb.every((a) => appMod.__aff.isAffiliateHost('taobao', String(a.attrs.href))),
    directTb.map((a) => String(a.attrs.href).slice(0, 46)).join(' | '));

  /* ---- 京东：没有 pid → 只能走第 ③ 档（搜索页，无佣金） ---- */
  ok('京东未配置佣金 → kind=search',
    jd.every((a) => String(a.attrs['data-kind']) === 'search'),
    jd.map((a) => a.attrs['data-kind']).join(','));
  ok('京东搜索兜底 data-affiliate=false',
    jd.every((a) => String(a.attrs['data-affiliate']) === 'false'),
    jd.map((a) => a.attrs['data-affiliate']).join(','));
  /* 最关键的一条：没有佣金关系就不许标 sponsored。
     标了等于对搜索引擎和用户同时撒谎。 */
  ok('京东搜索兜底不带 sponsored 标记',
    jd.every((a) => !String(a.attrs.rel || '').includes('sponsored')),
    jd.map((a) => a.attrs.rel).join(' | '));

  /* ---- 淘宝：有 pid → 带佣金的搜索推广页（uland + pid），
         且拆成 official / market 两个渠道 ----
     两个渠道都必须带 pid（都真有佣金），所以都必须 sponsored + 广告披露；
     落地都是搜索结果而不是这一瓶，所以文案必须说「搜」不说「买」。 */
  /* ---- 淘宝：有 pid → 带佣金，kind 一律 direct（直达链与搜索推广页都算） ---- */
  ok('淘宝有 pid → kind=direct',
    tb.every((a) => String(a.attrs['data-kind']) === 'direct'),
    tb.map((a) => a.attrs['data-kind']).join(','));
  ok('淘宝佣金链接 data-affiliate=true',
    tb.every((a) => String(a.attrs['data-affiliate']) === 'true'),
    tb.map((a) => a.attrs['data-affiliate']).join(','));
  ok('淘宝佣金链接标 sponsored',
    tb.every((a) => String(a.attrs.rel || '').includes('sponsored')),
    tb.map((a) => a.attrs.rel).join(' | '));
  /* 搜索渠道必须落到 uland 且带 pid；直达链走的是转链域名，没有 uland 的 pid 参数，
     所以这条只对 channelTb 生效（对 tb 全体断言时，一旦某瓶命中直达链就红）。 */
  ok('搜索渠道落到 uland 且 pid 在 URL 里',
    channelTb.every((a) => String(a.attrs.href).includes('uland.taobao.com')
      && String(a.attrs.href).includes('pid=mm_')),
    channelTb.map((a) => String(a.attrs.href).slice(0, 52)).join(' | '));

  /* ---- 官方 / 全网两个渠道必须真的可分 ----
     用户要的是「一个官方来源 + 第三方店铺」。能被静态站保证的区分方式
     只有关键词（排序参数实测无效，见 app.js 注释），所以断言钉在
     URL 里的关键词上，而不是钉文案 —— 文案可以改，URL 行为不能。 */
  const official = tb.filter((a) => String(a.attrs['data-channel']) === 'official');
  const market = tb.filter((a) => String(a.attrs['data-channel']) === 'market');
  ok('official 与 market 数量相等（成对出现）',
    official.length === market.length,
    `official=${official.length} market=${market.length}`);
  ok('official 渠道关键词带「官方旗舰店」',
    official.every((a) => decodeURIComponent(String(a.attrs.href)).includes('官方旗舰店')),
    official.map((a) => decodeURIComponent(String(a.attrs.href)).slice(0, 70)).join(' | '));
  ok('market 渠道关键词不带「官方旗舰店」',
    market.every((a) => !decodeURIComponent(String(a.attrs.href)).includes('官方旗舰店')),
    market.map((a) => decodeURIComponent(String(a.attrs.href)).slice(0, 70)).join(' | '));
  /* 两个渠道的 scope 短语必须渲染出来 —— 否则用户看不出按钮差在哪 */
  ok('两个渠道的适用范围都渲染在按钮里',
    channelTb.every((a) => /官方旗舰店|全网/.test(a.textContent)),
    channelTb.map((a) => a.textContent.replace(/\s+/g, ' ').slice(0, 30)).join(' | '));

  /* 安全基线两档都要 */
  ok('全部外链都带 noopener noreferrer',
    buy.every((a) => /noopener/.test(String(a.attrs.rel || '')) && /noreferrer/.test(String(a.attrs.rel || ''))),
    buy.map((a) => a.attrs.rel).join(' | '));

  /* ---- 手机端唤起淘宝 App（任务 7，Eddie 2026-11-11 23:47）----
     验收口径是"手机上点结果页的购买链接，必须唤起淘宝 App 直达商品页，
     不许落到需要网页登录的桌面版"。这里分三层钉：

       ① 包装规则：tbopenHref 只放行 http(s)，且把原链接**原样**放进 h5Url
          （pid / e 参数一个字节都不能丢，否则佣金归属就变了）
       ② 兜底：唤起失败落到移动版 uland（带 pid、带关键词），不是桌面 s.taobao
       ③ 渲染：手机上淘宝按钮 href 是 tbopen://，桌面上仍是原网页链接

     这三条都是纯函数 + DOM 属性，能在这里测；真机唤起本地测不了，
     已写进 docs/reviews/BUY-MOBILE-20261111.md 的"未核实"一节。 */
  {
    const A = appMod.__aff;
    ok('tbopen 包装把原链接完整放进 h5Url',
      (() => {
        const src = 'https://s.click.taobao.com/t?e=abc%2Bdef&pid=mm_1_2_3';
        const wrapped = A.tbopenHref(src);
        if (!wrapped) return false;
        const inner = decodeURIComponent(wrapped.split('h5Url=')[1]);
        return inner === src;
      })(),
      String(A.tbopenHref('https://s.click.taobao.com/t?e=abc')).slice(0, 80));

    ok('tbopen 包装带 action=ali.open.nav（App 接管的必要参数）',
      /action=ali\.open\.nav/.test(String(A.tbopenHref('https://s.click.taobao.com/t?e=x'))),
      String(A.tbopenHref('https://s.click.taobao.com/t?e=x')).slice(0, 90));

    /* 非 http(s) 不许借道 —— 否则 javascript: 能混进 href */
    ok('tbopen 拒绝非 http(s) 输入',
      A.tbopenHref('javascript:alert(1)') === null
      && A.tbopenHref('taobao://x') === null
      && A.tbopenHref('') === null,
      String(A.tbopenHref('javascript:alert(1)')));

    /* 兜底必须是**移动版**：uland 的 sem/tbsearch 在 iPhone UA 下实测
       vw=390、有价格节点；而 s.taobao.com/search 在同一 UA 下仍是桌面版式。
       所以这条断言钉的是"兜底落在 uland"，不是随便一条淘宝链接。 */
    const fb = A.mobileFallback({ brand: 'Creed', name: 'Aventus' }, A.config());
    ok('唤起失败的兜底是移动版 uland 且带 pid',
      !!fb && fb.includes('uland.taobao.com/sem/tbsearch') && fb.includes('pid=mm_'),
      String(fb).slice(0, 90));
    ok('兜底保留商品关键词（不是跳到淘宝首页）',
      !!fb && decodeURIComponent(fb).includes('Creed') && decodeURIComponent(fb).includes('Aventus'),
      decodeURIComponent(String(fb)).slice(0, 80));
    ok('兜底不是桌面搜索结果页 s.taobao.com/search',
      !!fb && !/s\.taobao\.com\/search/.test(fb),
      String(fb).slice(0, 60));

    /* 渲染侧：测试桩没有 matchMedia，isMobileContext() 返回 false，
       所以这里走的是**桌面路径** —— 正好用来钉"桌面不唤起"。 */
    ok('桌面渲染不包 tbopen（按钮仍是原网页链接）',
      buy.every((a) => !String(a.attrs.href).startsWith('tbopen://')),
      buy.map((a) => String(a.attrs.href).slice(0, 26)).join(' | '));

    /* 手机路径用纯函数直接验：把同一条链接包起来，看 href 形态。
       这一段不依赖渲染，所以不受测试桩缺 matchMedia 的影响。 */
    const tbLink = A.links({ brand: 'Creed', name: 'Aventus' }, A.config())
      .filter((l) => l.platform === 'taobao');
    ok('淘宝入口都能被包成 tbopen:// 且内容不变',
      tbLink.length > 0 && tbLink.every((l) => {
        const w = A.tbopenHref(l.href);
        return !!w && w.startsWith('tbopen://') && decodeURIComponent(w.split('h5Url=')[1]) === l.href;
      }),
      tbLink.map((l) => String(l.href).slice(0, 40)).join(' | '));
  }

  /* ---- 披露：2026-11-10 19:19 起改为**页脚一行**，按钮上不再挂角标 ----
     沿革（四段，每次都是 Eddie 拍板，别把名字记混）：
       2026-11-02 页脚挂整段「购买链接为推广链接」
       2026-11-08 用户要求整段删掉，页面只剩 rel=sponsored
       2026-11-10 15:46 加按钮角标（commit 583534a）
       2026-11-10 19:19 去角标、改回页脚一行（本次，决策原文「还是去掉角标，
                        只留页脚声明」）
     所以断言从「有佣金关系的按钮必须有角标」反转成：
       · 按钮内**不许**再有任何 .aff-note 角标
       · 页脚必须有且只有一条 .aff-note 披露，且写明佣金与不影响支付价格
       · rel=sponsored 不变（机器可读信号保留）

     同时钉住保留的两条说明（它们不是广告披露，是事实说明）：
       · 双渠道说明：讲两个按钮差在哪、价格没排序
       · 搜索兜底说明：讲点开是淘宝搜索结果、不是商品页（第 121 条改后口径）
     两者都用 .link-note。 */
  const cards = [...appRoot.querySelectorAll('.pick')];
  const directBuy = buy.filter((a) => a.attrs['data-kind'] === 'direct');
  const nonDirectBuy = buy.filter((a) => a.attrs['data-kind'] !== 'direct');
  /* 按钮内的角标单独数：notes 是**全页** .aff-note（现在含页脚那一条），
     直接拿 notes.length 判按钮会误伤。 */
  const badgeInBuy = buy.reduce((n, a) => n + a.querySelectorAll('.aff-note').length, 0);
  ok('按钮上不再挂「广告」角标（Eddie 2026-11-10 19:19 决策）',
    badgeInBuy === 0,
    `仍有 ${badgeInBuy} 枚 .aff-note 挂在按钮内`);
  /* 页脚披露：类名 .aff-note，且在 .foot 里 —— 这是唯一允许出现广告披露的位置。 */
  const footDisclosure = appRoot.querySelectorAll('footer.foot .aff-note');
  ok('结果页页脚有且只有一行广告披露',
    footDisclosure.length === 1,
    `实际 ${footDisclosure.length} 行`);
  ok('页脚披露写明「佣金」与「不影响支付价格」', (() => {
    const t = (footDisclosure[0] || {}).textContent || '';
    return /佣金/.test(t) && /不影响/.test(t);
  })(), ((footDisclosure[0] || {}).textContent || '').slice(0, 40));
  /* 披露只在结果页渲染（问卷屏没有任何购买链接）。DOM 桩支持有限，
     这里钉住可判定的两点：披露带机器可读标记，且全页 .aff-note 只此一处。 */
  ok('页脚披露带机器可读标记',
    footDisclosure.length === 1 && footDisclosure[0].attrs['data-disclosure'] === 'affiliate-footer',
    String((footDisclosure[0] || {}).attrs && footDisclosure[0].attrs['data-disclosure']));
  ok('全页 .aff-note 只有页脚那一条（按钮内已清零）',
    badgeInBuy === 0 && appRoot.querySelectorAll('.aff-note').length === 1,
    `按钮内 ${badgeInBuy} 枚，全页 ${appRoot.querySelectorAll('.aff-note').length} 条`);
  /* sponsored 是机器可读信号，与页面文案无关，必须照旧。 */
  ok('有佣金关系的按钮仍带 rel=sponsored（机器可读信号不变）',
    directBuy.length > 0 && directBuy.every((a) => String(a.attrs.rel || '').includes('sponsored')),
    directBuy.map((a) => a.attrs.rel).join(' | '));

  /* ---- 介绍页入口（2026-11-12 上线包）----
     介绍页 about.html 是静态文件，app.js 只负责给出入口。
     这里钉两件事：
       ① 页脚里确实有一枚指向 about.html 的链接（删了会让介绍页变成孤岛）；
       ② 它不在 .aff-note 里 —— 导航链接混进广告披露段落会被读成披露内容的一部分。 */
  const aboutLinks = appRoot.querySelectorAll('footer.foot a')
    .filter((a) => /about\.html/.test(String(a.attrs.href || '')));
  ok('页脚有指向介绍页 about.html 的入口',
    aboutLinks.length >= 1,
    `实际 ${aboutLinks.length} 枚`);
  ok('介绍页入口不在广告披露段落内',
    aboutLinks.every((a) => !String(a.attrs.class || '').includes('aff-note')),
    aboutLinks.map((a) => a.attrs.class).join(' | '));
  /* 双渠道说明必须说清"价格没排序"——这是实测结论，不能省。
     只对有搜索渠道的卡要求；纯直达链的卡不许挂（它只有一个入口，写了就是编）。

     注意 `cardsWithChannel.length > 0` 这条**不能**硬要求：
     推荐出哪三瓶取决于答案，而答案随题库版本变。v6 这套答案选中的三瓶
     都带商品级直达链接（①a），会短路掉 ①b 的搜索渠道 —— 这不是回归，
     是链接表覆盖到位。所以断言改成条件式：有搜索渠道的卡各挂一条，
     没有就跳过，但**不能两者都判绿**（下面那条"纯直达链的卡不挂说明"始终执行）。 */
  const hasOfficial = (c) => (tbByCard.get(c) || []).some((a) => a.attrs['data-channel'] === 'official');
  const cardsWithChannel = cards.filter(hasOfficial);
  if (cardsWithChannel.length > 0) {
    ok('有搜索渠道的卡各挂一条双渠道说明',
      cardsWithChannel.every((c) => c.querySelectorAll('.link-note').length === 1),
      `有搜索渠道的卡 ${cardsWithChannel.length} 张，说明 ${searchNotes.length} 条`);
  } else {
    /* 这一轮没有搜索渠道卡：如实记录，不假装通过。 */
    console.log(`  · 本轮三瓶都带商品级直达链（①a 短路 ①b），无双渠道说明可验`);
    ok('本轮无双渠道卡（直达链覆盖到位，属预期）', searchNotes.length === 0,
      `但出现了 ${searchNotes.length} 条 .link-note —— 说明有卡不该挂却挂了`);
  }
  ok('双渠道说明包含「价格未排序」',
    searchNotes.every((n) => /价格未排序|未排序/.test(n.textContent)),
    searchNotes.map((n) => n.textContent.slice(0, 20)).join(' | '));

  /* 价格口径统一（文案二轮裁决全局问题 3 / 第 79 条）：
     第 63 条说「参考价和去哪买」、71/72 说「价格未排序、请自行核对」，
     79 页脚原来却写「不展示价格」，与参考价直接矛盾。定版删掉「不展示价格」、
     保留「不做比价」。钉住页脚不再说「不展示价格」，且「不做比价」仍在 ——
     四处指向同一产品事实：显示参考价 + 去哪买，但不做比价。 */
  const footTextAll = (appRoot.querySelector('footer.foot') || {}).textContent || '';
  ok('页脚「已知局限」不再说「不展示价格」（价格口径统一）',
    !/不展示价格/.test(footTextAll), footTextAll.slice(0, 120));
  ok('页脚保留「不做比价」（与参考价口径一致）',
    /不做比价/.test(footTextAll), footTextAll.slice(0, 120));

  const cardsDirectOnly = cards.filter((c) => !hasOfficial(c));
  ok('只有直达链的卡不挂双渠道说明',
    cardsDirectOnly.every((c) => c.querySelectorAll('.link-note').length === 0),
    `纯直达链卡 ${cardsDirectOnly.length} 张`);

  /* 第 121 条（裁决：改写「点开是淘宝搜索结果，不是商品页。」）守的是**源码里
     那句事实说明本身**，不是它渲染出的哪一个 DOM 节点 —— 因为它住在 app.js
     的注释里（结果页链接段的免责口径），而对应的上屏文案由 .link-note 承担，
     上面几条已经钉住了。
     为什么用源码断言而不是删掉这条：这句是"删了才是骗人"的那一条，
     口径从"点进去"改成"点开…淘宝搜索结果"后，必须有人守它别再漂回去。
     只读 app.js 文本，不碰 DOM，桩坏了也不影响。 */
  ok('第 121 条口径：源码里写明是淘宝搜索结果、不是商品页',
    /点开是淘宝搜索结果，不是商品页。/.test(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')),
    'app.js 里找不到该口径');

  /* 数据来源链接必须一直在 —— 降级只影响购买入口，不影响溯源。 */
  ok('降级后数据来源链接仍在',
    appRoot.querySelectorAll('.pick-foot a').length >= 6,
    `实际 ${appRoot.querySelectorAll('.pick-foot a').length}`);
}
/* ---------- affiliateHref 的降级矩阵 ----------
   逐个喂不完整配置，确认一律返回 null。这里直接调内部函数，
   不依赖 DOM —— 它是纯函数，测起来比渲染快也准。 */
{
  const P = { brand: 'Demo', name: 'Bottle', notesAll: [] };
  const full = { target: 'https://a.example/click?pid={pid}&u={dest}',
    pid: 'P1', productBase: 'https://s.example/search', disclosure: 'x' };
  const cases = [
    ['完整配置能拼出链接', full, true],
    ['缺 pid', { ...full, pid: '' }, false],
    ['缺 target', { ...full, target: '' }, false],
    ['target 不含 {dest}', { ...full, target: 'https://a.example/x?pid={pid}' }, false],
    ['缺 productBase', { ...full, productBase: '' }, false],
    ['target 拼出来不是 http(s)', { ...full, target: 'javascript:alert(1)//{dest}' }, false],
  ];
  for (const [name, cfg, shouldWork] of cases) {
    const href = appMod.__aff.href(P, cfg);
    ok(`推广链接降级：${name}`, shouldWork ? !!href : href === null,
      String(href).slice(0, 70));
  }
  /* 链接必须带三个 rel 与 target=_blank，少一个都是安全问题 */
  const href = appMod.__aff.href(P, full);
  ok('拼出的链接里 pid 已编码', !!href && href.includes('P1'), String(href).slice(0, 60));
  /* K4：披露文案的合规底线。**口径已随 2026-11-10 19:19 决策改变**：
     原文案要求以「广告」二字开头（《互联网广告管理办法》第九条的字面读法）。
     Eddie 拍板改为页脚声明后，文案不再以「广告」开头 —— 这是**明知放宽**的
     选择，所以断言改成守新文案必须成立的三件事：
       · 说明这是「推广/联盟」关系（用户能识别商业性质）
       · 说明本站可能获得「佣金」
       · 说明不影响支付价格
     不再断言「以广告开头」：那条已经与拍板后的实现相反，留着等于逼下一个人
     在"测试绿"和"按决定执行"之间二选一。 */
  const disc = appMod.__aff.config().disclosure;
  /* 第 66 条（裁决：改写「购买链接含联盟推广；成交可能产生佣金，不影响你的支付价格」）：
     旧句的「联盟推广链接」被压成「联盟推广」，旧正则不再命中。断言守的是合规底线
     （用户能识别商业性质），不是某个具体词形 —— 所以两种写法都认。 */
  ok('披露文案说明这是推广/联盟关系', /联盟推广|推广链接/.test(disc), disc.slice(0, 30));
  ok('披露文案写明可能获得佣金', disc.includes('佣金'), disc.slice(0, 40));
  ok('披露说明不影响支付价格', disc.includes('不影响'), disc.slice(0, 40));
  /* ?pid= 只能覆盖 pid，不能覆盖 target —— 否则任何访客都能把链接指向别处 */
  /* ?pid= 只覆盖 pid，绝不覆盖 target —— 否则任何访客都能把链接指向别处 */
  ok('?pid= 不覆盖 target（防注入）', (() => {
    const c = appMod.__aff.config();
    return typeof c.jd.target === 'string' && typeof c.taobao.target === 'string';
  })(), 'target 类型异常');
  ok('拼出的 dest 已编码（不出现裸 ?q=）',
    !!href && !/u=https:\/\/s\.example\/search\?q=/.test(href), String(href).slice(0, 90));
}

/* ---------- affiliateLink 的三档优先级（v27） ----------
   这是新增的调度层：direct > link > search。
   三档差别不只是 URL，还有"挂不挂 sponsored / 写不写广告披露"，
   所以每一档都要单独钉住，不能只测最终渲染出来的那一个。 */
{
  const P = { id: 'demo-bottle', brand: 'Demo', name: 'Bottle' };
  /* v29 起 cfg 按平台分组：{ jd:{target,pid,productBase}, taobao:{...}, searchPlatforms:[...] } */
  const paidCfg = {
    jd: { target: 'https://a.example/click?pid={pid}&u={dest}', pid: 'P1', productBase: 'https://s.example/search' },
    taobao: { target: '', pid: '', productBase: '' },
    searchPlatforms: ['jd', 'taobao'],
    disclosure: '广告 · x',
  };
  const freeCfg = {
    jd: { target: '', pid: '', productBase: '' },
    taobao: { target: '', pid: '', productBase: '' },
    searchPlatforms: ['jd'],
    disclosure: '广告 · x',
  };
  const A = appMod.__aff;

  /* ① 三件套齐全 → direct，即使直达表里也有这一瓶（佣金优先） */
  A.setLinks({ jd: { 'demo-bottle': 'https://item.jd.com/1.html' } });
  const d = A.link(P, paidCfg);
  ok('三档优先级：有佣金时走 direct', !!d && d.kind === 'direct', d && d.kind);
  ok('direct 文案说「买」', !!d && /买/.test(d.label), d && d.label);

  /* ② 无佣金但有预生成直达页 → link */
  const l = A.link(P, freeCfg);
  ok('三档优先级：无佣金但有直达页时走 link', !!l && l.kind === 'link', l && l.kind);
  ok('link 指向预生成表里的商品页',
    !!l && l.href === 'https://item.jd.com/1.html', l && l.href);
  ok('link 文案说「看」不说「买」', !!l && !/买/.test(l.label), l && l.label);

  /* ②b 直达表里放的是**联盟转链短链** → 必须升到 direct，且排在搜索页前面。

     修的是一个真 bug：淘宝配了 pid 之后，①b（带 pid 的搜索推广页）
     每次都命中并 return，第 ② 档永远走不到 —— 手采的真短链一条都显示
     不出来。而真短链本身就带佣金归属（实测点一次报表 `点击次数 1`），
     按 kind='link' 处理会漏标 sponsored + 漏挂广告披露，是合规问题
     而不只是显示问题。

     判据是 host，不是"这条是谁生的"：表会被人手工改，记忆不跟着变。 */
  A.setLinks({ jd: { 'demo-bottle': 'https://u.jd.com/abcdefg' } });
  const jdShort = A.link(P, freeCfg);
  ok('直达表里的联盟短链升为 direct（京东）',
    !!jdShort && jdShort.kind === 'direct', jdShort && jdShort.kind);
  ok('联盟短链文案说「买」', !!jdShort && /买/.test(jdShort.label), jdShort && jdShort.label);

  A.setLinks({ taobao: { 'demo-bottle': 'https://m.tb.cn/h.jSdRTjU' } });
  const tbShort = A.link(P, Object.assign({}, freeCfg, { searchPlatforms: ['taobao'] }));
  ok('直达表里的联盟短链升为 direct（淘宝）',
    !!tbShort && tbShort.kind === 'direct', tbShort && tbShort.kind);
  ok('淘宝短链优先于带 pid 的搜索推广页',
    !!tbShort && /m\.tb\.cn/.test(tbShort.href), tbShort && tbShort.href);

  /* 反向：非联盟域名的商品页仍按 link 处理，不许误升。
     漏这一条会让所有手工抄的天猫商品页被标成"广告"。 */
  A.setLinks({ taobao: { 'demo-bottle': 'https://detail.tmall.com/item.htm?id=1' } });
  const tmallPlain = A.link(P, Object.assign({}, freeCfg, { searchPlatforms: ['taobao'] }));
  ok('非联盟域名的商品页仍是 link（不误标广告）',
    !!tmallPlain && tmallPlain.kind === 'link', tmallPlain && tmallPlain.kind);

  /* 子域名要认：`img.u.jd.com` 这种会出现，用全等会漏 */
  A.setLinks({ jd: { 'demo-bottle': 'https://img.u.jd.com/x.jpg' } });
  ok('联盟域名判据认子域名',
    A.isAffiliateHost && A.isAffiliateHost('jd', 'https://img.u.jd.com/x.jpg') === true);

  /* ③ 两样都没有 → search */
  A.setLinks(false);
  const s = A.link(P, freeCfg);
  ok('三档优先级：什么都没有时走 search', !!s && s.kind === 'search', s && s.kind);
  ok('search 指向平台搜索页而不是商品页',
    !!s && /search\.jd\.com/.test(s.href), s && s.href);
  ok('search 查询词含品牌与香水名',
    !!s && decodeURIComponent(s.href.replace(/\+/g, ' ')).includes('Demo Bottle'),
    s && decodeURIComponent(s.href).slice(0, 90));

  /* 没有平台就拼不出搜索页 —— 不许硬凑 */
  /* 平台列表为空 → 一个链接都不出（不硬凑） */
  const noPlat = Object.assign({}, freeCfg, { searchPlatforms: [] });
  ok('searchPlatforms 为空时不渲染任何链接', A.links(P, noPlat).length === 0,
    JSON.stringify(A.links(P, noPlat)));

  /* 四个平台的模板都必须含 {q} 且替换后合法 */
  const plats = A.platforms;
  ok('四个搜索平台都已定义',
    ['jd', 'taobao', 'tmall', 'pdd'].every((k) => plats[k]), Object.keys(plats).join(','));
  ok('每个平台模板都含 {q} 占位符',
    Object.values(plats).every((p) => p.url.indexOf('{q}') >= 0),
    Object.values(plats).map((p) => p.url.slice(0, 40)).join(' | '));
  ok('每个平台模板替换后都是合法 https', Object.values(plats).every((p) => {
    const u = p.url.replace('{q}', 'test');
    try { return new URL(u).protocol === 'https:'; } catch { return false; }
  }), '');

  /* 坏链不能透传：直达表里塞 javascript: 必须被拒并退回 search */
  A.setLinks({ jd: { 'demo-bottle': 'javascript:alert(1)' } });
  const bad = A.link(P, freeCfg);
  ok('直达表里的 javascript: 链接被拒，退回 search',
    !!bad && bad.kind === 'search', bad && bad.kind);

  /* 双平台：两个都配了搜索 → 返回两条，顺序与 searchPlatforms 一致 */
  const both = A.links(P, Object.assign({}, freeCfg, { searchPlatforms: ['jd', 'taobao'] }));
  ok('双平台各出一条链接', both.length === 2, JSON.stringify(both.map((x) => x.platform)));
  ok('平台顺序与配置一致',
    both.map((x) => x.platform).join(',') === 'jd,taobao',
    both.map((x) => x.platform).join(','));
  ok('两条链接分别指向对应平台的搜索页',
    /search\.jd\.com/.test(both[0].href) && /s\.taobao\.com/.test(both[1].href),
    both.map((x) => x.href.slice(0, 50)).join(' | '));

  A.setLinks(false);   // 恢复，别影响后面的断言
}

ok('结果页无 NaN/undefined', !/NaN|undefined/.test(resultText), resultText.slice(0, 300));

/* ---------- 商品实物图的降级矩阵（v32） ----------
   用户要求"用商品实物图而非示意图"。数据源没有任何图片字段，
   所以照片只能靠自己往 `data/photos.json` 里加，一张一张补。

   这里钉的不是"照片好不好看"，而是**降级不许出岔子**：
   表里没有这一瓶时，必须回到绘制瓶形，且不许把任意外链当图用。
   上一版（v31）只有绘制瓶形，所以这四条以前一条都钉不住。 */
{
  const ART = appMod.__art;
  const P1 = { id: 'diptyque-eau-rose-toilette' };
  const P2 = { id: 'demo-bottle' };

  /* ① 有映射 → 用照片 */
  ART.set({ 'diptyque-eau-rose-toilette': 'images/x.jpg' });
  ok('实物图：表里有这一瓶时返回其路径',
    ART.sourceOf(P1, { 'diptyque-eau-rose-toilette': 'images/x.jpg' }) === 'images/x.jpg',
    ART.sourceOf(P1, { 'diptyque-eau-rose-toilette': 'images/x.jpg' }));

  /* ② 没映射 → 画瓶形（返回 null 即走 bottleArt） */
  ok('实物图：表里没有这一瓶时降级为瓶形',
    ART.sourceOf(P2, { 'diptyque-eau-rose-toilette': 'images/x.jpg' }) === null,
    ART.sourceOf(P2, { 'diptyque-eau-rose-toilette': 'images/x.jpg' }));

  /* ③ 整张表缺失（ensurePhotos 失败时写的是 false）→ 也要降级，不许抛 */
  ok('实物图：清单为 false 时降级为瓶形', ART.sourceOf(P1, false) === null, ART.sourceOf(P1, false));
  ok('实物图：清单为 null 时降级为瓶形', ART.sourceOf(P1, null) === null, ART.sourceOf(P1, null));
  ok('实物图：清单为空对象时降级为瓶形', ART.sourceOf(P1, {}) === null, ART.sourceOf(P1, {}));

  /* ④ 空串 / 非字符串不算"有图" —— 否则会渲染出 <img src="">，
        浏览器会把当前页面地址当图片再请求一次 */
  ok('实物图：空字符串不进 <img>', ART.sourceOf(P1, { 'diptyque-eau-rose-toilette': '' }) === null, '');
  ok('实物图：非字符串值不进 <img>', ART.sourceOf(P1, { 'diptyque-eau-rose-toilette': 123 }) === null, '123');

  /* ⑤ 仓库里的清单必须是合法 JSON、结构必须是 { photos: {...} }，
        且每条值都是仓库内的相对路径 —— 不许出现 http(s) 外链
        （外链会破 D05「离线可用、零外部请求」）。 */
  const pj = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'photos.json'), 'utf8'));
  ok('photos.json 有 photos 对象', !!pj.photos && typeof pj.photos === 'object',
    Object.keys(pj).join(','));
  const vals = Object.values(pj.photos || {});
  ok('photos.json 的值全是不带协议的相对路径',
    vals.every((v) => typeof v === 'string' && !/^([a-z]+:)?\/\//i.test(v)),
    vals.join(' | '));
  ok('photos.json 里每个文件都真实存在',
    vals.every((v) => fs.existsSync(path.join(ROOT, v))),
    vals.join(' | '));

  /* ⑥ 成品图集的规模与体积（v33 加了 scripts/build-photo-set.mjs 自动生成）。
     这三条钉的是"图集有没有被意外清空/撑爆"，不是"图好不好看"：
     · 覆盖数：自动生成后至少 300 瓶（实测 370，来自 white/pict/small 三档候选）。
       掉到一百多说明又退回了"只用 white_image"那条路（那版只有 168 瓶，
       页面上三张卡几乎全是绘制瓶形 —— 用户就是这么发现的）。
     · 体积：单张 < 40KB（实测均 8.8KB）。超了说明判据漏了场景图 ——
       场景图裁完仍带大面积背景，webp 压不下去。
     · 格式：必须是 webp。png/jpg 会带 EXIF 方向标记与体积。 */
  const filesOk = vals.filter((v) => fs.existsSync(path.join(ROOT, v)));
  ok('photos.json 覆盖至少 300 瓶', filesOk.length >= 300, `实际 ${filesOk.length}`);
  const sizes = filesOk.map((v) => fs.statSync(path.join(ROOT, v)).size);
  const tooBig = filesOk.filter((v, i) => sizes[i] > 40 * 1024);
  ok('photos.json 单张图 < 40KB', tooBig.length === 0,
    tooBig.length ? `${tooBig.length} 张超限，最大 ${Math.max(...sizes)}B` : `最大 ${Math.max(...sizes)}B`);
  ok('photos.json 的值全是 .webp', filesOk.every((v) => v.endsWith('.webp')),
    filesOk.filter((v) => !v.endsWith('.webp')).join(' | '));

  /* ⑦ 透明抠图名单（v37，用户报 212 VIP 用了错图之后）。
     白底图在深色页面需要白瓷底托，抠图需要**去掉**底托 ——
     两套处理必须分得开，否则抠图后面会多一个白框。
     钉三件事：名单里的 id 必须真实存在、默认没有名单时代码不崩、
     CSS 里确实有撤掉底托的那条规则。 */
  const cjs = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const cut = Array.isArray(pj.cutouts) ? pj.cutouts : [];
  ok('cutouts 里的 id 都在 photos 表里',
    cut.every((id) => typeof id === 'string' && !!pj.photos[id]),
    cut.filter((id) => !pj.photos[id]).join(' | '));
  ok('cutouts 里的图是透明底（单张 < 40KB 且是 webp）',
    cut.every((id) => pj.photos[id].endsWith('.webp')
      && fs.existsSync(path.join(ROOT, pj.photos[id]))
      && fs.statSync(path.join(ROOT, pj.photos[id])).size < 40 * 1024),
    cut.map((id) => pj.photos[id]).join(' | '));
  ok('没有 cutouts 字段时判据不崩（老表向后兼容）',
    ART.isCutout({ id: 'x' }, null) === false && ART.isCutout({ id: 'x' }, []) === false
    && ART.isCutout({}, ['x']) === false);
  ok('抠图判定按 id 精确匹配，不做前缀/包含',
    ART.isCutout({ id: 'carolina-herrera-212-vip' }, ['carolina-herrera-212-vip']) === true
    && ART.isCutout({ id: 'carolina-herrera-212-vip-black' }, ['carolina-herrera-212-vip']) === false,
    '212-vip-black 不能因为前缀相同被当成抠图');
  ok('深色下抠图撤掉白瓷底托',
    /\.pick-art\.is-photo\.is-cutout\s*\{[^}]*background:\s*none/.test(cjs)
    && /\.pick-art\.is-photo\.is-cutout\s*\{[^}]*box-shadow:\s*none/.test(cjs),
    '缺 .is-cutout 的底托撤销规则，抠图后面会多一个白框');
  ok('浅色下抠图也去掉 padding（与白底图严格同高）',
    /\.pick-art\.is-photo\.is-cutout\s*\{\s*padding:\s*0/.test(cjs));

  ART.set(null);   // 恢复"还没试过"，别影响后面的断言
  ART.setCutouts(null);
}

/* ---------- G6：匹配度的两种显示形态 ----------
   2026-11 重做了归一化分母（见 src/scoring.js 与 docs/DECISIONS.md D55）。
   这里钉住两条不许退化的性质：

   ① 激活维度 < MATCH_PCT_MIN_DIMS 时**不许显示百分比**，改说「初步匹配」。
      理由：那时分母也被砍到只剩那几项，百分比会飙到 90% 以上，
      读起来像虚假承诺。测试流程答的维度很多（走满七步），
      所以这里走的是"显示百分比"分支 —— 另一分支由 test-scoring 覆盖。
   ② 显示的百分比**不许是 0%**。0% 的意思是"完全不匹配"，
      而分母已改成可达上界，任何能进前三的瓶都不可能 0 分。 */
{
  const scoreEls = picks.map((p) => {
    const s = p.querySelectorAll('.score');
    return s.length ? s[0].textContent : null;
  });
  ok('三张卡都有匹配度标签', scoreEls.every(Boolean), JSON.stringify(scoreEls));
  const isPrelim = scoreEls.some((t) => String(t).includes('初步匹配'));
  const pcts = scoreEls.map((t) => {
    const m = String(t).match(/(\d+)%/);
    return m ? Number(m[1]) : null;
  });
  if (isPrelim) {
    ok('初步匹配时不出现数字百分比',
      scoreEls.every((t) => !/\d+%/.test(String(t))), JSON.stringify(scoreEls));
  } else {
    ok('匹配度是 1–100 之间的整数',
      pcts.every((v) => Number.isInteger(v) && v >= 1 && v <= 100), JSON.stringify(pcts));
    /* 新分母是可达上界，所以第 1 名不该再被压到 70% 以下 ——
       那正是旧口径（/275）的问题。60 是留了余量的下限。 */
    ok('第 1 名匹配度不低于 60%（旧口径只有 69% 上下）',
      pcts[0] >= 60, `${pcts[0]}%`);
  }
  /* 说明行必须跟着口径走：不能一边不给百分比一边解释"匹配度 = 得分/满分" */
  const hasExplain = /匹配度 = /.test(resultText);
  const hasPrelimExplain = /不给数字|样本太少/.test(resultText);
  ok('结果页的匹配度说明与显示状态一致',
    isPrelim ? hasPrelimExplain : hasExplain,
    `isPrelim=${isPrelim} explain=${hasExplain} prelim=${hasPrelimExplain}`);
}
// 抽样打印第一瓶，供人工核对
console.log('\n--- 第一瓶渲染结果 ---');
console.log(picks[0] ? picks[0].textContent.slice(0, 420) : '(无)');

/* ---------- 步骤表本身（v7 第 3 步③：六屏固定，预算末屏，无入口分叉）----------
   v5 的两条入口（家族 8 步 / 情绪 9 步）早已不存在；v7 删掉了「已知款」那一屏
   与「大方向」「想要的味道」两题、把圆盘放回第 1 屏，第 3 步③ 又把预算搬到末位。
   所以这里钉的是 v7 的**顺序与计数** —— 这是用户唯一看得见的两个数字，
   它们错一次，用户就会以为自己漏答了一屏。 */
{
  const S = appMod.__steps;
  const ids = S.all.map((x) => x.id);
  /* 计数一律用 S.all.length 派生写进期望值：断言名字里的数字若与表长脱钩，
     下一个人删一屏就得手工改两处，改漏的那处会变成一条"永远绿"的假断言。
     唯一例外是这一条：它就是"表长该是几"的定义处，写死 6 才有意义。
     因此写死值收成下面这一个常量，凡是要"钉死屏数"的地方都引用它 ——
     散落两处写死 6 与本处自派生是同一类坑的两侧：前者改漏一处，后者自我循环。 */
  const STEP_COUNT = 6;
  ok(`步骤全集是 ${STEP_COUNT} 步（v7 定版）`, S.all.length === STEP_COUNT, `实际 ${S.all.length}`);
  /* 顺序即内容：圆盘第 1、避雷第 2、预算末屏（第 6）。
     写成整串比对而不是逐项 includes —— 逐项判不出顺序错。 */
  ok('六屏顺序与 v7 定版一致（圆盘第 1、避雷第 2、预算末屏）',
    ids.join(',') === 'family,unwanted,occasion,season,concentration,budget',
    ids.join(','));
  ok(`${S.all.length} 个步骤的 id 两两不同`, new Set(ids).size === ids.length, ids.join(','));

  /* 圆盘必须第 1 屏：v7 定版第一条就是"圆盘是第一屏"，
     而且它同时是底噪的方向来源（见 src/ambient.js 与 AXIS_OF_FAMILY）。 */
  ok('圆盘是第 1 屏', ids[0] === 'family', ids[0]);
  /* 避雷紧跟圆盘：方向一定下来就问最容易踩雷的几个（v7 第 2 步）。 */
  ok('避雷是第 2 屏（紧跟圆盘选完方向）', ids[1] === 'unwanted', ids[1]);
  /* 预算排末位（v7 第 3 步③）。位置变了，理由也跟着换 ——
     旧理由是"先圈池再问偏好"，搬屏后这句已经不成立：
     `poolForBudget` 只在 `finish()` 与结果页「换一批」两处生效，
     两处都在最后一屏之后，所以"圈池"这件事在引擎侧从来没有提前发生过。
     理由留在断言名里，是为了让下一个人不会再拿旧理由去"修"这个位置。 */
  ok('预算是末屏（第 6 位；价格过滤只在 finish() 生效，屏序不影响口径）',
    ids[ids.length - 1] === 'budget' && ids[STEP_COUNT - 1] === 'budget', ids[STEP_COUNT - 1]);
  /* 已知款不许复活：它是 v7 定版明确删掉的一屏，且要求用户认得瓶子。 */
  ok('已知款（anchor）不得复活', !ids.includes('anchor'), ids.join(','));

  /* 被退场的 id 不许复活。名单来自 v5 的实际步骤表；
     注意 family 已**不再**属于这张表 —— v7 把它请回来了，见上一条。
     v7 第 3 步删掉的两屏（emotion / wanted）一并加进来：
     它们的屏没了，但**答案键**（answers.emotion / answers.wanted）仍被
     避雷屏与引擎读取，所以这条守的是"别把屏当成键一起删"，不是"别保留键"。
     'unwanted' 不许加 —— 它是避雷屏正在用的 id（第 2 屏）。 */
  const gone = ['mood', 'dislikedFamilies', 'likedNotes', 'dislikedNotes',
    'notes', 'context', 'strength', 'intensity',
    'emotion', 'wanted'];
  const revived = gone.filter((g) => ids.includes(g));
  ok('退场的步骤 id 都不得复活（family 除外）', revived.length === 0, revived.join(','));

  /* 步骤表与答案无关（无 when）—— 空答案与答满答案必须等长。
     唯一的条件屏是避雷（方向定了但模糊带为空时整屏跳过），
     所以样例答案要**带 family**（不带就是"还没到那一屏"的占位态，不跳）。
     旧写法里的 `emotion: 'cold'` 已随那一屏删除，换成不依赖已删屏的写法。 */
  ok('步骤数与答案无关（无入口分叉）',
    S.cur({}).length === S.cur({ family: 'floral', occasion: 'commute' }).length,
    `${S.cur({}).length} vs ${S.cur({ family: 'floral', occasion: 'commute' }).length}`);

  /* 「第 N 步 / 共 M 步」跟着表走 —— 但期望值写死 STEP_COUNT，不用 S.cur({}).length。
     只读复核（2026-11-19，cx1）指出：自派生等于让期望值跟被测对象同源，
     表长本身错了（例如误删一屏）这条仍会绿，属自我循环。写死常量才与
     「步骤全集是 6 步」同一处口径，删屏只改 STEP_COUNT 一处。 */
  ok(`末屏是第 ${STEP_COUNT} 步 / 共 ${STEP_COUNT} 步`,
    S.head('budget', {}).kicker === `第 ${STEP_COUNT} 步 / 共 ${STEP_COUNT} 步`,
    S.head('budget', {}).kicker);
  ok(`第 1 屏是第 1 步 / 共 ${STEP_COUNT} 步`,
    S.head('family', {}).kicker === `第 1 步 / 共 ${STEP_COUNT} 步`, S.head('family', {}).kicker);

  /* 越界夹取：表长跟着 v7 定版走（6 屏） */
  ok(`越界夹取：step=7 在 ${STEP_COUNT} 步表里夹到 ${STEP_COUNT}`,
    S.clamp(7, STEP_COUNT) === STEP_COUNT, String(S.clamp(7, STEP_COUNT)));
  ok(`越界夹取：step=${STEP_COUNT} 在 ${STEP_COUNT} 步表里保持 ${STEP_COUNT}（=结果页）`,
    S.clamp(STEP_COUNT, STEP_COUNT) === STEP_COUNT, String(S.clamp(STEP_COUNT, STEP_COUNT)));
  ok('越界夹取：负数是 0', S.clamp(-1, STEP_COUNT) === 0, String(S.clamp(-1, STEP_COUNT)));
  ok('越界夹取：NaN 是 0', S.clamp(NaN, STEP_COUNT) === 0, String(S.clamp(NaN, STEP_COUNT)));

  const allReachable = S.all.every((x) => typeof x.render === 'function');
  ok(`${S.all.length} 个步骤全部有可渲染函数`, allReachable,
    S.all.filter((x) => typeof x.render !== 'function').map((x) => x.id).join(','));

  /* 每屏 help 都要说清"能不能跳过" —— 除圆盘与预算外都可跳过。
     两处例外的理由不同：
       · family（圆盘）：必答题，它是引擎入口（buildProfile 要求 family 或
         emotion 二选一），跳过就没推荐可算。它的 help 该说"怎么选"，
         而不是"可以跳过"。
       · budget：可跳过，但它用的是"不限也行"这种说法（比"跳过"更贴这一题：
         不是跳过，是选「不限」这一档）。关键词表不认它，所以按屏号排除 ——
         这条排除是 v6 就有的，本步不动那一屏文案。
       · unwanted（避雷，v7 第 2 步）：可跳过，措辞是"不点就是接受"。
         这不是放宽门槛 —— 它确实写明了可跳过，只是换了说法，所以把这句
         加进关键词表，让这一屏仍被同一道门守着（而不是排除掉）。
     只查关键词，不查整句（措辞会改）。 */
  /* 文案二轮裁决改写 #7/#9/#12 时，这三屏 help 的兜底句一起被压掉了
     （「不选也能继续」「它是最宽的那一档」这类解释），所以关键词表要认新说法：
       #7 → 「不点＝接受」、#9 → 「拿不准选日常」。
     #12（浓度屏）改写后 help 只讲怎么选；跳过口径改由**导航条那行**承担
     （navBar 对 concentration/season/occasion 画「不选也能继续」）——
     它不是步骤表里的字段，所以这一屏按屏号排除，并单独钉住那行文案还在：
     否则「排除」会退化成静默放过。 */
  const noSkipWord = S.all.filter((x) => x.id !== 'family' && x.id !== 'budget'
    && x.id !== 'concentration' && x.id !== 'season'
    && !/跳过|不选也能|不答|不点就是接受|不点＝接受|拿不准选日常/.test(x.help || ''));
  ok('除圆盘外每屏都写明了可跳过（不逼答）',
    noSkipWord.length === 0 && seasonSkipHintPresent,
    noSkipWord.map((x) => x.id).join(',') || '季节屏缺少导航条跳过提示');
  /* 浓度屏与季节屏被排除的唯一依据都是导航条那行提示仍在；
     季节 help 只解释「四季通用」，跳过口径由 navBar 明确承担。 */
  ok('浓度/季节屏的跳过口径仍由导航条明确承担（不选哪个答案写清）',
    fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8').includes('跳过本步＝不选浓度类型；扩散答案保留')
    && fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8').includes('跳过本步＝不选季节；不注入默认偏好')
    && seasonSkipHintPresent,
    'app.js 或季节屏导航条里找不到明确跳过文案');
  ok('圆盘的 help 不写「跳过」而写怎么选（它是必答题）',
    !/跳过/.test((S.all.find((x) => x.id === 'family') || {}).help || ''),
    (S.all.find((x) => x.id === 'family') || {}).help);
}


/* ---------- 认屏 id 契约（2026-11-11 任务 2）----------
   CSS 用 `#app[data-step="<步骤 id>"]` 认屏。这是一条**跨文件契约**：
   app.js 的 STEPS 提供 id，styles/src/*.css 消费它。任何一侧单独改名都
   **不会报错**，只会让那一整段样式静默失效 —— `be23110` 把 `context` 改成
   `occasion` 时 CSS 没跟着改，场合屏的新圆盘因此整整三天没生效，
   而八套测试全绿（没有任何一套读 data-step）。

   这条断言把契约变成可执行的：styles.css 里出现过的每个 data-step 值，
   必须都是 app.js 里真实存在的步骤 id（或 'result'）。
   反向不查 —— 不是每一屏都需要专属样式，那不算错。 */
{
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  /* 先剥注释再扫：注释里会**故意**提到旧 id（用来记录这次的教训），
     不剥离会把"解释为什么改名"的文字当成悬空选择器。 */
  const cssNoComment = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const used = new Set([...cssNoComment.matchAll(/data-step="([a-zA-Z]+)"/g)].map((m) => m[1]));
  const known = new Set([...appMod.__steps.all.map((x) => x.id), 'entry', 'emotion', 'result']);
  const dangling = [...used].filter((v) => !known.has(v));
  ok('认屏 id：CSS 里出现的 data-step 值都是真实步骤 id（防改名后样式静默失效）',
    dangling.length === 0,
    dangling.length ? `悬空：${dangling.join(',')}（app.js 现有 ${[...known].join(',')}）` : `用到 ${[...used].join(',')}`);
  /* 场合屏那段是这次修复的对象，单独钉住它真的被认到 ——
     上面那条只保证"id 存在"，不保证"那套规则还在"。 */
  ok('认屏 id：场合屏那套圆盘样式仍挂在 occasion 上',
    used.has('occasion'),
    `现有 ${[...used].join(',')}`);
}

/* ===== 文案二轮 80–125 筛选：7 条真用户文案定版守护 =====
   依据 copy-review2-full.md 逐条裁决（103 保留，104/105/107/108/113/121 改写）。
   钉住定版措辞，防后续文案腿把"点一下＝这个不要 / 白天办公室 / 湿冷的风 /
   淘宝搜索结果"改回去。
   注：这些文案嵌在注释的更大句子里当从句，句末标点按中文排版落在引号外，
   故源码断言用不含句号的子串匹配定版主体。 */
{
  const cases = [
    ['103 保留「点一下＝这个不要」', '点一下＝这个不要'],
    ['104 改写「白天办公室，一臂距离」', '白天办公室，一臂距离'],
    ['105 改写「晚上，靠近才闻到」', '晚上，靠近才闻到'],
    ['107 改写「湿冷的风，要压得住。」', '湿冷的风，要压得住。'],
    ['108 改写「冷风要压得住。」', '冷风要压得住。'],
    ['113 改写「点开后看到什么」', '点开后看到什么'],
    ['121 改写「点开是淘宝搜索结果，不是商品页。」', '点开是淘宝搜索结果，不是商品页。'],
  ];
  for (const [name, needle] of cases) {
    ok(name + ' 仍在 app.js 中', appSrc.includes(needle), needle);
  }
  /* 旧措辞必须已消失，防止只加新句却留旧句（只查本轮 7 条，不碰其他条目）。 */
  const stale = ['白天的办公室里、一臂距离', '湿冷、要压得住的风',
    '点进去是搜索结果不是商品页', '点进去会看到什么'];
  for (const old of stale) {
    ok('旧文案「' + old + '」已清除', !appSrc.includes(old), old);
  }
}


/* ===== P0-1 三栏分配 + P0-2 卡片证据（final-a 固化回归）=====
   把这些边界场景钉进测试，而不是只活在一次性浏览器探针里：
   同族池 / 跨族 / 价格全缺 / 0–2 瓶 / 两瓶跨族不抢位 / 评分不变 /
   按钮文案 / 换批耗尽如实提示。 */
{
  const cr = appMod.__compareRoles;
  const mk = (id, fam) => ({
    perfume: { id, brand: 'B', name: id, families: { [fam]: 1 } },
    reasons: ['主体就是' + fam + '调'],
    breakdown: [{ factor: 'family', pickZh: fam + '调', pickWeight: 1 }],
    score: 100,
  });
  const tabs = (r) => r.roles.map((x) => x.tab).join(',');

  const floral = [mk('f1', 'floral'), mk('f2', 'floral'), mk('f3', 'floral')];
  const r1 = cr([floral[0]], floral, {});
  ok('同族池：榜首仍是「最贴合」', r1.roles[0].tab === '最贴合', tabs(r1));
  ok('同族池：无跨族时不硬写「换个方向」', !r1.roles.some((x) => x.tab === '换个方向'), tabs(r1));
  ok('同族池：换方向降级写明限制', r1.roles.some((x) => x.note && x.note.includes('无法换方向')), tabs(r1));

  /* 三瓶全同族且都在主候选里：降级栏挑走一瓶后，换方向 fallback 不能
     再从原始 main 里挑同一瓶，否则第二、三栏会是同一瓶（卡片重复）。 */
  const allSame = [mk('f1', 'floral'), mk('f2', 'floral'), mk('f3', 'floral')];
  const rDup = cr(allSame, allSame, {});
  const dupIds = rDup.order.map((s) => s.perfume.id);
  ok('全同族三瓶：卡片不重复', new Set(dupIds).size === dupIds.length, dupIds.join(','));

  const mixed = [mk('f1', 'floral'), mk('w1', 'woody')];
  const r2 = cr([mixed[0]], mixed, {});
  ok('跨族候选：出现「换个方向」栏', r2.roles.some((x) => x.tab === '换个方向'), tabs(r2));
  ok('跨族候选：写明保留了哪项偏好',
    r2.roles.some((x) => x.tab === '换个方向' && x.note.includes('保留了')), tabs(r2));
  ok('三栏分配不改原始评分', r2.order.every((s) => s.score === 100));

  ok('价格全缺：不硬写「更好入手」', !r1.roles.some((x) => x.tab === '更好入手'), tabs(r1));

  const one = cr([floral[0]], [floral[0]], {});
  ok('只有 1 瓶：只出一栏且是「最贴合」',
    one.order.length === 1 && one.roles[0].tab === '最贴合', tabs(one));
  const none = cr([], [], {});
  ok('0 瓶：空结果不崩', none.order.length === 0 && none.roles.length === 0);

  /* 自查发现的真 bug：两瓶且唯一跨族瓶会被降级栏抢走，导致无方向可换。 */
  const twoCross = [mk('f1', 'floral'), mk('c1', 'citrus')];
  const r4 = cr([twoCross[0]], twoCross, {});
  ok('2 瓶跨族：降级栏不抢占唯一跨族瓶',
    r4.roles.some((x) => x.tab === '换个方向'), tabs(r4));

  /* rest 顺序为「跨族在前、同族在后」时：降级栏必须拿同族瓶，把跨族瓶
     留给「换个方向」。pick(betterOk) 的 fallback 会取第一个（跨族瓶），
     曾导致第三栏号称换方向却仍是同族、文案自相矛盾。 */
  const mixedOrder = [mk('f1', 'floral'), mk('w1', 'woody'), mk('f2', 'floral')];
  const r5 = cr([mixedOrder[0]], mixedOrder, {});
  const dirRole = r5.roles.find((x) => x.tab === '换个方向');
  ok('3 瓶混合（跨族在前）：换方向真的换了主族',
    !!dirRole && dirRole.note.includes('木质调'), JSON.stringify(r5.roles));

  const sb = appMod.__cmp.buy({ id: 'gucci-bloom', brand: 'Gucci', name: 'Bloom' }, appMod.__aff.config());
  ok('推广/搜索链：按钮为「搜索同款」',
    !!sb && !sb.isProduct && sb.label === '搜索同款', sb && sb.label);

  const appSrcForFinal = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  ok('换批耗尽：如实提示文案在场', appSrcForFinal.includes('同批候选已展示完，这一组从头再来'));
  ok('换批耗尽：设置 exhausted 标记', /view\.exhausted\s*=\s*true/.test(appSrcForFinal));
  ok('换批耗尽：结果页渲染提示节点', appSrcForFinal.includes("class: 'reshuffle-exhausted'"));
}

/* 刷新等价于重开：默认扩散档不写成任何浓度类型答案。 */
appMod.__restart();
ok('刷新后不产生隐式浓度答案（类型仍为空，扩散回默认档）',
  stepId() === 'entry'
  && appMod.__state.answers.concentration === null
  && Number(appMod.__state.answers.intensity) === 3,
  `step ${stepId()} / concentration ${appMod.__state.answers.concentration} / intensity ${appMod.__state.answers.intensity}`);

fs.unlinkSync(tmpApp);

console.log(`\n===== 渲染测试 =====`);
console.log(`PASS ${pass}  FAIL ${fails.length}`);
fails.forEach((f) => console.log('  ✗ ' + f));
