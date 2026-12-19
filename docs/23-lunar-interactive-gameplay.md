# 月球玩法交互深化方案：100 m 人工选址 vs AI & 30 m 手动 6-DOF 交会对接

> **状态**：**已实施**（归属嫦娥四号 / 嫦娥五号月球任务交互升级）
> **编制日期**：2026-12-19
> **关联文档**：[18-change4-lunar-hda.md](./18-change4-lunar-hda.md)、[20-change4-orbital-descent-and-ui.md](./20-change4-orbital-descent-and-ui.md)、[21-change5-sample-return.md](./21-change5-sample-return.md)、[04-architecture.md](./04-architecture.md)

---

## 1. 目标与设计原则

目前嫦娥四号（月背着陆）与嫦娥五号（吕姆克山采样返回与环月交会）的全部飞行阶段均由闭环制导律自动执行，玩家仅能在起飞/下降前布放障碍物或调节初始参数。本方案在不改变默认全自动仿真行为的前提下，为两个最具戏剧张力的任务窗口引入**高真实度、可随时接管与复盘的交互玩法**：

1. **子系统 2A · 100 m 悬停「人工指点选址 vs AI 避障」**：在 100 m 激光三维扫描完成瞬间进入悬停待选模式，玩家直接在避障热力雷达画布或 3D 月面上亲自挑选落点，着陆器按真实 6-DOF 动力学飞往该点并触地；终局同步运行同起跑点的 AI 基线对照，给出人机对比成绩卡，支持一键回退 100 m 重选或观摩 AI 演示。
2. **子系统 2B · 30 m 末端「手动 6-DOF RCS 交会对接」**：在嫦娥五号近程交会（`rangeM ≤ 100 m`，特别是 30 m / 18 m 停泊点）允许玩家随时切换手动 6-DOF 推进与姿控（键盘 + 屏幕虚拟推力面板 + SAS 角速率阻尼 + 精细脉冲档），在全屏光学对接瞄准镜 HUD 中对抗真实 Hill/CW 相对轨道动力学漂移，精准落入三抱爪捕获包络以触发 21 s 刚性锁紧与 1,731 g 样品转移。

### 架构与兼容红线

- **默认零回归**：`manualSitePick` 默认为 `false`、`manualDocking` 默认为 `false`；关闭状态下所有月球剖面的物理积分、检查点、事件日志与单测结果与改动前**逐位一致**。
- **严格单向分层**（`docs/04-architecture.md`）：
  - `src/guidance/` 与 `src/control/` **绝不导入 `src/physics/`**；
  - `src/render/`、`src/audio/` 与 `src/ui/` **绝不导入 `src/physics/`、`src/guidance/`**（`render/` 与 `audio/` 亦不导入 `src/sim/`）。
- **广播 UI 一致性**：所有新增浮条、按钮与瞄准镜沿用现有深空钛蓝幽灵按钮、`lunar-parking-notice` 浮条与统一暗色磨砂视觉语言；不破坏既有的顶栏 6 图标、底栏旋转事件弧与双表盘布局。

---

## 2. 子系统 2A：100 m 悬停「人工指点选址 vs AI 避障」

### 2.1 状态流转与仿真接口

1. **模式开关**：
   - `LunarSimConfig` 新增可选字段 `readonly manualSitePick?: boolean`（默认 `false`，可在工程抽屉「运行与调参」预设，亦可飞行中在 100 m 首扫完成前通过 `simulation.setManualSitePick(enabled)` 热切换）。
