/**
 * test-contrast.mjs — 文字对比度守门测试
 *
 * 为什么需要这个：调色是最容易"看起来还行、实际读不清"的地方。
 * 深色主题尤其危险：低对比的灰字在设计师屏幕上"有质感"，在别人屏幕上就是看不见。
 * 把约束固化成测试，谁改色导致跌破 4.5 都会直接失败。
 *
 * 做法：从 styles.css 解析 :root 变量，对每一组「真实存在的 前景/背景 组合」
 * 重算对比度，低于 4.5 直接失败。
 *
 * 深色主题下最亮的前景底是 --bg-3（.opt:hover / .chip:hover），
 * 按最宽松的那个算，其它更深的底自然都合格。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CSS = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

/* ---------- 解析 :root ----------
   必须归并**所有** :root 块，按出现顺序后者覆盖前者。
   早先只 match 第一块，导致 styles.css 末尾追加的 v3 覆盖层里的
   --accent / --radius 完全读不到，28 条断言一直在按旧色跑 —— 守门形同虚设。
   这类"守门脚本自己瞎了"的 bug 比配色错误更危险：测试是绿的，但守的是别人。 */
/* 变量表：只收浅色（默认）那一套。
   D4 加了深色模式后，深色块里的 :root 也匹配 /:root\s*\{/ ——
   于是 --accent-soft 被深色版覆盖，断言仍拿它和白底算比值，
   报出 2.40 < 3.0 的假失败。深色块有自己的底（#141414），不可与白底混算。

   判别：看这个 :root 块之前最近的 @media 条件里有没有 prefers-color-scheme: dark。 */
const isDarkBlock = (index) => {
  const before = CSS.slice(0, index);
  const lastMedia = before.lastIndexOf('@media');
  if (lastMedia < 0) return false;
  /* v7 第 1.5 步修：原实现只看"这个 :root 之前最近的 @media 条件文本"，
     但那个 @media 可能早就闭合了。95 层把 :root 放在 styles.css 最末，
     前面紧邻 90-quiz-v6 的 dark 块 —— 于是整组新 token 被误判成深色版、
     从 VARS 里消失，四条断言报「CSS 变量缺失」（症状像 token 没定义，
     实际是这一行判别错）。改成括号计数：@media 已闭合就不算"在里面"。
     这是把判别改对，不是放宽门槛 —— 真在 dark 里的 :root 仍被跳过。 */
  const head = CSS.slice(lastMedia, index);
  const openBrace = head.indexOf('{');
  if (openBrace < 0) return false;          // 条件还没写完，不算进入
  let depth = 0;
  for (let i = 0; i < head.length; i++) {
    if (head[i] === '{') depth++;
    else if (head[i] === '}') depth--;
  }
  if (depth <= 0) return false;              // 那个 @media 已经闭合
  return /prefers-color-scheme\s*:\s*dark/.test(head.slice(0, openBrace));
};

const VARS = {};
for (const block of CSS.matchAll(/:root\s*\{([\s\S]*?)\}/g)) {
  if (isDarkBlock(block.index)) continue;   // 深色块不参与浅色断言
  for (const decl of block[1].split(';')) {
    const m = decl.match(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*(?:!important)?\s*$/);
    if (m) VARS[m[1]] = m[2];
  }
}
/* 兜底：v3 覆盖层必须真的进到 CSS 里。
   原来守的是 `--accent === '#002FA7'` —— 这等于把熔断绑在一个具体色值上：
   任何配色迁移（换 accent）都会让整个测试在第 39 行 `process.exit(1)` 退出，
   一条结果都不出，而且报错文案指向"覆盖层没进 CSS"，与真实原因（配色变了）
   完全无关。这类"守错了对象"的门比没有门更危险：它把配色改动伪装成构建事故。

   改成守**只有覆盖层才定义的结构标记**：`--ease` / `--sh-lift` / `--radius-lg`
   这三个不在任何基础层里，只有 styles.css 末尾那个 `:root` 有。
   它们与配色无关，换任何色板都不会误报；而覆盖层一旦丢失，三条会同时缺。 */
