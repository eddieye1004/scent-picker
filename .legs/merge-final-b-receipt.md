# 合并回执：final-b → batch3-integration

- 时间：2026-11-29
- 目标分支：`batch3-integration`（合并前 HEAD `5113e78`）
- 并入：`final-b`（`cecee89`）
- 冲突文件：`app.js`、`index.html`、`scripts/test-render.mjs`

## 逐处冲突：取了哪边、为什么

### 1. index.html — 版本号

| 位置 | HEAD | final-b | 结果 |
|---|---|---|---|
| L15 | `styles.css?v=20261129q` | `styles.css?v=20261129v` | `styles.css?v=20261129m` |
| L40 | `app.js?v=20261129q` | `app.js?v=20261129v` | `app.js?v=20261129m` |

取了**合并后的新串** `v=20261129m`（m = merged）。两边各自的 v 都不能代表合并结果，
沿用任一边都会让浏览器/CDN 命中旧缓存，必须换一个两边都没用过的串强制刷新。

### 2. app.js — `renderConcentration()`

结构取 final-b，绘制调用取 HEAD：

| 片段 | 取了哪边 | 为什么 |
|---|---|---|
| `conc-slider-wrap` 带 `data-conc-order="1"` | final-b | 排序钩子只存在于 final-b |
| 类型 grid 带 `data-conc-order="2"` | final-b | 同上 |
| actions 带 `data-conc-order="3"` | final-b | 同上 |
| `conc-scale-note`（「刻度为距离体感示意，非实测扩散范围」） | final-b | 替换 HEAD 的 `concLine` |
| 类型选择回调里的四行调用 | HEAD | `paintScene` / `paintTypeEffect` / `firePulse` / `refreshNav`，选类型后画面与底栏必须原地更新 |
| 渲染末尾 `paintTypeEffect()`（`paintScene` 之后、`paintRead` 之前） | HEAD | 首屏进来就按已有类型渲染散发层 |

**合并中发现的隐性破坏（非冲突块，git 静默通过）：**
final-b 删除了 `CONCENTRATION_FX` 与 `paintTypeEffect` 的定义（它的设计是类型不影响任何
几何量），但删除位置不在冲突块内，所以自动合并后**定义没了、HEAD 的四处调用还在**。
首次跑 `test-render` 直接抛 `ReferenceError: paintTypeEffect is not defined`。

处理：补回 `paintTypeEffect` 定义，但只写**透明度**，不写半径倍率——
这样既满足 HEAD「选类型后散发效果原地刷新」的意图，又不违反 final-b「切类型后
半径与扩散尺度不动」的断言（`widthBeforeType` 差 < .001）。
未选类型时 `removeProperty('--conc-opacity')`，交回 CSS 默认值 1，
对应断言「未选类型时无类型倍率」。

### 3. scripts/test-render.mjs — 浓度断言

| 断言 | 取了哪边 | 说明 |
|---|---|---|
| 跳过本步后答案保留、底栏切下一步 | HEAD | 保留 |
| 切类型后滑杆/读数/扩散尺度原地不动 | final-b | 读数文案用 final-b 新刻度「靠近：自己和身边人闻得到」；含外圈宽度不变检查 |
| 雾效测量 `mistMark`（texture/air/body/wisp/bloom） | final-b | 不用 HEAD 的 `figureMark` / `fxCases` |
| `typeIds` 四类型 + `widthRecords` | final-b | 保留 |
| P0-1 三栏分配 / P0-2 卡片证据块（`__compareRoles`） | HEAD | HEAD 独有，final-b 无此块，整块保留 |
| 刷新后不产生隐式浓度答案（`__restart`） | final-b | final-b 独有，HEAD 无此块，整块保留 |

两处冲突块各自两侧内容互不重复（已核：`__compareRoles` 仅 HEAD、`__restart` 仅 final-b），
所以是**合并保留**而不是二选一。

**另一处必要的连带修正：** `typeAnimating` 断言在冲突块之外，被自动合成 final-b 的
`!typeAnimating`。但 final-b 写 `!` 的前提是它删掉了类型切换里的 `firePulse()`；
按本次合并要求保留 HEAD 的 `firePulse()` 后，切类型会正常触发雾扩散动画，
该值必然为 true。故改回 HEAD 的 `typeAnimating`（断言「切类型会播一次扩散动画」，
与「拖动/刻度会取消旧动画」的 `dragCancelsCommit` / `tickCancelsCommit` 配对）。

## 验收结果

| 项目 | 结果 |
|---|---|
| `git diff --check` | 通过，无冲突标记残留（标记数 0） |
| `node --check app.js` | 通过 |
| `node scripts/test-render.mjs` | **PASS 697 / FAIL 0** |
| `node scripts/test-contrast.mjs` | **PASS 53 / FAIL 0** |
| `node scripts/test-qoder-features.mjs` | **PASS 67 / FAIL 0** |

## 范围声明

只解决冲突，未改业务逻辑、未改计分与权重、未动已通过的 B3 结果页与预算签名。