2. **待选悬停闸门（`HOVER_SCAN`）**：
   - 激光 100 m 首扫结果抵达（`applyingFirst`）后，`updateLunarGuidance` 照常构建 `HazardMapGrid` 并由当前策略选出 AI 推荐靶点 `aiTarget`（保存在 `LunarGuidanceState.aiSelection` / `aiTarget`）。
   - 当 `manualSitePick === true` 且玩家尚未确认选址时：
     - `LunarSimulation` 将 `manualSitePhase = 'AWAITING'`，记录精确检查点时间 `hoverDecisionTimeS = state.t`，**自动暂停仿真**（`paused = true`）并将倍速切回 `1×`（退出 Auto-Warp），避免玩家看图分析时白白空耗悬停推进剂；
     - 在此状态下，`readyToTranslate` 保持 `false`（即使玩家手动按单步也只维持稳姿悬停），确保着陆器在收到人工指令前不自行侧移。
3. **纯确定性人工落点评估（`src/guidance/lunar/siteSelector.ts`）**：
   - 新增纯函数 `evaluateManualSite(map, x, y, nav, spec)`：
     - 复用 `hazardCellAt`、`evaluateFootpadLanding`（在 6 个偏航角 `[0°, 15°, ..., 75°]` 中择优）与燃料可达圆半径公式；
     - 返回 `ManualSiteAssessment`：`candidate: LunarCandidate`、`reachable: boolean`、`reachableRadiusM?: number`、`distanceM: number`、`inMap: boolean`、`flags: ('SAFE' | 'OUT_OF_REACH' | 'STEEP_SLOPE' | 'ROUGH_TERRAIN' | 'OCCLUDED' | 'NOZZLE_RISK' | 'PAD_SPREAD')[]`。
   - **真实物理后果**：允许玩家确认危险或超出燃料可达圈的坐标（UI 明确给出风险提示但不拦截确认），确认后 `confirmManualSite(x, y)` 注入目标并记录决策事件 `MANUAL_SITE_SELECTED`，随后恢复 `1×` 飞行；着陆器严格按此坐标规划三次多项式侧移并触地。为尊重玩家选点，若原策略支持 45 m 复扫，人工选址锁定后 45 m 复扫仅更新观测数据而不自动改点。
4. **同起跑点 AI 基准对照（`LunarManualSiteComparison`）**：
   - 玩家确认选址并进入终局（`SAFE_TOUCHDOWN` 或任意失败结果）时，`LunarSimulation` 从 `hoverDecisionTimeS` 处的精确物理快照同步快算一次 AI 选址基线（同地形、同 100 m 悬停状态、同剩余燃料，按当前策略的 `aiTarget` 跑完最后 ~45 s 下降，纯 JS 耗时 < 15 ms，完全确定性、无副作用）。
   - 生成 `LunarManualSiteComparison`：
     - `player` & `ai`：`target`、`outcome`、`finalTiltDeg`、`minNozzleClearanceM`、`peakLegStrokeCm`、`propellantRemainingKg`、`divertDistanceM`、`touchdownVerticalMps`、`siteSlopeDeg`、`siteMarginM`；
     - `aiPath` / `aiLandingPosition`：供 `HdaVisualizer` 在终局叠加青绿色 AI 对比轨迹/靶环；
     - `verdict`：`'PLAYER_WIN' | 'AI_WIN' | 'TIE'`（优先安全着陆判定；同为安全着陆时按倾角安全、喷管净空、剩余推进剂综合评分给出清晰对比，不强制打玄学分）。
   - 同步提供 `retryManualSite()`（回退至 `hoverDecisionTimeS` 并保持人工选址待选状态）和 `watchAiSite()`（回退至 `hoverDecisionTimeS`、关闭人工选址并从 AI 靶点自动演示）。

### 2.2 雷达画布与 3D 月面双向点选 UI

1. **避障监视小窗 & 工程抽屉雷达（`src/ui/lunarHazardDock.ts`）**：
   - 待选状态自动展开避障监视小窗（左侧）并高亮指示边框，鼠标移动时通过画布像素反算世界 `(x, y)`，实时在雷达底部状态条显示候选点坡度、粗糙度、危险裕度、预计增耗推进剂与安全评级；
   - 单击雷达画布放置金色预览十字准星（支持多次点击微调），确认前默认隐藏 AI 靶点以免剧透，提供「显示 AI 建议」复选框按需偷看；
   - 底部操作条提供：**「确认选址并下降」**（高亮主按钮）与**「改由 AI 选址」**按钮。
