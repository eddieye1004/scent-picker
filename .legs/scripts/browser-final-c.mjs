import fs from 'node:fs/promises';

const OUT = 'C:/Users/16256/work/scent-picker-final-c/.legs/evidence';
const URL = 'http://127.0.0.1:8123/';
await fs.mkdir(OUT, { recursive: true });

const SPACE_ID = 58;
const entry = SPACE_ID === null
  ? undefined
  : (await listTaskSpaces()).find((s) => s.id === SPACE_ID);
const task = !entry
  ? await taskSpace('scent-picker final-c 流程状态预算验收')
  : entry.ownership === 'user'
    ? await claimTaskSpace(SPACE_ID)
    : entry.ownership === 'agentDelegatedToUser'
      ? await takeOverTaskSpace(SPACE_ID)
      : await taskSpace(SPACE_ID);
const page = (await task.pages())[0] ?? (await task.adopt((await task.tabs())[0].page));
console.log({ taskSpaceId: task.spaceId, page: page.label, url: await page.url() });

const checks = [];
const check = (name, pass, detail = '') => checks.push({ name, pass: !!pass, detail });
const sleep = (ms) => page.waitForTimeout(ms);
const step = () => page.evaluate(() => document.getElementById('app')?.dataset.step || '');
const waitStep = async (id) => {
  await page.waitForFunction((want) => document.getElementById('app')?.dataset.step === want, id, { timeout: 20000 });
};
const clickAction = async () => {
  const ok = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.actions button')].find((x) => !x.disabled && /下一步|跳过本步|看推荐/.test(x.textContent || ''));
    if (!b) return false;
    b.click();
    return true;
  });
  if (!ok) throw new Error('当前屏没有可前进按钮：' + await step());
};
const setViewport = async (width, height, deviceScaleFactor = 1) => {
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: width < 700 });
  await page.cdp('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-color-scheme', value: 'light' },
    { name: 'prefers-reduced-motion', value: 'reduce' },
  ] });
};
const shot = async (name) => {
  const path = `${OUT}/${name}`;
  await page.screenshot({ path });
  return path;
};
const headerMetrics = async () => page.evaluate(() => {
  const h = document.querySelector('.masthead h1');
  if (!h) return null;
  const r = h.getBoundingClientRect();
  const cs = getComputedStyle(h);
  return {
    text: h.textContent,
    clientWidth: h.clientWidth,
    scrollWidth: h.scrollWidth,
    width: r.width,
    height: r.height,
    fontSize: cs.fontSize,
    whiteSpace: cs.whiteSpace,
    textOverflow: cs.textOverflow,
  };
});
const budgetMetrics = async () => page.evaluate(() => {
  const tabs = [...document.querySelectorAll('.price-tab')];
  const stamps = [...document.querySelectorAll('.budget-stamp')];
  const stamp = stamps[0] || null;
  const selected = tabs.find((t) => t.getAttribute('aria-checked') === 'true') || null;
  const unselected = tabs.find((t) => t !== selected) || null;
  const box = (r) => r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null;
  const textInfo = (n) => {
    if (!n) return null;
    const range = document.createRange();
    range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0).map(box);
    const cs = getComputedStyle(n);
    return {
      text: n.textContent,
      rect: box(n.getBoundingClientRect()),
      textRects: rects,
      clientWidth: n.clientWidth,
      scrollWidth: n.scrollWidth,
      fontSize: cs.fontSize,
      visibility: cs.visibility,
      display: cs.display,
    };
  };
  const overlap = (a, b) => {
    if (!a || !b) return 0;
    const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return w * h;
  };
  const overlapText = (a, info) => info ? info.textRects.reduce((sum, r) => sum + overlap(a, r), 0) : 0;
  const sr = stamp?.getBoundingClientRect();
  const tr = selected?.getBoundingClientRect();
  const zh = textInfo(selected?.querySelector('.price-zh'));
  const n = textInfo(selected?.querySelector('.price-n'));
  const ringNode = stamp?.querySelector('.budget-stamp-ring');
  const ring = textInfo(ringNode);
  const strokesNode = stamp?.querySelector('.budget-signature-strokes');
  const strokeRects = strokesNode ? [...strokesNode.querySelectorAll('path')].map((p) => box(p.getBoundingClientRect())) : [];
  let hit = null;
  let hitDetail = null;
  if (sr) {
    const el = document.elementFromPoint(sr.left + sr.width / 2, sr.top + sr.height / 2);
    hit = el?.closest?.('.price-tab')?.getAttribute('data-budget') || el?.tagName || null;
    hitDetail = el ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}` : null;
  }
  const textOutsideTab = [zh, n].some((info) => info && info.textRects.some((r) =>
    !tr || r.left < tr.left - 1 || r.right > tr.right + 1 || r.top < tr.top - 1 || r.bottom > tr.bottom + 1));
  const horizontalClip = [zh, n].some((info) => info && info.scrollWidth > info.clientWidth + 1);
  const selectedCs = selected ? getComputedStyle(selected) : null;
  const unselectedCs = unselected ? getComputedStyle(unselected) : null;
  return {
    tabCount: tabs.length,
    labels: tabs.slice(0, 4).map((t) => t.querySelector('.price-zh')?.textContent),
    stampCount: stamps.length,
    stampParent: stamp?.parentNode?.getAttribute('data-budget') || null,
    selected: selected?.getAttribute('data-budget') || null,
    stampValue: stamp?.getAttribute('data-stamp-value') || null,
    stampText: ring?.text || null,
    pointerEvents: stamp ? getComputedStyle(stamp).pointerEvents : null,
    overlapZh: overlapText(sr, zh),
    overlapN: overlapText(sr, n),
    hasCount: !!n,
    stampInside: !!(sr && tr && sr.left >= tr.left - 1 && sr.right <= tr.right + 1 && sr.top >= tr.top - 1 && sr.bottom <= tr.bottom + 1),
    tabRect: box(tr),
    stampRect: box(sr),
    zh,
    n,
    hit,
    hitDetail,
    amountClipped: !!(textOutsideTab || horizontalClip),
    stampTextClipped: !!(ring && (ring.scrollWidth > ring.clientWidth + 1 || (sr && ring.textRects.some((r) => r.left < sr.left - 2 || r.right > sr.right + 2)))),
    borderWidth: selectedCs?.borderTopWidth || null,
    borderStyle: selectedCs?.borderTopStyle || null,
    borderColor: selectedCs?.borderTopColor || null,
    unselectedBorderColor: unselectedCs?.borderTopColor || null,
    selectedBackground: selectedCs?.backgroundColor || null,
    selectedClass: selected?.classList.contains('is-on') || false,
    selectedAria: selected?.getAttribute('aria-checked') || null,
    signaturePaths: stamp?.querySelectorAll('.budget-signature-ink,.budget-signature-echo').length || 0,
    signatureFont: ringNode ? getComputedStyle(ringNode).fontFamily : null,
    signatureStrokeTextOverlap: ring && strokeRects[0] ? ring.textRects.reduce((sum, r) => sum + overlap(strokeRects[0], r), 0) : 0,
    signatureStrokeTextGap: ring && strokeRects[0]
      ? strokeRects[0].top - Math.max(...ring.textRects.map((r) => r.bottom))
      : null,
    signatureEchoTextGap: ring && strokeRects[1]
      ? strokeRects[1].top - Math.max(...ring.textRects.map((r) => r.bottom))
      : null,
    signatureInkZone: strokeRects,
    ledgerDisplay: selected ? getComputedStyle(selected.parentNode).display : null,
    ledgerColumns: selected ? getComputedStyle(selected.parentNode).gridTemplateColumns : null,
    innerWidth,
    innerHeight,
    zoom: getComputedStyle(document.documentElement).zoom,
    visualScale: visualViewport?.scale,
    scrollY,
  };
});
const enterFamily = async () => {
  await page.goto(URL);
  await page.reload();
  await page.waitForSelector('.entry-card[data-entry="family"]', { state: 'visible', timeout: 20000 });
  await page.evaluate(() => {
    window.__finalCErrors = [];
    window.addEventListener('error', (e) => window.__finalCErrors.push(String(e.message || e.error || e)));
    /* 几何验收只看终态。关掉过渡/动画，避免后台标签页计时冻结把
       落笔中间帧误判成最终布局；应用本身仍保留正常动效。 */
    if (!document.getElementById('final-c-motion-off')) {
      const style = document.createElement('style');
      style.id = 'final-c-motion-off';
      style.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
      document.head.appendChild(style);
    }
  });
  await page.click('.entry-card[data-entry="family"]');
  await page.waitForSelector('.sector-g', { state: 'visible', timeout: 20000 });
};
const chooseFirstFamily = async (sectorIndex = 0) => {
  await page.evaluate((i) => {
    document.querySelectorAll('.sector-g')[i].dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }, sectorIndex);
  await page.waitForSelector('.disc-sector.lvl2', { state: 'visible', timeout: 20000 });
  await sleep(450);
  await page.evaluate(() => {
    document.querySelectorAll('.disc-sector.lvl2')[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(400);
};
const selectBudget = async (index) => {
  await page.evaluate((i) => {
    const tab = document.querySelectorAll('.price-tab')[i];
    tab.click();
    tab.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = tab.getBoundingClientRect();
    const actions = document.querySelector('.actions');
    const safeBottom = actions ? actions.getBoundingClientRect().top - 12 : innerHeight - 12;
    let delta = 0;
    if (r.bottom > safeBottom) delta = r.bottom - safeBottom;
    else if (r.top < 72) delta = r.top - 72;
    if (Math.abs(delta) > 2) window.scrollBy(0, delta);
  }, index);
  await page.waitForFunction((i) => {
    const tab = document.querySelectorAll('.price-tab')[i];
    const stamp = document.querySelector('.budget-stamp');
    return tab?.getAttribute('aria-checked') === 'true' && stamp?.parentNode === tab && !stamp.classList.contains('is-stamping');
  }, index, { timeout: 5000 });
  await sleep(80);
};
const realClickOnStamp = async () => {
  const point = await page.evaluate(() => {
    const tab = document.querySelector('.price-tab[aria-checked="true"]');
    const stamp = tab?.querySelector('.budget-stamp');
    if (!tab || !stamp) return null;
    window.__finalCStampClicks = 0;
    tab.addEventListener('click', () => { window.__finalCStampClicks += 1; }, { once: true });
    const r = stamp.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  if (!point) return { clicked: false, reason: '无当前章' };
  await page.mouse.click(point.x, point.y);
  await sleep(40);
  return page.evaluate(() => ({ clicked: window.__finalCStampClicks === 1, count: window.__finalCStampClicks }));
};

const report = { checks, screenshots: {}, geometry: {}, notes: {} };
try {
  await page.cdp('Network.enable');
  await page.cdp('Network.setBypassServiceWorker', { bypass: true });
  await setViewport(390, 844, 1);
  await enterFamily();
  await chooseFirstFamily(0);

  /* 换大类必须清掉旧小类，再回到柑橘·古龙水型做主流程。 */
  await clickAction();
  await waitStep('unwanted');
  await page.click('.masthead-back');
  await waitStep('family');
  await page.evaluate(() => document.querySelectorAll('.sector-g')[1].dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await page.waitForSelector('.disc-sector.lvl2', { state: 'visible' });
  await sleep(450);
  const oldSubCleared = await page.evaluate(() => document.querySelectorAll('.disc-sector.lvl2.is-on').length === 0);
  check('换大类清除旧小类', oldSubCleared);
  await chooseFirstFamily(0);
  await clickAction();
  await waitStep('unwanted');

  const h2 = await headerMetrics();
  check('第 2 步标题与六段进度完整', h2?.text === '第 2 步 / 共 6 步 · 避雷'
    && await page.evaluate(() => document.querySelectorAll('.progress i').length === 6), JSON.stringify(h2));
  const avoidTip = await page.evaluate(() => document.querySelector('.avoid-tip')?.textContent || '');
  check('避雷页区分某香材与整类', avoidTip.includes('不喜欢某香材') && avoidTip.includes('不喜欢整类'));
  check('避雷页未标注不宣称不含', avoidTip.includes('未标注的香材不宣称不含'));
  await page.evaluate(() => document.querySelector('.avoid-family[data-family="woody"]').click());
  const wholeOn = await page.evaluate(() => {
    const b = document.querySelector('.avoid-family[data-family="woody"]');
    return b?.getAttribute('aria-pressed') === 'true' && document.querySelector('.avoid-count')?.textContent.includes('整类不要');
  });
  check('整类不要可点并回显', wholeOn);
  await page.evaluate(() => document.querySelector('.avoid-card[data-phrase="after-rain"]').click());
  check('某香材不要可点并回显', await page.evaluate(() => document.querySelector('.avoid-card[data-phrase="after-rain"]')?.getAttribute('aria-pressed') === 'true'));
  report.notes.avoidTip = avoidTip;
  await clickAction();
  await waitStep('occasion');

  const occasion = await page.evaluate(() => ({
    mode: document.querySelector('.selection-mode')?.textContent,
    desc: [...document.querySelectorAll('.occ-desc')].map((n) => n.textContent),
    skip: document.querySelector('.actions')?.textContent,
  }));
  check('场合页标明单选且五项都有生活场景释义', occasion.mode.includes('单选') && occasion.desc.length === 5 && occasion.desc.every(Boolean), JSON.stringify(occasion));
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(120);
  report.screenshots.occasion = await shot('01-occasion-390x844.png');
  await clickAction();
  await waitStep('season');

  const season = await page.evaluate(() => ({
    mode: document.querySelector('.selection-mode')?.textContent,
    desc: [...document.querySelectorAll('.season-desc')].map((n) => n.textContent),
    skip: document.querySelector('.actions')?.textContent,
  }));
  check('季节页标明单选且四项都有生活场景释义', season.mode.includes('单选') && season.desc.length === 4 && season.desc.every(Boolean), JSON.stringify(season));
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(120);
  report.screenshots.season = await shot('02-season-390x844.png');
  await clickAction();
  await waitStep('concentration');

  const h5 = await headerMetrics();
  const order = await page.evaluate(() => {
    const nodes = [1, 2, 3].map((n) => document.querySelector(`[data-conc-order="${n}"]`));
    return nodes.map((n) => n && n.parentNode ? [...n.parentNode.children].indexOf(n) : -1);
  });
  check('390px 第 5 步完整标题与六段进度', h5?.text === '第 5 步 / 共 6 步 · 扩散与浓度'
    && h5.scrollWidth <= h5.clientWidth + 1
    && await page.evaluate(() => document.querySelectorAll('.progress i').length === 6), JSON.stringify(h5));
  check('第 5 步滑杆→浓度类型→底部操作', order.every((n) => n >= 0) && order[0] < order[1] && order[1] < order[2], order.join(','));
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(120);
  report.screenshots.progress = await shot('03-progress-concentration-390x844.png');

  /* 只选扩散、不选类型：跳过→返回，扩散必须保留。 */
  await page.evaluate(() => {
    const s = document.querySelector('.conc-slider');
    s.value = '4';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const skipText = await page.evaluate(() => document.querySelector('.actions')?.textContent || '');
  check('未选类型时明确跳过本步＝不选浓度类型', skipText.includes('跳过本步＝不选浓度类型；扩散答案保留'));
  await clickAction();
  await waitStep('budget');
  await page.click('.masthead-back');
  await waitStep('concentration');
  const keptDiffusion = await page.evaluate(() => ({
    value: document.querySelector('.conc-slider')?.value,
    type: document.querySelector('.choice.is-on')?.getAttribute('data-id') || null,
  }));
  check('只选扩散未选类型点跳过后扩散答案保留', keptDiffusion.value === '4' && keptDiffusion.type === null, JSON.stringify(keptDiffusion));

  /* 返回改答：场合选 commute，季节选 spring；前进/返回后选中态保持。 */
  await page.click('.masthead-back');
  await waitStep('season');
  await page.evaluate(() => document.querySelector('.season-cell[data-season="spring"]').click());
  await clickAction();
  await waitStep('concentration');
  await page.click('.masthead-back');
  await waitStep('season');
  check('返回季节页保留已选 spring', await page.evaluate(() => document.querySelector('.season-cell[data-season="spring"]')?.getAttribute('aria-checked') === 'true'));
  await page.click('.masthead-back');
  await waitStep('occasion');
  await page.evaluate(() => document.querySelector('.occ-stop[data-occ="commute"]').click());
  await clickAction();
  await waitStep('season');
  check('返回后季节选中态与最后有效作答一致', await page.evaluate(() => document.querySelector('.season-cell[data-season="spring"]')?.getAttribute('aria-checked') === 'true'));
  await clickAction();
  await waitStep('concentration');
  check('返回后扩散仍为第 4 档', await page.evaluate(() => document.querySelector('.conc-slider')?.value === '4'));
  await page.evaluate(() => document.querySelector('.choice[data-id="eau-de-parfum"]').click());
  await sleep(160);
  check('选浓度类型后底栏切下一步', (await page.evaluate(() => document.querySelector('.actions')?.textContent || '')).includes('下一步'));
  await page.cdp('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-color-scheme', value: 'light' },
    { name: 'prefers-reduced-motion', value: 'no-preference' },
  ] });
  await page.waitForFunction(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  await clickAction();
  await waitStep('budget');

  const budget = await page.evaluate(() => ({
    labels: [...document.querySelectorAll('.price-tab .price-zh')].map((n) => n.textContent),
    ariaLabels: [...document.querySelectorAll('.price-tab')].map((n) => n.getAttribute('aria-label')),
    coins: [...document.querySelectorAll('.price-coin')].map((n) => n.textContent),
    watermark: getComputedStyle(document.querySelector('.money-watermark'), '::after').content,
    note: document.querySelector('.price-note')?.textContent,
    disclaimer: document.querySelector('.price-disclaimer')?.textContent,
    hint: document.querySelector('.actions .hint')?.textContent,
    initialStamp: document.querySelectorAll('.budget-stamp').length,
  }));
  check('预算四档文案与边界一致', budget.labels.slice(0, 4).join('|') === '300 元以下|300–600 元|600–1200 元|1200 元以上', JSON.stringify(budget));
  check('预算档位无障碍名称补出精确边界', budget.ariaLabels.join('|') === '300 元以下：低于 300 元|300–600 元：300 元及以上，低于 600 元|600–1200 元：600 元及以上，低于 1200 元|1200 元以上：1200 元及以上|不限 / 还不知道：价位未知的香水也会参与', JSON.stringify(budget.ariaLabels));
  check('价格口径说明来源、变动与专柜价差异', ['淘宝标价', '可能变动', '不等同专柜价', '不参与打分'].every((s) => budget.disclaimer.includes(s)), JSON.stringify(budget.disclaimer));
  check('预算操作提示使用短文案', budget.hint === '不限可直接推荐', JSON.stringify(budget.hint));
  check('预算档号不用人民币符号', budget.coins.join('|') === 'I|II|III|IV|—' && !budget.watermark.includes('¥') && !budget.watermark.includes('₣'), JSON.stringify({ coins: budget.coins, watermark: budget.watermark }));
  check('价位未知只在不限候选里说明', budget.note.includes('价位未知') && budget.note.includes('不限'));
  check('未选预算不凭空盖章', budget.initialStamp === 0);

  const pressPoint = await page.evaluate(() => {
    const r = document.querySelector('.price-tab')?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 40) } : null;
  });
  if (pressPoint) {
    await page.mouse.move(pressPoint.x, pressPoint.y);
    const hoverBg = await page.evaluate(() => getComputedStyle(document.querySelector('.price-tab')).backgroundColor);
    await page.mouse.down();
    const activeBg = await page.evaluate(() => getComputedStyle(document.querySelector('.price-tab')).backgroundColor);
    await page.mouse.up();
    report.notes.press390 = { hoverBg, activeBg };
    check('预算价档有即时按压反馈', activeBg !== hoverBg, JSON.stringify(report.notes.press390));
  }

  /* 真“签字”动效：主笔先写，横笔延迟展开，最终都回到完整终态。 */
  await page.cdp('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-color-scheme', value: 'light' },
    { name: 'prefers-reduced-motion', value: 'no-preference' },
  ] });
  await page.evaluate(() => document.getElementById('final-c-motion-off')?.remove());
  await page.cdp('Page.bringToFront');
  await page.evaluate(() => document.querySelector('.price-tab[data-budget="b600-1200"]').click());
  const signing = await page.evaluate(() => {
    const paths = [
      document.querySelector('.budget-stamp .budget-signature-ink'),
      document.querySelector('.budget-stamp .budget-signature-echo'),
    ];
    const animations = paths.map((p) => p?.getAnimations().find((a) => a.animationName === 'budgetSignatureInk' || a.animationName === 'budgetSignatureEcho'));
    animations.forEach((a) => { if (a) { a.pause(); a.currentTime = 0; } });
    const read = () => paths.map((p) => parseFloat(getComputedStyle(p).strokeDashoffset));
    const start = read();
    if (animations[0]) animations[0].currentTime = 80;
    const during = read();
    if (animations[0]) animations[0].currentTime = 300;
    if (animations[1]) animations[1].currentTime = 360;
    const end = read();
    const stamp = document.querySelector('.budget-stamp');
    return {
      start, during, end,
      media: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      stampClass: stamp?.className || '',
      inkAnimation: paths[0] ? getComputedStyle(paths[0]).animationName : '',
      echoAnimation: paths[1] ? getComputedStyle(paths[1]).animationName : '',
      echoDelay: animations[1]?.effect?.getTiming().delay ?? null,
    };
  });
  check('选定后主笔先写、横笔再展开并落在终态',
    signing.start.every((v) => v > 0.9)
    && signing.during[0] < 0.95 && signing.during[1] > 0.9
    && signing.end.every((v) => v < 0.05) && signing.echoDelay > 0, JSON.stringify(signing));
  await page.evaluate(() => {
    if (document.getElementById('final-c-motion-off')) return;
    const style = document.createElement('style');
    style.id = 'final-c-motion-off';
    style.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
    document.head.appendChild(style);
  });
  await page.cdp('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-color-scheme', value: 'light' },
    { name: 'prefers-reduced-motion', value: 'reduce' },
  ] });

  const budgetEdges = await page.evaluate(async () => {
    const idx = await (await fetch('./data/price-bands.json')).json();
    const data = await (await fetch('./data/perfumes.json')).json();
    const bandAt = (v) => {
      const b = idx.bands.find((x) => v >= x.lo && (x.hi == null || v < x.hi));
      return b?.id || null;
    };
    const knownIds = new Set(Object.values(idx.bandOfId).flat());
    const unknownId = data.perfumes.find((p) => !knownIds.has(p.id))?.id || null;
    const app = await import('./app.js?v=20261129q');
    const relax = app.__budget.relaxInfo([
      { perfume: { id: idx.bandOfId['b300-600'][0] } },
      { perfume: { id: idx.bandOfId.under300[0] } },
      { perfume: { id: unknownId } },
    ], 'b300-600');
    return {
      edges: [300, 600, 1200].map((v) => [v, bandAt(v)]),
      relax,
      relaxText: app.__budget.relaxText(relax),
      anyRelax: app.__budget.relaxInfo([{ perfume: { id: unknownId } }], 'any'),
    };
  });
  check('恰好 300／600／1200 归入相邻右侧档且边界不模糊', JSON.stringify(budgetEdges.edges) === JSON.stringify([[300, 'b300-600'], [600, 'b600-1200'], [1200, 'over1200']]), JSON.stringify(budgetEdges.edges));
  check('缺价与超预算分开计数，不限不声明放宽', budgetEdges.relax?.inBand === 1 && budgetEdges.relax?.over === 1 && budgetEdges.relax?.unknown === 1
    && budgetEdges.relaxText.includes('1 瓶超出预算') && budgetEdges.relaxText.includes('1 瓶价格未知') && budgetEdges.anyRelax === null, JSON.stringify(budgetEdges));
  report.notes.budgetEdges = budgetEdges;

  await page.evaluate(() => document.querySelector('.price-row').scrollIntoView({ block: 'center' }));
  await sleep(150);
  report.screenshots.budgetFour = await shot('04-budget-four-tiers-390x844.png');

  const geometry390 = [];
  for (let i = 0; i < 5; i += 1) {
    await selectBudget(i);
    const m = await budgetMetrics();
    geometry390.push(m);
    check(`390px 第 ${i + 1} 档章只在当前档且可比较`, m.stampCount === 1 && m.stampParent === m.selected);
  }
  report.geometry.p390 = geometry390;
  check('390px 逐档印章均绑定当前档', geometry390.every((m) => m.stampCount === 1 && m.stampParent === m.selected), JSON.stringify(geometry390.map((m) => [m.selected, m.stampParent])));
  check('390px 中间档签名不带前导大于号', geometry390.slice(1, 3).map((m) => m.stampText).join('|') === '300–600|600–1200', JSON.stringify(geometry390.slice(1, 3).map((m) => m.stampText)));
  check('390px 签名主笔贴住实际字形', geometry390.every((m) => m.signatureStrokeTextGap >= -6.5 && m.signatureStrokeTextGap <= -4.5), JSON.stringify(geometry390.map((m) => m.signatureStrokeTextGap)));
  check('390px 全部装饰横笔贴住实际字形', geometry390.every((m) => m.signatureEchoTextGap >= 0 && m.signatureEchoTextGap <= 0.25), JSON.stringify(geometry390.map((m) => m.signatureEchoTextGap)));
  check('390px 印章不挡字、不吞点击', geometry390.every((m) => m.overlapZh === 0 && m.overlapN === 0 && m.pointerEvents === 'none' && m.hit === m.selected), JSON.stringify(geometry390.map((m) => ({ overlapZh: m.overlapZh, overlapN: m.overlapN, hit: m.hit, hitDetail: m.hitDetail }))));
  check('390px 金额完整且章在档内', geometry390.every((m) => !m.amountClipped && !m.stampTextClipped && m.stampInside), JSON.stringify(geometry390.map((m) => ({ clipped: m.amountClipped, stampTextClipped: m.stampTextClipped, inside: m.stampInside }))));
  check('390px 预算边框与选中语义同时存在', geometry390.every((m) => m.borderStyle !== 'none' && parseFloat(m.borderWidth) > 0 && m.selectedClass && m.selectedAria === 'true' && m.borderColor !== m.unselectedBorderColor), JSON.stringify(geometry390.map((m) => [m.borderWidth, m.borderStyle, m.borderColor, m.unselectedBorderColor, m.selectedClass])));
  check('390px 印章为无框连笔签名且文字完整', geometry390.every((m) => m.signaturePaths === 2 && /Script|Hand|Chancery|cursive/.test(m.signatureFont || '') && !m.stampTextClipped), JSON.stringify(geometry390.map((m) => ({ paths: m.signaturePaths, font: m.signatureFont, text: m.stampText, strokeTextOverlap: m.signatureStrokeTextOverlap }))));
  check('390px 四档排在同一张法式账本纸上', geometry390.every((m) => m.ledgerDisplay === 'grid' && m.ledgerColumns.trim().split(/\s+/).length === 1), JSON.stringify(geometry390.map((m) => [m.ledgerDisplay, m.ledgerColumns])));

  await selectBudget(2);
  const stampClick390 = await realClickOnStamp();
  check('390px 真实指针点章位置仍命中价档', stampClick390.clicked, JSON.stringify(stampClick390));
  await page.evaluate(() => document.querySelector('.price-row').scrollIntoView({ block: 'center' }));
  await sleep(120);
  report.screenshots.stampCurrent = await shot('05-budget-stamp-current-390x844.png');

  /* 快速连点 + 键盘 + 返回修改。 */
  await page.evaluate(() => {
    const tabs = document.querySelectorAll('.price-tab');
    tabs[0].click();
    tabs[3].click();
    tabs[1].click();
  });
  await sleep(300);
  let rapid = await budgetMetrics();
  check('快速连点只保留最后一档章', rapid.stampCount === 1 && rapid.stampParent === 'b300-600', JSON.stringify(rapid));
  await page.focus('.price-tab[data-budget="b300-600"]');
  await page.keyboard.press('ArrowRight');
  await sleep(280);
  let keyboard = await budgetMetrics();
  check('键盘操作与点击同结果', keyboard.stampCount === 1 && keyboard.stampParent === 'b600-1200' && keyboard.selected === 'b600-1200'
    && await page.evaluate(() => document.activeElement?.getAttribute('data-budget') === 'b600-1200'), JSON.stringify(keyboard));
  await page.click('.masthead-back');
  await waitStep('concentration');
  await clickAction();
  await waitStep('budget');
  const returned = await budgetMetrics();
  check('返回预算页章仍在当前档', returned.stampCount === 1 && returned.stampParent === 'b600-1200', JSON.stringify(returned));

  /* 用这一轮的最后有效作答出结果：偏好保留、明确避雷硬排除。 */
  await clickAction();
  await waitStep('result');
  const result = await page.evaluate(async () => {
    const data = await (await fetch('./data/perfumes.json')).json();
    const byName = new Map(data.perfumes.map((p) => [p.name, p]));
    const cards = [...document.querySelectorAll('article.pick')].map((card) => {
      const name = card.querySelector('h3')?.textContent || '';
      const p = byName.get(name) || null;
      return { name, families: p?.families || null, notesAll: p?.notesAll || [] };
    });
    const app = await import('./app.js?v=20261129q');
    return {
      cardCount: cards.length,
      cards,
      text: document.getElementById('app')?.textContent || '',
      budgetRelax: document.querySelector('.budget-relax')?.textContent || '',
      answers: JSON.parse(JSON.stringify(app.__state.answers)),
      picked: app.__avoid.picked(),
    };
  });
  report.notes.result = result;
  check('结果页仍保留柑橘偏好', result.answers.family === 'citrus' && result.text.includes('你选的香型：柑橘调'), result.text.slice(0, 300));
  check('偏好与整类避雷冲突时明确命中项被排除', result.cards.length === 3
    && result.answers.family === 'citrus'
    && result.picked.dislikedFamilies.includes('woody')
    && result.cards.every((c) => Number(c.families?.woody || 0) === 0), JSON.stringify(result.cards.map((c) => ({ name: c.name, woody: c.families?.woody }))));
  check('偏好与某香材避雷冲突时保留偏好且排除明确命中', result.answers.family === 'citrus'
    && result.picked.dislikedNotes.includes('vetiver')
    && result.cards.every((c) => !c.notesAll.some((note) => ['vetiver', 'patchouli', 'oakmoss'].includes(String(note).toLowerCase()))), JSON.stringify(result.cards.map((c) => ({ name: c.name, notes: c.notesAll }))));
  check('场合季节已答时结果与最后有效作答一致', result.answers.occasion === 'commute'
    && result.answers.season === 'spring'
    && result.answers.intensity === 4
    && result.answers.concentration === 'eau-de-parfum'
    && result.answers.budget === 'b600-1200', JSON.stringify(result.answers));

  /* 320px：逐步走完六步，场合可见、标题不截断。 */
  await setViewport(320, 844, 1);
  await enterFamily();
  await chooseFirstFamily(0);
  const ladder320 = [];
  const recordHeader = async (id) => {
    await waitStep(id);
    const h = await headerMetrics();
    const segments = await page.evaluate(() => document.querySelectorAll('.progress i').length);
    ladder320.push({ id, header: h, segments });
    check(`320px ${id} 标题不截断且六段进度`, !!h && h.scrollWidth <= h.clientWidth + 1 && segments === 6, JSON.stringify(h));
  };
  await recordHeader('family');
  await clickAction();
  await recordHeader('unwanted');
  await page.click('.avoid-skip');
  await recordHeader('occasion');
  check('320px 第 3 步场合可见', await page.evaluate(() => {
    const r = document.querySelector('.occ-rail')?.getBoundingClientRect();
    return !!r && r.width > 0 && r.height > 0;
  }));
  await clickAction();
  await recordHeader('season');
  await clickAction();
  await recordHeader('concentration');
  await clickAction();
  await recordHeader('budget');
  const actions320 = await page.evaluate(() => {
    const actions = document.querySelector('.actions');
    const hint = actions?.querySelector('.hint');
    return {
      height: actions?.getBoundingClientRect().height || 0,
      hintDisplay: hint ? getComputedStyle(hint).display : null,
      hintText: hint?.textContent || '',
    };
  });
  report.notes.actions320 = actions320;
  check('320px 预算操作栏不被提示语撑高', actions320.hintDisplay === 'none' && actions320.height < 100, JSON.stringify(actions320));
  report.notes.ladder320 = ladder320;
  const geometry320 = [];
  for (let i = 0; i < 5; i += 1) {
    await selectBudget(i);
    const m = await budgetMetrics();
    geometry320.push(m);
  }
  report.geometry.p320 = geometry320;
  check('320px 逐档点选始终只有当前档章', geometry320.every((m) => m.stampCount === 1 && m.stampParent === m.selected), JSON.stringify(geometry320.map((m) => [m.selected, m.stampParent])));
  check('320px 印章不挡字、不吞点击、金额完整', geometry320.every((m) => m.overlapZh === 0 && m.overlapN === 0 && m.hit === m.selected && !m.amountClipped && !m.stampTextClipped && m.stampInside), JSON.stringify(geometry320.map((m) => ({ overlapZh: m.overlapZh, overlapN: m.overlapN, hit: m.hit, hitDetail: m.hitDetail, clipped: m.amountClipped, stampTextClipped: m.stampTextClipped, inside: m.stampInside }))));
  await selectBudget(2);
  const stampClick320 = await realClickOnStamp();
  check('320px 真实指针点章位置仍命中价档', stampClick320.clicked, JSON.stringify(stampClick320));
  report.screenshots.budget320 = await shot('06-budget-320.png');

  /* 横屏。 */
  await setViewport(844, 390, 1);
  await sleep(150);
  const geometryLandscape = [];
  for (let i = 0; i < 5; i += 1) {
    await selectBudget(i);
    const m = await budgetMetrics();
    geometryLandscape.push(m);
  }
  report.geometry.landscape = geometryLandscape;
  check('横屏逐档点选始终只有当前档章', geometryLandscape.every((m) => m.stampCount === 1 && m.stampParent === m.selected), JSON.stringify(geometryLandscape.map((m) => [m.selected, m.stampParent])));
  check('横屏印章不挡字、不吞点击、金额完整', geometryLandscape.every((m) => m.overlapZh === 0 && m.overlapN === 0 && m.hit === m.selected && !m.amountClipped && !m.stampTextClipped && m.stampInside), JSON.stringify(geometryLandscape.map((m) => ({ overlapZh: m.overlapZh, overlapN: m.overlapN, hit: m.hit, hitDetail: m.hitDetail, clipped: m.amountClipped, stampTextClipped: m.stampTextClipped, inside: m.stampInside }))));
  await selectBudget(2);
  const stampClickLandscape = await realClickOnStamp();
  check('横屏真实指针点章位置仍命中价档', stampClickLandscape.clicked, JSON.stringify(stampClickLandscape));
  report.screenshots.budgetLandscape = await shot('07-budget-landscape.png');

  /* 200% CSS 放大：逐档再点，几何与可读性不退化。 */
  await setViewport(390, 844, 2);
  await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
  await sleep(200);
  const geometry200 = [];
  for (let i = 0; i < 5; i += 1) {
    await selectBudget(i);
    const m = await budgetMetrics();
    geometry200.push(m);
  }
  report.geometry.zoom200 = geometry200;
  check('200% 放大逐档点选始终只有当前档章', geometry200.every((m) => m.stampCount === 1 && m.stampParent === m.selected), JSON.stringify(geometry200.map((m) => [m.selected, m.stampParent])));
  check('200% 放大印章不挡字、不吞点击、金额完整', geometry200.every((m) => m.overlapZh === 0 && m.overlapN === 0 && m.hit === m.selected && !m.amountClipped && !m.stampTextClipped && m.stampInside), JSON.stringify(geometry200.map((m) => ({ overlapZh: m.overlapZh, overlapN: m.overlapN, hit: m.hit, hitDetail: m.hitDetail, clipped: m.amountClipped, stampTextClipped: m.stampTextClipped, inside: m.stampInside }))));
  await selectBudget(2);
  const stampClick200 = await realClickOnStamp();
  check('200% 放大真实指针点章位置仍命中价档', stampClick200.clicked, JSON.stringify(stampClick200));
  report.screenshots.budget200 = await shot('08-budget-zoom200.png');
  await page.evaluate(() => { document.documentElement.style.zoom = '1'; });

  /* 390px 六步全跳：不注入默认场合/季节偏好，不限可直接出结果。 */
  await setViewport(390, 844, 1);
  await enterFamily();
  await chooseFirstFamily(0);
  await clickAction();
  await waitStep('unwanted');
  await page.click('.avoid-skip');
  await waitStep('occasion');
  await clickAction();
  await waitStep('season');
  await clickAction();
  await waitStep('concentration');
  await clickAction();
  await waitStep('budget');
  await clickAction();
  await waitStep('result');
  const skipped = await page.evaluate(async () => {
    const app = await import('./app.js?v=20261129q');
    return {
      text: document.getElementById('app')?.textContent || '',
      cards: document.querySelectorAll('article.pick').length,
      relax: document.querySelector('.budget-relax')?.textContent || '',
      answers: JSON.parse(JSON.stringify(app.__state.answers)),
    };
  });
  report.notes.skipped = skipped;
  check('六步全跳仍出三瓶', skipped.cards === 3);
  check('场合季节未答不注入默认偏好', skipped.answers.occasion === null && skipped.answers.season === null
    && !/你打算(春|夏|秋|冬)天穿|你要的时段：/.test(skipped.text), JSON.stringify({ occasion: skipped.answers.occasion, season: skipped.answers.season, text: skipped.text.slice(0, 600) }));
  check('预算未选（不限）不声明预算放宽', skipped.relax === '', skipped.relax);

  /* 浏览器控制台错误。 */
  const errors = await page.evaluate(() => window.__finalCErrors || []);
  check('无页面脚本错误', errors.length === 0, JSON.stringify(errors));
} catch (error) {
  checks.push({ name: '浏览器验收执行', pass: false, detail: String(error?.stack || error) });
  report.screenshots.failure = await shot('99-failure.png').catch(() => null);
}

report.summary = {
  pass: checks.filter((c) => c.pass).length,
  fail: checks.filter((c) => !c.pass).length,
};
await fs.writeFile(`${OUT}/browser-report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ taskSpaceId: task.spaceId, summary: report.summary, screenshots: report.screenshots, failures: checks.filter((c) => !c.pass) }, null, 2));