const OVERRIDE_MARKERS = ['--ease', '--sh-lift', '--radius-lg'];
/* 直接扫原文，不走 VARS —— VARS 的解析正则只认 hex 色值，
   `--ease: cubic-bezier(...)` / `--sh-lift: 0 1px 0 ...` / `--radius-lg: 8px`
   三条都不在里面，用 VARS 查会全部"缺失"。 */
const missingMarkers = OVERRIDE_MARKERS.filter(
  (k) => !new RegExp(k.replace('-', '\-') + '\s*:').test(CSS));
if (missingMarkers.length) {
  console.error(`✗ :root 归并异常：v3 覆盖层的标记缺失 ${missingMarkers.join(' / ')}（styles.css 末尾那个 :root 没被解析到）`);
  process.exit(1);
}

/* ---------- WCAG 2.1 相对亮度 ---------- */
const toRgb = (hex) => {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const relLum = (hex) => {
  const [r, g, b] = toRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (fg, bg) => {
  const a = relLum(fg);
  const b = relLum(bg);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
};

/* ---------- 断言用：CSS 里真实出现的 前景/背景 组合 ----------
   每组都写明它对应哪个选择器场景，方便以后改样式时对照。
   min 一律 4.5（AA 正文标准），不给自己放宽到大字标准。 */
const PAIRS = [
  ['--ink on --bg', 'ink', 'bg', 'body 正文'],
  ['--ink on --bg-2', 'ink', 'bg-2', '结果卡正文 / .pick h3'],
  ['--ink-2 on --bg', 'ink-2', 'bg', '.lede / .q-help / .chip'],
  ['--ink-2 on --bg-2', 'ink-2', 'bg-2', '.tag / .pick-foot a'],
  ['--ink-2 on --bg-3', 'ink-2', 'bg-3', '.opt:hover 副文案'],
  ['--ink-3 on --bg', 'ink-3', 'bg', '.progress-meta / .hint / footer'],
  ['--ink-3 on --bg-2', 'ink-3', 'bg-2', '.hub-kicker / .disc-sector .en'],
  ['--ink-3 on --bg-3', 'ink-3', 'bg-3', '.opt:hover 里的 .num'],
  ['--accent on --bg', 'accent', 'bg', '.q-kicker / .eyebrow / .n'],
  ['--accent on --bg-2', 'accent', 'bg-2', '.disc-hub .hub-zh'],
  ['--warn on --bg', 'warn', 'bg', '警告型小字'],
  ['--danger on --bg', 'danger', 'bg', '.reasons li.warn'],
  ['--bg on --accent', 'bg', 'accent', '.btn 主按钮 / .chip 选中'],
  ['--bg on --danger', 'bg', 'danger', '.chip.neg 选中'],
  // ---- 克莱因蓝四档（v3 覆盖层）。宝蓝 L 只有 33%，在浅底上比朱红更沉 ----
  ['--blue on --bg（主色承载文字）', 'blue', 'bg', '.h1 em / .pick-foot a:hover'],
  ['--blue-deep on --bg（暗部）', 'blue-deep', 'bg', '.progress i.done'],
  ['--blue-lift on --bg（高光）', 'blue-lift', 'bg', '渐变起点，最小字 12px'],
  // 盘心选定态**不再翻黑**（用户原话：「避免内圈直接变黑，反差过大不优雅」）。
  // 改动前这三条守的是「白字压在墨块上」，翻黑去掉之后那个场景不存在了，
  // 继续留着就是三条永远为真的假守门。换成 picked 态真实的墨色系组合：
  // 盘底仍是 --bg，文字回到 ink / ink-2 / ink-3 三档。
  ['选定态盘心主词（--ink on --bg）', 'ink', 'bg', '.disc-hub.is-picked .hub-zh'],
  ['选定态盘心说明（--ink-2 on --bg）', 'ink-2', 'bg', '.disc-hub.is-picked .hub-desc'],
  ['选定态盘心其它（--ink-3 on --bg）', 'ink-3', 'bg', '.disc-hub.is-picked .hub-kicker'],
  ['白 on --blue（选中方格填实）', '#ffffff', 'blue', '.sub-sq.is-on'],
  ['--ink-2 on --bg-3（禁用按钮文案）', 'ink-2', 'bg-3', '.btn:disabled'],
  /* ---- v7 第 1.5 步：第 1 屏圆盘设计层新增的文字色 ----
     --spec-ink 是这一层自己的暖墨 #2A2620，同时用于盘心主词、
     大类标签、盘心标本名与胶囊按钮的字。它必须过 4.5 才算能用；
     13.8–14.7:1 是实算值。加进审计表而不是绕开断言 ——
     新 token 一旦承载文字，就该被同一套门守。 */
  ['--spec-ink on --spec-plate（盘心主词/标签）', 'spec-ink', 'spec-plate', '.disc-hub .hub-zh / .disc-sector.lvl1 .zh'],
  ['--spec-ink on --bg（盘外胶囊字）', 'spec-ink', 'bg', '.wheel-back / .hub-skip'],
  ['--spec-ink on 六族色相（标签压在瓦片上）', 'spec-ink', 'spec-tint-citrus', '.disc-sector.lvl1 .zh 落在柑橘瓦片上'],
  ['--spec-pill-ink on --spec-pill（主按钮）', 'spec-pill-ink', 'spec-pill', '.actions .btn 主操作'],
  // ---- final-c v2：法式存折 ----
  ['--passbook-ink on --passbook-paper（账目正文）', 'passbook-ink', 'passbook-paper', '.price-zh / .budget-passbook-value'],
  ['--passbook-wine on --passbook-paper（选中与签名）', 'passbook-wine', 'passbook-paper', '.price-tab.is-on .price-zh / .budget-stamp-ring'],
  ['--passbook-taupe on --passbook-paper（账目小字）', 'passbook-taupe', 'passbook-paper', '.price-n / .budget-passbook-head'],
  ['--passbook-paper on --passbook-ink（皮面按钮反白）', 'passbook-paper', 'passbook-ink', '.actions .btn / .price-tab.is-on .price-coin'],
  ['--passbook-paper on --passbook-leather（皮面刻度）', 'passbook-paper', 'passbook-leather', '.money-tick'],
];

/* ---------- 跑 ---------- */
let pass = 0;
const fails = [];

for (const [label, fgk, bgk, where] of PAIRS) {
  // 允许直接写字面量十六进制（用于反白文字这类不复用的色）。以 # 开头的当色值本身。
  const pick = (k) => (k.startsWith('#') ? k : VARS[k]);
  const fg = pick(fgk);
  const bg = pick(bgk);
  if (!fg || !bg) {
    fails.push(`${label} :: CSS 变量缺失（${fgk}=${fg} ${bgk}=${bg}）`);
    continue;
  }
  const r = ratio(fg, bg);
  if (r >= 4.5) pass++;
  else fails.push(`${label} = ${r.toFixed(2)} < 4.5  (${where})  ${fg} on ${bg}`);
}

/* ---------- 完整性检查：所有承载文字的 color: var(--x) 都被上面覆盖 ----------
   防止以后新增一个 --xxx 色用在文字上却没纳入审计。 */
const TEXT_TOKENS = new Set();
for (const m of CSS.matchAll(/(?:^|;)\s*color\s*:\s*var\(--([\w-]+)\)/g)) TEXT_TOKENS.add(m[1]);
const AUDITED = new Set(PAIRS.map((p) => p[1]).concat(PAIRS.map((p) => p[2])));
/* 3-6 装饰金例外：--money-ink 只给预算页 aria-hidden 的金币 ¥ 与钞票水印上色，
   是指南 v2 定死的装饰色（浅色 #B08D2E / 深色 #D8B45A），不是承载信息的正文，
   故不按 4.5:1 正文门槛审计。但反向校验浅色值恰为定死色：改色、挪作正文色，
   或别处新增未审计文字色，都会在这里判红 —— 不放水，只认这一处有据例外。 */
const APPROVED_DECOR = new Map([['money-ink', '#B08D2E']]);
const decorBad = [];
for (const [t, expected] of APPROVED_DECOR) {
  const actual = (VARS[t] || '').toLowerCase();
  if (actual !== expected.toLowerCase()) decorBad.push(`--${t} = ${actual || '缺失'}（应为 ${expected}）`);
}
const unaudited = [...TEXT_TOKENS].filter((t) => !AUDITED.has(t) && !APPROVED_DECOR.has(t));
if (unaudited.length === 0 && decorBad.length === 0) pass++;
else fails.push([...(unaudited.length ? [`有文字色未纳入审计: ${unaudited.join(', ')}`] : []), ...decorBad].join(' / '));

/* ---------- 反向自检：故意用低对比色值应该被判不合格 ----------
   如果这段跑出来"合格"，说明对比度函数本身算错了。
   取的是上一版深空黑主题的两个色：--ink-3 #8595a8、--accent #5ad6e8。
   它们在黑底上分别是 6.44 与 11.47，完全合格；搬到纸底上就崩成 2.61 与 1.47。
   这正好守「整套配色搬回来但没换底色」这个坑 —— 也是本轮真实发生的事。
   注意别拿 #57534e 来测：它在中性纸底上是 6.51，测不出问题。 */
const shouldFail = [
  ratio('#8595a8', VARS.bg) < 4.5,
  ratio('#5ad6e8', VARS.bg) < 4.5,
];
if (shouldFail.every(Boolean)) pass++;
else fails.push('对比度函数反向自检失败：深空黑主题的 #8595a8 / #5ad6e8 在纸底上应被判不合格却没判出来');

/* ---------- 非文字对比度：WCAG 1.4.11 要求控件边界 >= 3:1 ----------
   文字对比度合格不代表控件看得见。圆盘扇区就是"可点区域"，
   它的边界若低于 3:1，用户根本不知道哪里能点。
   实测过一次事故：--line #21324a 只有 1.52 : 1，拿它画扇形描边等于没画。
   所以这里单独守 --edge，它才是承担控件边界的色。 */
const NON_TEXT = [
  ['--edge 扇形描边', 'edge', 'bg', '常见于 .sector-shape stroke'],
  ['--edge on --bg-2 扇形描边', 'edge', 'bg-2', '.sector-shape 落在面板底上'],
  ['--accent-soft hover 描边', 'accent-soft', 'bg', '.sector-g.is-hot stroke'],
  ['--line 装饰线（仅提示，不守门）', 'line', 'bg', '纯装饰，允许低对比'],
];
// 只有前三条要 >= 3，--line 是装饰线，列出来是为了留下实测数字。
const NON_TEXT_REQUIRED = NON_TEXT.slice(0, 3);
const ntBad = [];
for (const [label, fgk, bgk, where] of NON_TEXT_REQUIRED) {
  const fg = VARS[fgk];
  const bg = VARS[bgk];
  if (!fg || !bg) { ntBad.push(`${label} :: 变量缺失（${fgk}/${bgk}）`); continue; }
  const r = ratio(fg, bg);
  if (r >= 3) pass++;
  else ntBad.push(`${label} = ${r.toFixed(2)} < 3.0  (${where})  ${fg} on ${bg}`);
}
if (ntBad.length === 0) pass++;
else fails.push(`控件边界对比度不足: ${ntBad.join(' / ')}`);

/* ---------- 控件边界：--stroke-ui 必须自己过 3:1 ----------
   D1 上一轮把 .choice 从 --line 提到 --stroke-ui，但 --stroke-ui 本身
   没进过 NON_TEXT —— 也就是说「--stroke-ui 到底达不达标」一直没被守过，
   只是当时手工量过一次。
   v28 又新增两处引用（.wheel-back / .long-btn），这两处都只有 1px 边、
   没有填充，边框就是它们的全部边界，所以这一条必须变成断言。 */
{
  const ui = VARS['stroke-ui'];
  const bg = VARS['bg'];
  const bg2 = VARS['bg-2'];
  if (!ui) {
    fails.push('--stroke-ui 缺失：控件边界统一没有生效');
  } else {
    const r1 = ratio(ui, bg);
    const r2 = ratio(ui, bg2);
    if (r1 < 3) fails.push(`--stroke-ui on --bg = ${r1.toFixed(2)} < 3.0`);
    else pass++;
    // #f5f5f5 是 .choice / .tag 的宿主底，也要过
    if (r2 < 3) fails.push(`--stroke-ui on --bg-2 = ${r2.toFixed(2)} < 3.0`);
    else pass++;
  }
}

/* ---------- 只在 1px 边上存在的控件，必须引用 --stroke-ui ----------
   逐个守选择器而不是守颜色：颜色会被别的规则覆盖，
   而"这一条规则里写的是哪个变量"是能直接读出来的结构事实。
   写错成 var(--line) 会立刻红（--line 是 1.41）。 */
{
  const mustUseStrokeUi = [
    ['.wheel-back', '盘角「← 重选大类」，只有 1px 边、无填充'],
    ['.long-btn', '第 5 步「改 / 恢复推断值」，30px 高、只有 1px 边'],
  ];
  for (const [sel, why] of mustUseStrokeUi) {
    // 找到含该选择器的最后一个规则块，读它的 border-color
    let at = CSS.lastIndexOf(sel + ' {');
    if (at < 0) at = CSS.lastIndexOf(sel + ' {');
    if (at < 0) { fails.push(`${sel} 规则不存在（${why}）`); continue; }
    const open = CSS.indexOf('{', at);
    const close = CSS.indexOf('}', open);
    const body = CSS.slice(open, close);
    if (/border-color\s*:\s*var\(--stroke-ui\)/.test(body)) pass++;
    else fails.push(`${sel} 的 border-color 不是 var(--stroke-ui)（${why}）；实际：${(body.match(/border-color\s*:[^;]*/) || ['无'])[0]}`);
  }
}

/* 反向自检：--line 必须真的低于 3，否则说明这组检查抓不到"装饰色当边框用"这个错 */
if (ratio(VARS.line, VARS.bg) < 3) pass++;
else fails.push('--line 竟达到 3:1，那它已经不适合当"纯装饰线"用了，复核配色');

/* ---------- 环境反光色禁止承载文字 ----------
   --blue-amb #8A93B8 在白底只有 3.02，做 1px 描边够用，做文字必崩。
   它是四档蓝里唯一的"非文字"档，这条断言防止有人图省事把它用在正文。
   比对时排除注释：注释里写到这个值是很正常的（本文件自己就有）。 */
const CSS_NO_COMMENT = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
const ambAsText = [...CSS_NO_COMMENT.matchAll(/(?:^|[{;])\s*color\s*:\s*var\(--blue-amb\)/g)];
if (ambAsText.length === 0) pass++;
else fails.push(`--blue-amb（3.02:1）被用作文字色 ${ambAsText.length} 处，它只能做描边`);

/* ---------- 字号下限：任何文字不得小于 12px ----------
   11.5px 在大写+letter-spacing 的场景下还能看，但对东亚字形偏小，
   手机上尤其吃力。锚定 12px，避免以后又悄悄加回来。 */
/* 3-7b 唯一批准例外：指南 v2 定死三调英文原名为 11px 灰字附注（中文维持 14px）。
   这是终审裁决点名的设计值，不是"悄悄加回来的小字"。仍校验该选择器字号恰为
   11px：改大改小、或别处再冒出 <12px，照样红 —— 不放水，只认这一处有据的例外。 */
const APPROVED_SMALL = new Map([['.pyramid dd small.note-en', 11]]);
const SMALL = [];
const approvedBad = [];
for (const m of CSS.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
  const sel = m[1].trim().replace(/\s+/g, ' ').replace(/\/\*[\s\S]*?\*\//, '').trim();
  if (!sel || sel.startsWith('@')) continue;
  const body = m[2].replace(/\/\*[\s\S]*?\*\//g, '');
  const f = body.match(/font-size\s*:\s*([\d.]+)px/);
  if (!f || parseFloat(f[1]) >= 12) continue;
  if (APPROVED_SMALL.has(sel)) {
    if (parseFloat(f[1]) !== APPROVED_SMALL.get(sel)) approvedBad.push(`${sel} = ${f[1]}px（应为 ${APPROVED_SMALL.get(sel)}px）`);
  } else SMALL.push(`${sel} = ${f[1]}px`);
}
if (SMALL.length === 0 && approvedBad.length === 0) pass++;
else fails.push(`存在 <12px 的文字: ${[...SMALL, ...approvedBad].join(' / ')}`);

/* ---------- 键盘焦点：每个可交互元素都要有 :focus-visible ----------
   只写 .opt 不写 .chip，键盘用户 Tab 到香调时就完全看不到自己在哪。
   圆盘的 .disc-sector 是新加的可点目标，必须一起守。 */
const INTERACTIVE = ['.opt', '.chip', '.btn', 'input[type="range"]', '.disc-sector', '.season-cell', '.phenology-tick'];
const missingFocus = INTERACTIVE.filter((sel) => !CSS.includes(`${sel}:focus-visible`));
if (missingFocus.length === 0) pass++;
else fails.push(`可交互元素缺 :focus-visible: ${missingFocus.join(', ')}`);

/* ---------- outline:none 必须落在有补偿规则的元素上 ----------
   `outline:none` 是这类问题的老源头：去掉了默认焦点环却没给替代方案。 */
const outlineNone = [];
for (const m of CSS.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
  const sel = m[1].trim().replace(/\s+/g, ' ').replace(/\/\*[\s\S]*?\*\//, '').trim();
  // 去掉注释后再判断，否则注释里提到 outline:none 也会误报
  const body = m[2].replace(/\/\*[\s\S]*?\*\//g, '');
  if (/outline\s*:\s*(none|0)/.test(body)) outlineNone.push(sel);
}
/* 补偿的判据：该选择器本身带 :focus-visible 版本，**或者**它的"基选择器"
   （去掉末尾的 :focus）带 :focus-visible 版本。
   后一种情形是真实存在的写法：规则写成
       .q-title:focus { outline: none }
       .q-title:focus-visible { outline: none; position: relative }
       .q-title:focus-visible::before { ...画一根蓝竖条... }
   —— 焦点环被去掉，但换成了伪元素画的竖条。原来只查
   `sel + ':focus-visible'`，对 `.q-title:focus` 会拼出
   `.q-title:focus:focus-visible` 这个不该存在的东西，于是把合规写法误判成问题。
   现在先试原选择器，再试去掉尾部 :focus 的基选择器。 */
const hasCompensation = (sel) => {
  /* 本身已经是 :focus-visible 规则 → 它就是补偿规则本身，
     焦点态已经存在视觉表达（具体是什么由伪元素/背景/边框决定，
     静态扫描判断不了，但"存在焦点态规则"这一点是确定的）。 */
  if (sel.includes(':focus-visible')) return true;
  if (CSS.includes(`${sel}:focus-visible`)) return true;
  const base = sel.replace(/:focus$/, '');
  if (base !== sel && CSS.includes(`${base}:focus-visible`)) return true;
  return false;
};
const badOutline = outlineNone.filter((sel) => !hasCompensation(sel));
if (badOutline.length === 0) pass++;
else fails.push(`这些规则去掉焦点环又没补偿: ${badOutline.join(', ')}`);

/* ---------- D1：可点卡片的边界对比度 ----------
   .choice 是 <button>，边框即控件边界，WCAG 1.4.11 要求 >= 3:1。
   修前它用 --line #d9d9d9 只有 1.41 —— 白底上几乎看不出卡片边界，
   只能靠间距猜；hover 才升到 4.54，但那对键盘用户等于没有。
   修后统一到 --stroke-ui。这条断言钉住它不许回退。 */
/* test-contrast 用的是 pass/fails 计数，没有 ok() 辅助函数 ——
   照搬 test-render 的 ok() 会 ReferenceError（已踩过）。 */
{
  const m = CSS.match(/--stroke-ui:\s*(#[0-9a-fA-F]{6})/);
  if (!m) {
    fails.push('未定义控件边界色 --stroke-ui');
  } else {
    pass++;                                        // 定义了
    const r = ratio(m[1], '#ffffff');
    if (r >= 3) pass++;
    else fails.push(`--stroke-ui 白底对比 ${r.toFixed(2)} < 3.0 (WCAG 1.4.11)`);
    const r2 = ratio(m[1], '#f5f5f5');
    if (r2 >= 3) pass++;
    else fails.push(`--stroke-ui 在 #f5f5f5 上对比 ${r2.toFixed(2)} < 3.0`);
  }
  if (/\.choice \{[^}]*border-color:\s*var\(--stroke-ui\)/.test(CSS)) pass++;
  else fails.push('.choice 边框未引用 --stroke-ui（仍用 --line，1.41:1 不达标）');
}

/* ---------- 触控目标尺寸：可点元素不得小于 44px 高 ----------
   起因：用本机 Edge 跑真实渲染后实测，.chip 只有 39px、.btn 只有 37px、
   滑块 input 只有 2px（只设了 height:2px 当轨道，命中区也一起变成 2px）。
   这些在鼠标下"能点"，在触屏上是真点不中。
   验证码盘的扇区是绝对定位的按钮，尺寸不能靠布局撑，必须显式声明。 */
const TOUCH_TARGETS = [
  ['.btn', 44, '按钮'],
  ['.chip', 44, '香调标签'],
  ['input[type="range"]', 44, '浓度滑块'],
  ['.disc-sector', 44, '圆盘扇区'],
  ['.season-cell', 44, '季节方格'],
];
const touchBad = [];
for (const [sel, need, name] of TOUCH_TARGETS) {
  let got = 0;
  let from = 0;
  // 逐个定位该选择器的规则块。
  // 注意要跳过伪元素块（::-webkit-slider-thumb 里的 height:18px 是滑块小球直径，
  // 不是元素命中区），否则会取到 18px 误判。
  while (true) {
    const at = CSS.indexOf(sel, from);
    if (at === -1) break;
    from = at + sel.length;
    // 向前取选择器文本
    const prevStop = Math.max(CSS.lastIndexOf('}', at), CSS.lastIndexOf(';', at), 0);
    const selText = CSS.slice(prevStop, CSS.indexOf('{', at));
    if (/::/.test(selText)) continue;
    const open = CSS.indexOf('{', at);
    const close = CSS.indexOf('}', open);
    if (open === -1 || close === -1) break;
    // 必须先剥注释 —— 滑块块里的注释原话有"只给 height:2px"，
    // 不剥就会把注释当声明，把 44px 的块误判成 2px（本轮实测踩中）。
    const block = CSS.slice(open + 1, close).replace(/\/\*[\s\S]*?\*\//g, '');
    const m = block.match(/(?:min-height|height)\s*:\s*([\d.]+)px/);
    if (m) got = Math.max(got, parseFloat(m[1]));
  }
  if (got < need) touchBad.push(`${name}(${sel}) = ${got || '未声明'}px < ${need}px`);
}
if (touchBad.length === 0) pass++;
else fails.push(`触控目标偏小: ${touchBad.join(' / ')}`);

/* 物候刻度视觉行高 26px（四枚纵向不撑破首屏），命中区由 ::after 外扩到 44px。
   上面的通用循环刻意跳过 :: 伪元素块，读不到它，所以单列一条读伪元素的宽高。 */
{
  const m = CSS.match(/\.phenology-tick::after\s*\{([^}]*)\}/);
  if (!m) {
    fails.push('物候刻度缺 ::after 命中区（44px 触控门槛）');
  } else {
    const w = m[1].match(/width\s*:\s*([\d.]+)px/);
    const h = m[1].match(/height\s*:\s*([\d.]+)px/);
    if (!(w && h && parseFloat(w[1]) >= 44 && parseFloat(h[1]) >= 44)) {
      fails.push(`物候刻度命中区 ${w ? w[1] : '?'}×${h ? h[1] : '?'}px < 44px`);
    }
  }
}

/* ---------- 打印必须走白纸（D6，2026-11-12）----------
   背景：`@media print { :root { --bg:#fff … } }` 原先被误嵌在
   `@media (prefers-color-scheme: dark)` 内部，浅色模式打印仍是米色底
   （probe-print.mjs 实测 body 背景 rgb(250,247,241)）。

   断言两条：
     ① 存在一个**顶层** @media print 里的 :root --bg 为纯白；
     ② 该 print 块的位置在样式表靠后，足以压过 80-specimen 的 :root
        （用「最后一个 --bg 定义出现在 print 块内」来钉）。
   只看字面量，不跑浏览器 —— 浏览器侧的观感由 probe-print.mjs 负责。 */
{
  const noComment = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  /* 从后往前找 @media print 块，取第一个含 --bg 的 */
  let printOk = false;
  let idx = noComment.length;
  while (idx > 0) {
    const at = noComment.lastIndexOf('@media print', idx - 1);
    if (at < 0) break;
    /* 找到该块的配对大括号 */
    const open = noComment.indexOf('{', at);
    let depth = 1;
    let i = open + 1;
    while (i < noComment.length && depth > 0) {
      if (noComment[i] === '{') depth += 1;
      else if (noComment[i] === '}') depth -= 1;
      i += 1;
    }
    const body = noComment.slice(open + 1, i - 1);
    if (/--bg\s*:\s*#fff(?:fff)?\s*[;}]/i.test(body)) { printOk = true; break; }
    idx = at;
  }
  if (printOk) pass++;
  else fails.push('打印未切白纸：找不到顶层 @media print 里的 `--bg: #fff`（D6 回归）');
}

/* ---------- 滤镜陷阱：承载文字的元素不许被 filter 整体压暗 ----------
   2026-11-17 实测踩到：深色档给 `.temp-band` 写了 filter: brightness(.72)，
   filter 作用于整个子树，于是带里的「春 / 夏 / 秋 / 冬」四个字一起被压暗，
   截图像素量出来 字≈rgb(158,160,161) / 底≈rgb(170,169,167)，对比度 1.1~1.25，
   四个季节名基本读不出来（浅色档同一位置 13~14.7）。
   本测试按 :root token 算对比度，照不到"渐变底 + 子树滤镜"这条路径，
   所以这里单独加一道结构性闸：凡是被已知承载文字的子选择器挂着的父级，
   不许出现整体降亮度的 filter。 */
{
  const NO_COMMENT = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  /* 这些容器内部有真实文字（.diffuse-label / .sky-gloss …）。
     未选的 .season-cell 按产品要求整体 brightness(.6)，不在此父级禁令内。 */
  const TEXTHOSTS = ['.sky-band', '.life-card', '.occ-stop',
    '.price-tab', '.diffuse', '.choice'];
  const filterBad = [];
  for (const host of TEXTHOSTS) {
    /* 抓 `.host { ... }` 与 `.host.x { ... }` 两种块体 */
    const re = new RegExp('\\' + host + '[^{}]*\\{([^{}]*)\\}', 'g');
    let m;
    while ((m = re.exec(NO_COMMENT))) {
      const body = m[1];
      const fm = body.match(/filter\s*:\s*([^;}]+)/);
      if (!fm) continue;
      const val = fm[1];
      /* 只禁止"降低亮度"这一类：brightness(<1) 或含 brightness 且系数 < 1。
         saturate / opacity 单独用不改变文字与底的相对明度关系，放行。 */
      const bm = val.match(/brightness\(\s*([\d.]+)\s*\)/);
      if (bm && parseFloat(bm[1]) < 0.95) {
        filterBad.push(`${host} { filter: ${val.trim()} } —— 会连带压暗子元素文字`);
      }
    }
  }
  if (filterBad.length === 0) pass++;
  else fails.push(`承载文字的容器被整体降亮度（子树文字会被一起压暗）：${filterBad.join('; ')}`);
}

/* ---------- 输出 ---------- */
console.log('===== 无障碍测试（对比度 / 字号 / 焦点 / 触控）=====');
for (const [label, fgk, bgk] of PAIRS) {
  // 与判定循环用同一个 pick()，否则字面量十六进制的三行会显示成假的 ✗ 1.09
  const pick = (k) => (k.startsWith('#') ? k : VARS[k]);
  const r = ratio(pick(fgk) || '#000000', pick(bgk) || '#ffffff');
  console.log(`  ${r >= 4.5 ? '✓' : '✗'} ${label.padEnd(26)} ${r.toFixed(2)}`);
}
console.log(`  ${SMALL.length === 0 ? '✓' : '✗'} 字号全部 >= 12px`);
console.log(`  ${missingFocus.length === 0 ? '✓' : '✗'} 可交互元素均有 :focus-visible`);
console.log(`  ${badOutline.length === 0 ? '✓' : '✗'} 无「去掉焦点环却无补偿」的规则`);
console.log(`  ${touchBad.length === 0 ? '✓' : '✗'} 触控目标 >= 44px（按钮/标签/滑块/扇区）`);
console.log(`\nPASS ${pass}  FAIL ${fails.length}`);
fails.forEach((f) => console.log('  ✗ ' + f));
if (fails.length) process.exitCode = 1;