2. **3D 月面直接点选（`src/render/lunar/lunarSceneController.ts` + `hdaVisualizer.ts`）**：
   - `LunarSceneController.pickGroundPoint(clientX, clientY)` 使用 `THREE.Raycaster` 对主活动视口（支持 `FOLLOW` / `HEATMAP` / `SURFACE` / `ORBIT`）与月面网格求交，将 `anchor` 还原为 ENU `(x, y)`；
   - `HdaVisualizer` 新增金色**人工预览靶环**（带四足着陆脚印方向预览），与雷达画布点击双向实时同步；
   - 待选期间在顶部弹出轻量操作提示浮条（复用 `lunar-parking-notice` 样式），提示「100 m 激光扫描完成 · 点击雷达图或 3D 月面选定落点」并提供快捷切至 `3 热力俯瞰` 按钮。
3. **终局人机对比条（`src/ui/lunarHud.ts`）**：
   - 终局顶部结果卡片下方紧凑呈现双列人机指标对比（玩家选点 vs AI 选点），并新增**「重选此点」**与**「看 AI 演示」**快捷按钮。

---

## 3. 子系统 2B：30 m 末端「手动 6-DOF RCS 交会对接」

### 3.1 控制模型与真实 CW 力学接入

1. **独立控制模块（`src/control/lunarManualRcs.ts`，零 `physics/` 依赖）**：
   - 输入结构 `ManualDockingInput`：
     - 平移三轴（`-1 | 0 | 1`）：`forward`（靠近/远离）、`right`（光学画面右/左）、`up`（光学画面上/下）；
     - 姿态三轴（`-1 | 0 | 1`）：`pitch`、`yaw`、`roll`；
     - 模式开关：`fineMode: boolean`（精细脉冲档 `0.25×` vs 标准档 `1.0×`）、`sasEnabled: boolean`（默认开启：对无手动输入的旋转轴施加 `-Kd · ω` 阻尼，抑制手抖自旋）、`killRotation: boolean`（瞬时一键清零三轴角速度）。
   - **光学镜头所见即所得映射**（严格对齐 `lunarCameras.ts` 中 `aimDockingCamera` 与 `dockingProjection`：`右 = -y`、`上 = +z`、`深度 = +x`）：
     - `accel.x = -forward * aMag`（`W` 靠近减小 `x`，`S` 后退增大 `x`）；
     - `accel.y = -right * aMag`（`D` 使目标在光学靶镜向右移动，`A` 向左）；
     - `accel.z = +up * aMag`（`Q` 向上移动，`E` 向下移动）；
     - 推力档位：`aMag = fineMode ? 0.04 : 0.16` m/s²（≤ 自动上限 0.55 m/s²，手感沉稳不飘）；
     - 力矩档位：`tMag = fineMode ? 12 : 42` N·m（受 `CHANGE5_SPEC.ascender.rcs.maxTorqueNm = 220` 限幅）；SAS 阻尼增益 `Kd = 140`（`killRotation` 时 `Kd = 260`）。
2. **仿真接入（`src/sim/lunarRendezvous.ts` & `src/sim/lunarSimulation.ts`）**：
   - `LunarRendezvous` 状态补充只读交互元数据：
     - `manualControl?: boolean`、`fineMode?: boolean`、`sasEnabled?: boolean`、`manualTakenOver?: boolean`、`captureDiagnostics?: readonly string[]`（记录捕获失败时的精确超限项，如横向偏心/轴向速/横向速/姿角）；
   - 当 `manualControl === true` 且尚未进入抱爪机械锁紧（`!grip`）时：
     - `encounterStep` 跳过 `guideRendezvous`，直接调用 `computeManualRendezvousControl(input, relative.omega)` 输出 `(acceleration, torque)` 送入同一个 `integrateRendezvous(relative, acceleration, torque, dt)`——保留 100% 真实的 Hill/CW 科里奥利耦合、转动惯量与推进剂消耗；
     - 触及对接面 `relative.position.x <= 0` 时调用同一个 `captureVerdict`：达标即自动接管 21 s 三抱爪捕获/校正/锁紧与 626 mm 样品转移，超标则记录精确超限原因并触发 `CAPTURE_MISSED` / `RENDEZVOUS_COLLISION`。
   - 暴露 `setManualDocking(enabled: boolean)`、`setManualDockingInput(patch)` 与 `retryDockingFromHold()`：
     - 首次开启手动接管时，记录当前时间 `dockingTakeoverTimeS` 作为检查点（若在 30 m 之前，也可提供一键跳至 30 m 停泊点开始手操），强制 `timeScale = 1` 并退出 Auto-Warp；
     - 若交会未达标或玩家想重来，点击「退回接管点重试」直接 `rewindTo(dockingTakeoverTimeS)` 并保持手动接管状态。

### 3.2 光学对接瞄准镜主视口 HUD 与虚拟推力台

1. **主视口光学瞄准镜 HUD（`src/ui/lunarDockingHud.ts`）**：
   - 当交会阶段处于近程（`rangeM ≤ 120 m` 且 `!docked`）且主视口切至 `DOCKING_OPTICAL` 或已开启手动对接时激活：
     - **全屏光学瞄准镜画布（`pointer-events: none`，仅 `DOCKING_OPTICAL` 主视口下绘制十字靶标与速度矢量）**：复用 `dockingProjection` 精确对齐 3D 上升器位置，绘制中心十字标尺、**12 cm 捕获容差圆环**、上升器位置框、**相对漂移速度矢量指示器**（直指下一秒漂移方向，帮助抵消 CW 轨道耦合）；
     - **四项实时捕获包络灯**：横向偏心 `ΔYZ ≤ 12 cm`、闭合速度 `Vx ∈ [0.05, 0.25] m/s`、横向漂移 `Vyz ≤ 5 cm/s`、三轴姿角 `Δθ ≤ 3.5°`（逐项红/黄/绿实时变色，全绿即可进爪）；
     - **三轴姿角微调标尺**：显示 Pitch / Yaw / Roll 误差（°）与角速率（°/s）。
2. **紧凑对称虚拟推力台 + 无冲突键位**：
   - 右/左底侧紧贴控制栏上方放置紧凑透明推力台（仅手动模式展开；自动模式下仅在顶部通知栏/控制栏提供单颗「手动 RCS 对接 (`M`)」入口按钮，不遮挡默认观战视图）：
     - 左侧平移组：`W/S`（接近/远离）、`A/D`（左/右）、`Q/E`（上/下），支持鼠标按住持续喷气；
     - 右侧姿态组：`I/K`（俯仰）、`J/L`（偏航）、`U/O`（滚转）；
     - 中央模式条：`精细档 (C)`、`SAS 姿稳`、`消旋 (X)`、`交回自动 (M)`。
   - **键位隔离**：在 `lunarMission.ts` 中，当 `manualDockingActive === true` 时，`cameraInput.getContext` 仍允许鼠标拖动视角，但 `WASD / QE / IJKL / UO / X / C / M` 由手动 RCS 键盘状态机优先捕获（`keydown`/`keyup` 支持多轴同时按住，窗口失焦自动清空输入防卡键），彻底杜绝与视角快捷键冲突。

---

## 4. 分阶段实施与验收清单

| 阶段 | 范围 | 核心交付物 | 验收门禁 |
|---|---|---|---|
| **Phase 1（2A）：100 m 悬停人工选址 vs AI** | 选址评估 + 仿真闸门/AI 快算对照 + 雷达与 3D 双向点选 + 人机对比卡 | `core/lunar/types.ts` 扩展、`guidance/lunar/siteSelector.ts` (`evaluateManualSite`)、`guidance/lunar/hdaGuidance.ts`、`sim/lunarSimulation.ts`、`render/lunar/hdaVisualizer.ts`、`render/lunar/lunarSceneController.ts`、`ui/lunarHazardDock.ts`、`ui/lunarHud.ts`、`ui/lunarParamEditor.ts`、`lunarMission.ts` | 默认关闭下现有全部单测 0 回归；人工选安全点成功着陆且生成准确 AI 基准对比；人工选石块危险点真实触发倾覆/喷管碰触；回退重选与观摩 AI 演示正常工作 |
| **Phase 2（2B）：30 m 末端手动 6-DOF 交会对接** | 独立手动 RCS 控制器 + CW 力学接入 + 主视口瞄准镜 HUD + 键鼠双控 | `control/lunarManualRcs.ts`、`sim/lunarRendezvous.ts`、`sim/lunarSimulation.ts`、`ui/lunarDockingHud.ts`、`ui/lunarHud.ts` / `.css`、`lunarMission.ts` | `control/` 零 `physics/` 导入；6 轴平移与姿态方向与光学视角 100% 对齐；手动控入捕获包络成功触发 21 s 抱爪与 1,731 g 样品转移；超限真实触发 `CAPTURE_MISSED`/`RENDEZVOUS_COLLISION` 并展示具体超限项与重试入口；随时无缝切换自动制导 |
| **Phase 3：全量验证与实机 Chromium 交互 QA** | 类型/构建/测试 + 1440×900 真实浏览器点击与键盘操演 | 全量单测、架构边界扫描、Chromium 实机交互截图验证 | `pnpm typecheck`、`pnpm build`、`VITEST_MAX_WORKERS=3 pnpm test` 全绿；实机完成 2A 雷达选址对比全流程 + 2B 手动 6-DOF 对接全流程，0 控制台/页面报错 |

### 4.1 实测验收记录（已验收）

- **单测与构建**：`pnpm typecheck`、`pnpm build`、`git diff --check` 全绿；全量 `VITEST_MAX_WORKERS=3 pnpm test` 通过 **199 个默认测试文件 / 2,423 项测试**（29 项可选测试跳过，0 失败），架构单向依赖边界扫描 0 违规。
- **2A 实机交互验收（1440×900 Chromium）**：`CE4_HOVER_HDA` 在 `100.32 m` 激光首扫自动暂停并展开高亮雷达小窗；验证雷达点击与 3D 热力俯瞰点选双向同步、AI 建议显示/隐藏、确认下降后完成着陆并输出完整「人机选址对决」指标（玩家 `0.87° / 0.44 m / 68.68 kg` vs AI `0.68° / 0.48 m / 68.49 kg`），「重选此点」准确回退至 100 m 悬停待选。
- **2B 实机交互验收（1440×900 Chromium）**：`CE5_ORBITAL_RENDEZVOUS`「跳至 30 m 停泊点」精准落位 `30.00 m`；切入「手动 RCS 对接 (`M`)」自动进入全屏光学靶标 HUD、四项实时包络灯、三轴姿角与对称虚拟推力台；验证 `W/D/Q/E/I/K/C` 键盘与虚拟按钮 6-DOF 实时响应且无视角热键冲突；验证「退回接管点重试」与「交回自动 (`M`)」平滑重规划并完成 `DOCKING_COMPLETE`（接触速 `0.150 m/s`、偏差 `0.26 mm`、21 s 三抱爪锁紧、626 mm / 1,731 g 样品转移）；全程 0 控制台/页面报错。
- **实机复核微调**：区分 `manualContact` 与 `manualTakenOver`（中途交回自动完成对接不再标注“手动对接完成”，保留重试入口）；雷达图例增加 `word-break: keep-all` 防止字中折行；增强 3D 预览环在热力底图上的亮橙金双环对比度。
