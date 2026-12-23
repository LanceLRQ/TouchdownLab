# 嫦娥五号半弹道跳跃式再入（太空打水漂）与四子王旗回收设计方案

> **状态**：**已实施**（归属嫦娥五号 `CHANGE5` 第 5 个任务剖面 `CE5_SKIP_REENTRY`，并与 `CE5_FULL_MISSION` 终局一键接力）
> **编制日期**：2026-12-19
> **关联文档**：[21-change5-sample-return.md](./21-change5-sample-return.md)、[04-architecture.md](./04-architecture.md)、[13-starship-tower-catch.md](./13-starship-tower-catch.md)、[17-new-shepard-recovery.md](./17-new-shepard-recovery.md)

---

## 1. 目标与核心看点

在已完成的嫦娥五号环月降轨、吕姆克山采样、月面起飞与环月交会对接基础上，补齐采样返回任务的“最后一公里”——**近第二宇宙速度（~10.9–11.2 km/s）半弹道跳跃式再入（Semi-Ballistic Skip Reentry）与内蒙古四子王旗伞降回收**。

本模块延续项目“**核心不是动画，是闭环算法**”的原则，重点呈现五项高辨识度物理与控制现象：

1. **狭窄再入走廊（±0.25° 级）**：返回器从 5,000 km 轨返分离后切入 120 km 地球大气界面（EI），再入角稍浅即被大气弹飞进入高椭圆轨道（打漂逃逸），稍陡则过载与热流飙升超限。
2. **“太空打水漂”双峰能量耗散**：依靠质心偏置产生固定配平攻角与小升阻比（$L/D \approx 0.38$），仅通过 RCS 滚转调节**倾侧角 $\sigma$（Bank Angle）**，在约 60 km 处拉起跃出大气层至 100–130 km 开普勒滑行降温，速度跌至第一宇宙速度（≤ 7.9 km/s）以下后二次再入，飞越 **~6,500–6,800 km** 跨洲航程精准收敛至四子王旗。
3. **在线数值预测-校正制导（NPC）**：每周期前向积分剩余跃出段、大气层外开普勒弧与二次再入段，迭代求解倾侧角幅值 $|\sigma^*|$ 消除纵向航程误差，并以随速度收敛的横向走廊触发 **S 型倾侧角反转（Bank Reversal）** 消除横向误差。
4. **双黑障与跳跃 vs 直接再入对比**：完整建模高速对流 + 辐射驻点热流、防热大底动态碳化烧蚀、两次黑障静默与开普勒段恢复，支持一键切换「半弹道跳跃再入」与「直接弹道再入」直观对比 4.8 g 与 11+ g 的过载差距。
5. **实时「高度—时间」打水漂剖面画中画**：主画面默认常驻轻量高度-时间曲线小窗，实时绘制实际轨迹、NPC 在线预测虚线、黑障脉冲高亮带、谷底/跃出顶点/开伞点标注，并自动聚焦 `0–150 km` 再入窗口，让玩家一眼看懂“打水漂”全过程。

---

## 2. 地月渲染尺度分析与总体架构选型

### 2.1 为何不将地球与月球 1:1 放入同一 3D 世界

- **尺度差异**：地球半径 $R_\oplus = 6,378.1\text{ km}$，月球半径 $R_M = 1,737.4\text{ km}$，地月平均距离 $D \approx 384,400\text{ km}$，而返回器直径仅约 **1.26 m**。
- **WebGL 深度精度**：单坐标系同时渲染 1.26 m 返回器（`near ≤ 0.2 m`）与 38.4 万 km 外月球网格（`far > 4×10⁸ m`）会导致 `far/near > 2×10⁹`，引发严重 Z-fighting。
- **真实视张角**：在 5,000 km 轨返分离处，地球视张角约 **68°**，月球仅 **0.52°**（与地面看满月相当）；中间 ~112 h 月地转移段几乎全在空旷深空中滑行。

### 2.2 架构决策：地球资产复用 + 天穹远景月球 + 嫦娥五号域接力

采用**独立装配器 `src/skipReentryMission.ts` + 复用地球物理/渲染基础设施 + 嫦娥五号路由统一收口**的方案：

| 层级 | 复用现有模块（零破坏既有地球/月球单测） | 本任务新增模块 |
|---|---|---|
| **路由与大厅** | `src/app/viewState.ts`、`src/ui/lunarLobby.ts`、`src/ui/homeLobbyDomains.ts` | 在 `CHANGE5` 卡片下新增第 5 剖面 `CE5_SKIP_REENTRY`；`CE5_FULL_MISSION` 终局横幅提供「继续月地返回与再入 →」一键接力 |
| **核心常量与规格** | `src/core/constants.ts`（`EARTH`, `G0`）、`src/core/math.ts` | `src/core/reentry/types.ts`、`src/core/reentry/change5Returner.ts`（返回器规格、四子王旗站点、剖面配置） |
| **物理层** | `src/physics/frames.ts`（WGS-84 ECI/ECEF/ENU + 自转）、`src/physics/gravity.ts`（J2）、`src/physics/atmosphere.ts`（0–86 km US1976）、`src/physics/parachute.ts`（行星无关两级伞） | `src/physics/heating.ts` 扩展可选鼻锥半径 + `radiativeHeatFlux`（Tauber–Sutton）+ 黑障判据；`src/physics/reentryAtmosphere.ts` 提供 86–140 km 热层密度平滑表（不改动既有 `atmosphereAt`）；`src/physics/skipReentryDynamics.ts` |
| **制导与控制层** | 严格遵守 `docs/04-architecture.md`：**`guidance/` 与 `control/` 不得导入 `physics/`** | `src/guidance/skipEntryPredictor.ts`（独立 3-DOF 球面预报器）、`src/guidance/skipEntryGuidance.ts`（分段 NPC 倾侧角求根 + S 反转 + 直接再入对比模式）、`src/control/skipEntryRcs.ts`（倾侧滚转二阶追踪与速率限幅） |
| **仿真与 Worker** | `src/sim/autoWarp.ts`、`src/sim/alarmClock.ts`、`src/sim/exportRun.ts` | `src/sim/skipReentrySimulation.ts`（主循环、5000 km / 120 km 双起点、轨返伴飞状态、黑障与终局判定）、`src/sim/skipReentryMonteCarlo.ts` & Worker |
| **3D 渲染与声学** | `src/render/world.ts`（km 级解析地球球体 + Blue Marble + 云层）、`src/render/sky.ts`（散射天空与星点）、`src/render/reentryPlasma.ts`、`src/render/capsuleChute.ts`、`src/render/floatingOrigin.ts`、`src/render/postprocessing.ts`、`src/render/lunar/change5OrbiterModel.ts` | `src/render/reentry/change5ReturnerModel.ts`（钟形返回器 + 7 分区烧蚀大底 + 弹盖与伞系）、`src/render/reentry/skipReentryCameras.ts`、`src/render/reentry/skipReentryScene.ts`；扩展 `world.ts` 支持 `steppe_snow` 四子王旗草原地景、扩展 `sky.ts` 绘制真实月相远景月球；`src/audio/reentryAudio.ts` |
| **UI 与可视化** | `src/ui/broadcastUi.ts`、`src/ui/controlBar.ts`、`src/ui/alarmClockPopover.ts`、`src/ui/telemetryModal.ts` | `src/ui/skipProfileInset.ts`（**默认开启的高度—时间「打水漂」剖面画中画** + 星下点航迹/地月总览 Tab）、`src/ui/skipReentryHud.ts`、`src/ui/skipReentryCharts.ts`、`src/ui/skipReentryParamEditor.ts` |

---

## 3. 真实任务剖面与物理建模参数

依据 2020-12-17 嫦娥五号实飞公开数据及五院总体部/502 所/508 所相关公开论文，按项目可信度分级标注如下：

### 3.1 物理与气动参数表

| 参数 | 符号 | 设计取值 | 可信度 | 说明 |
|---|---|---:|---|---|
| 返回器再入总质量 | $m$ | **300 kg**（含 1.731 kg 月壤） | **[官方/估算]** | 公开报道 ~300 kg，CE-5T1 设计 ≤ 335 kg |
| 气动外形 | — | 大钝头倒锥钟形（迷你神舟） | **[官方]** | 约 1:2 线性缩比、体积约神舟返回舱 1/7–1/8 |
| 底部最大直径 / 高度 | $D / H$ | **1.26 m / 1.24 m** | **[估算]** | 参考迎风面积 $S_{\text{ref}} = \pi D^2/4 \approx 1.247\text{ m}^2$ |
| 驻点等效球头半径 | $R_n$ | **1.15 m** | **[近似]** | 大底球冠曲率半径，用于对流与辐射驻点热流计算 |
| 高超声速配平攻角 | $\alpha_{\text{trim}}$ | **19.0°** | **[估算]** | 质心径向偏置实现被动气动配平（Mach > 5 标称 18°–20°） |
| 高超声速配平升阻比 | $(L/D)_{\text{hyp}}$ | **0.38** | **[估算]** | 论文区间 0.30–0.45；Mach < 3 随跨/亚音速平滑衰减至 ~0.12 |
| 高超声速阻力系数 | $C_{D,\text{hyp}}$ | **1.30** | **[估算]** | 对应弹道系数 $B = m/(C_D S_{\text{ref}}) \approx 185\text{ kg/m}^2$，配平 $C_L \approx 0.494$ |
| RCS 滚转控制能力 | $\dot{\sigma}_{\max} / \ddot{\sigma}_{\max}$ | **20°/s / 15°/s²** | **[近似]** | 绕相对速度矢量滚转控制倾侧角 $\sigma$，推力延迟 0.04 s |
| 舱盖伞（视觉/辅助） | $S_{\text{cover}}$ | **1.0 m²** | **[官方]** | 10 km 弹开伞舱盖并防盖体干扰主伞 |
| 第一级：减速伞 | $S_{\text{drogue}} / C_D$ | **2.0 m² / 0.62**（10 km 开伞） | **[官方/近似]** | 充气 2.0 s，稳定亚/跨音速姿态并初减速 |
| 第二级：环帆主伞 | $S_{\text{main}} / C_D$ | **50.0 m² / 0.80**（5.0 km 切减速伞开主伞） | **[官方/近似]** | 充气 4.5 s，红白相间环帆伞；海平面终端稳态速 ~9.5 m/s，1,050 m 高原触地速 **~10.5–11.5 m/s（≤ 13 m/s）**，无反推发动机 |
| 目标着陆场 | `SIZIWANG_LZ` | **42.30°N, 111.30°E，海拔 1,050 m** | **[官方]** | 内蒙古乌兰察布四子王旗阿木古郎草原 |

### 3.2 标称轨道与双起点定义

- **起点模式 A：`SEPARATION_5000KM`（默认）**
  - 起点位于南大西洋上空海拔 **5,000 km**，由目标 EI 状态（120 km、$v_i = 10.88\text{ km/s}$、$\gamma_{\text{EI}} = -5.85^\circ$、航向对准四子王旗大圆航程 **~6,650 km**）沿无气动二体 + J2 轨道精确**反向积分至 $h = 5,000\text{ km}$** 确定（确定性闭式/RK4 求解，与 `entryInterfacePlacement.ts` 思路一致）。
  - 仿真 `T+00:00` 起始于轨返分离前 `15 s`（满足行星任务“开局 ≥ 15 s 保持 `1×` 观察窗”规范）：前 15 s 展现轨返组合体对日/对地巡航 → `T+00:15` 触发解锁分离与弹簧推开（$\Delta v_{\text{sep}} = 0.6\text{ m/s}$）→ `T+00:35` 轨道器点燃姿轨控发动机向侧上方实施规避机动（脱离碰撞包络，渐远消失于深空）→ 返回器沿双曲接近轨道滑行约 19 min（Auto-Warp 默认最高 `32×`，临近 EI 平滑降回 `1×`）并由 RCS 对准再入配平姿态。
- **起点模式 B：`ENTRY_120KM`（快捷切片）**
  - 直接从 `h = 120 km` 再入界面前 `15 s`（约 `h ≈ 138 km`）开始，保持 15 s `1×` 观察窗后切入大气，便于高频调试再入角偏差、对比跳跃与直接再入、或批量蒙特卡洛打靶。

### 3.3 飞行阶段状态机（`SkipReentryPhase`）

```text
ORBITER_SEPARATION (5,000 km 组合体巡航 → T+15 s 解锁分离 + 轨道器规避)
  └─> APPROACH_COAST (5,000 km → 120 km，RCS 调姿至再入配平姿态)
        └─> INITIAL_CAPTURE (120 km EI 切入 → 最低谷 ~60 km，一次峰值过载/热流/首黑障)
              └─> SKIP_EXIT (最低谷 → 跃出大气 h > 100 km，NPC 实时求 |σ*| 控制总航程)
                    └─> KEPLER_ARC (大气层外自由滑行，顶点 ~110–130 km，黑障恢复 + 降温 + 预滚转)
                          └─> SECOND_ENTRY (二次再入 100 km → 10 km，二次温和峰值 + NPC + S 反转收口)
                                └─> DROGUE_DESCENT (10 km 弹盖 + 2 m² 减速伞)
                                      └─> MAIN_CHUTE_DESCENT (5 km 切离减速伞 + 50 m² 红白环帆主伞)
                                            └─> TOUCHDOWN (四子王旗草原稳态着陆，v ≤ 13 m/s)
任何大气/滑行阶段超限 → FAILED (SKIP_ESCAPE 弹飞逃逸 / OVERLOAD_EXCEEDED 过载超限 > 10 g / THERMAL_EXCEEDED 热载荷超限 / HARD_LANDING 硬着陆)
```

> 当选择「直接弹道再入（`DIRECT_BALLISTIC`）」对比模式时，制导律跳过拉起跃出（全程保持下压或零升力大倾侧），由 `INITIAL_CAPTURE` 直接减速至 `DROGUE_DESCENT`，用于直观对比过载（~11–13 g vs ~4.8 g）与航程差距。

---

## 4. 核心物理扩展与 NPC 跳跃再入制导算法

### 4.1 物理层补强（严格零回归）

1. **86–140 km 热层密度平滑扩展（`src/physics/reentryAtmosphere.ts`）**：
   - `0–86 km` 直接委托现有 `atmosphereAt(h, densityScale)`，保证低空与地球域完全同源；
   - `86–140 km` 采用标准 MSISE-90 / US1976 标高插值节点表（86 / 95 / 105 / 115 / 125 / 140 km 对数密度样条，在 86 km 处 $C^0$ 与 `atmosphereAt` 精确对接），确保 100–120 km 切入与跃出阻力更贴合真实热层密度，同时完全不触碰地球域既有 `atmosphereAt` 与 `golden.test.ts`。
2. **对流 + 辐射驻点热流与黑障模型（`src/physics/heating.ts` 扩展）**：
   - `stagnationHeatFlux(density, airSpeed, noseRadius = 4.5)`：向后兼容新增可选曲率半径参数（返回器取 $R_n = 1.15\text{ m}$）；
   - `radiativeHeatFlux(density, airSpeed, noseRadius)`：采用 **Tauber–Sutton 经验关联式**（当 $v > 9,000\text{ m/s}$ 启动平滑增长，反映 11 km/s 激波层强热辐射，总驻点热流 $\dot{q}_{\text{total}} = \dot{q}_{\text{conv}} + \dot{q}_{\text{rad}}$）；
   - **等效大底烧蚀温度与累计热载荷**：一阶热平衡模型算表面温度 $T_w = (\dot{q}_{\text{total}} / (\varepsilon \sigma_{\text{SB}}))^{1/4}$（峰值可达 ~2,700–3,000 K），积分累计热负荷 $Q = \int \dot{q}_{\text{total}} dt$ 用于驱动大底碳化着色器与热超限判据；
   - **黑障判据（Radio Blackout）**：依据电离阈值（$\dot{q}_{\text{conv}} > 180\text{ kW/m}^2$ 且 $h \in [38\text{ km}, 92\text{ km}]$，$v > 3.5\text{ km/s}$）触发 `blackoutActive = true`，在第一次下潜（~85 → 58 → 82 km）和第二次再入（~75 → 42 km）自然产生**两次黑障**，跃出开普勒段自动恢复通信！
3. **3-DOF 质心 + 1-DOF 倾侧滚转/配平耦合动力学**：
   - 在 ECI 坐标系下 200 Hz RK4 积分地心位置 $\mathbf{r}$、速度 $\mathbf{v}$（含 WGS-84 J2 重力 + 地球自转风速修正后的空气相对速度 $\mathbf{v}_{\text{rel}}$、阻力 $\mathbf{D}$、受倾侧角 $\sigma$ 旋转的升力 $\mathbf{L}(\sigma)$，开伞后无缝切换至 `ParachuteSystem` 气动阻力与摆动阻尼）；
   - 姿态四元数 $\mathbf{q}$ 由当前相对气流坐标系、配平攻角 $\alpha_{\text{trim}}$ 与 RCS 闭环追踪的实际倾侧角 $\sigma(t)$ 精确合成（含配平微幅气动俯仰/偏航阻尼振荡与高空分离角速度积分），保证 3D 画面里返回器倒锥大底始终以 19° 攻角迎风滚转，动作真实且数值刚性极佳。

### 4.2 数值预测-校正制导律（NPC，`src/guidance/skipEntryGuidance.ts`）

严格遵循 `docs/04-architecture.md` 边界：**`skipEntryPredictor.ts` 内置独立预报模型，绝不导入 `src/physics/`**。

1. **前向数值预报器（`predictSkipTrajectory`）**：
   - 给定当前导航状态 $(\mathbf{r}, \mathbf{v}, t)$、候选倾侧角幅值 $|\sigma|$ 与当前符号 $s \in \{-1, +1\}$，以自适应步长 RK4（大气内 2 s、大气外开普勒段 10 s）快速前向积分至 `h = 10 km`（或判定弹飞逃逸/过载超限）；
   - **顺带输出一组稀疏预测路径点 `predictedProfile: { t, altitudeM, downrangeKm, speedMps }[]`**（约 60–90 个采样点），直接供给主画面的「高度—时间」画中画绘制实时 NPC 预测虚线！
2. **纵向倾侧角幅值求解（割线法 + 区间二分保底，1–2 Hz 外环）**：
   - 目标函数：$f(|\sigma|) = R_{\text{pred}}(|\sigma|) - R_{\text{target}}$（预测航程减去到四子王旗的大圆剩余距离，并扣除 10 km 伞降顺风飘移估算）；
   - **捕获安全包络**：在 `INITIAL_CAPTURE` 初期若预测 $|\sigma|=0$ 都会导致弹飞（远地点 > 300 km 或二次切入超距），优先切大倾侧 $|\sigma| \to 130^\circ\text{–}165^\circ$ 将飞行器压入大气；若预报峰值过载 > 6.5 g，将 $|\sigma|$ 上界收窄以保过载不超限；
   - **跃出段（`SKIP_EXIT`）与二次再入段（`SECOND_ENTRY`）**：在线迭代（≤ 8 次，单次预报耗时 < 0.4 ms）求解 $|\sigma^*| \in [10^\circ, 165^\circ]$ 使航程残差 $|f| < 1\text{ km}$；
   - **开普勒段（`KEPLER_ARC`）**：预报器持续运行并提前给出二次切入所需的预期倾侧角 $|\sigma_2^*|$，RCS 在大气层外提前滚转就位，避免二次入层瞬间大幅翻滚。
3. **横向航迹走廊与 S 型倾侧角反转（Bank Reversal）**：
   - 计算当前速度方位角与四子王旗目标方位角的夹角 $\Delta\psi$（横向偏角）；
   - 定义随速度平滑收窄的横向死区走廊 $\psi_{\text{dead}}(v) = 0.6^\circ + 3.2^\circ \cdot \text{clamp}((v - 1500)/9000, 0, 1)$；
   - 当 $s \cdot \Delta\psi > \psi_{\text{dead}}(v)$ 且距上次反转 ≥ 25 s 时翻转符号 $s \leftarrow -s$，RCS 以受限滚转角速度（20°/s）走最短路径（经过向上升力 $\sigma = 0^\circ$ 或向下视当前 $|\sigma|$ 就近）完成平稳 S 转弯。
4. **标称验收指标**：
   - 标称无扰动从 `5,000 km` 全程飞行：首次压低谷底 `57–63 km`、首次峰值过载 `4.2–5.5 g`、跃出最高点 `105–135 km`、二次峰值过载 `3.2–4.8 g`、总航程 `6,400–7,000 km`、10 km 开伞点距四子王旗圆误差 **< 3 km**、触地速度 **10–12 m/s**；
   - 扰动鲁棒性：$\Delta\gamma_{\text{EI}} \in [-0.20^\circ, +0.20^\circ]$、$L/D \pm 10\%$、大气密度 $\pm 15\%$ 下闭环着陆成功率 ≥ 95%，落地圆误差 < 10 km；
   - 边界失稳验证：$\Delta\gamma_{\text{EI}} = +0.8^\circ$（过浅）必然复现 `SKIP_ESCAPE` 弹飞逃逸；$\Delta\gamma_{\text{EI}} = -1.5^\circ$（过陡）或直接弹道再入必然复现高过载/热流告警。

---

## 5. 可视化、镜头与「高度—时间」打水漂 UI 设计

### 5.1 3D 场景与模型

1. **嫦娥五号返回器精细模型（`src/render/reentry/change5ReturnerModel.ts`）**：
   - 依据公开照片程序化构建钟形倒锥返回器（总三角面 < 8,000）：底部球冠防热大底 + 7 分区防热瓦接缝法线贴图 + 侧壁倒锥 + 顶部伞舱盖与回收天线；
   - **动态烧蚀碳化着色器**：复用 `reentryPlasma.ts` 的 `heatShieldEmission`，叠加基于累计热载荷 $Q$ 的渐进碳化权重，大底从初始深灰随两次再入逐渐烤成真实的焦黑碳化与斑驳烧蚀痕迹，迎风面实时发白炽橘红光；
   - **等离子体激波鞘套**：在迎风球冠前方包裹流线型紫橙高超声速激波辉光，随马赫数与热流脉动，出层进入开普勒段平滑熄灭、二次再入再度点亮；
   - **两器喷流**。轨道器按规避推力显示主机真空尾焰。返回器的四组滚转喷口按带符号的姿控指令选择喷气方向，滚转制动时可见反向点喷，伞舱盖分离后停止喷气。详见[轨道器场景](../src/render/reentry/skipReentryScene.ts)和[返回器模型](../src/render/reentry/change5ReturnerModel.ts)。
   - **两级伞系与分离伴飞**：复用 `createParachuteCluster`（10 km 弹开伞舱盖 + 2 m² 减速伞，5 km 切离并拉出 50 m² 红白相间环帆主伞）；5,000 km 分离段复用 `Change5OrbiterModel` 展示轨道器解锁退离并侧向点火规避。
2. **地球解析球 + 天穹远景月球 + 四子王旗草原地景**：
   - **高空地球与远景月球**：复用 `WorldScenery` 解析地球球体与 `SkyAtmosphere`，在 `sky.ts` 全屏着色器中新增 `uMoonDirection`、`uMoonAngularRadius` 与月相光照参数（程序化月海斑纹 + 晨昏线），在 5,000 km 轨返分离和开普勒跃出段可见深空中高挂的月球；同步动态放宽 `camera.far`（随高度平滑增至 `4×10⁷ m`）确保 5,000 km 处整颗蓝色地球完整入镜无裁剪；
   - **四子王旗着陆场（`steppe_snow` 地貌）**：在 `world.ts` 局部陆地色块中扩展内蒙古冬季草原地貌（枯黄草甸 + 斑驳薄雪纹理 + 远景低缓丘陵 + 着陆场中心标靶与夜间搜救信标/照明车光晕），**默认采用晴朗白昼/晨昏光照**（高空海陆与青藏高原清晰可辨），顶栏一键切换至**实飞 2020-12-17 01:59 凌晨雪夜**观赏划破夜空的火流星与探照灯。

### 5.2 主画面核心组件：实时「高度—时间」打水漂剖面画中画（`SkipProfileInset`）

为直观呈现“太空打水漂”的物理美感，在主画面右侧（与现有月球/小行星画中画位置风格统一、不遮挡返回器主体和底部广播条）常驻可折叠的**跳跃再入态势画中画（默认展开）**，包含三个轻量化切换页签，**默认选中第 1 页「高度—时间」**：

1. **页签 1：高度—时间剖面（默认，Altitude–Time）**
   - **双尺度自动聚焦**：
     - 提供 `再入聚焦 (0–150 km)`（默认，进入 `h < 200 km` 后自动锁定）与 `全程视图 (0–5,000 km)` 一键切换；在 5,000 km 接近段显示完整下滑弧并在右侧嵌入 150 km 预览框，临近 EI 时平滑过渡至 `0–150 km` 经典波形视图，彻底避免 5,000 km 纵轴把 60→120 km 的水漂弧压扁。
   - **同图多层信息**：
     - 水平参考线：`120 km 大气界面 (EI)`、`60 km 初次压低`、`10 km 开伞高度`；
     - **标称参考底影**（极淡虚线，便于对比扰动或直接弹道再入时的波形偏离）；
     - **NPC 实时预测虚线**（青色虚线，从当前位置延伸至四子王旗着陆，每次预测周期动态刷新）；
     - **已飞实测轨迹**（高对比高亮实线，**黑障期间自动叠加紫橙脉冲光带**，一眼看出“首黑障 → 出层恢复 → 二次黑障”）；
     - **实时极值与里程碑标牌**：自动在曲线对应拐点标注 `EI 120 km`、`谷底 60.2 km / 4.8 g`、`跃出顶点 118.4 km`、`10 km 主伞` 及当前高度/垂速游标。
2. **页签 2：星下点航迹 & 再入走廊（Ground Track / H–V）**
   - 轻量 equirectangular 地球底图上实时绘制从南大西洋 → 非洲/印度洋 → 青藏高原 → 四子王旗的 6,800 km 星下点曲线与 NPC 预测落点圆；下方切换按钮可看 `速度–高度` 再入走廊（红区：过载/烧蚀下边界；蓝区：弹飞上边界；实时轨迹穿行其间）。
3. **页签 3：地月返回总览（Cislunar Overview）**
   - 2D 地月双体轨道示意图，标示月球 200 km 轨 → TEI-1/2 → 112 h 月地转移弧 → 5,000 km 轨返分离点 → 地球再入，直观锚定当前所处的地月空间位置。

### 5.3 镜头系统、操作与 HUD 规范

- **5 种机位（完整继承月球两阶段镜头交互：平滑阻尼、0.35 s 过渡、拖拽/平移/双指捏合、键盘与 Xbox 手柄）**：
  1. `FOLLOW`（默认）：智能追焦返回器，5,000 km 自动拉远同框轨道器规避与蔚蓝地球，再入激波段自动微调构图展现拖尾火球，开伞后平滑拉高囊括 50 m² 环帆主伞；
  2. `PLASMA`（再入迎风特写）：锁定返回器大底侧前方，近距观赏 3,000°C 白炽大底、碳化烧蚀与激波鞘套；
  3. `ORBIT`（环绕地球全局）：高空可 360° 环视整颗地球弧面、远景月球与 6,800 km 跨洲三维跳跃光带轨迹；
  4. `CHUTE_CAM`（伞载俯视）：固定于顶部伞绳轴线向下俯瞰返回器摇摆与逐渐放大的内蒙古草原；
  5. `SURFACE`（四子王旗地面望远）：从四子王旗搜救点仰望夜空/晴空，看高速火球拖尾掠过、开伞减速直至落入草原。
- **倾侧角指示器 & 黑障状态反馈**：
  - 左下/遥测仪表新增紧凑**倾侧角罗盘（Bank Dial）**，实时显示当前 $\sigma$、指令 $\sigma^*$、升力分解矢量与横向 S 反转状态；
  - 黑障期间顶栏遥测状态条切换为 `黑障静默 · 机载惯导自主记录`（`BLACKOUT · ONBOARD INS`），不阻断玩家观察 3D 与曲线。
- **行星任务 UX 红线对齐**：
  - 手动倍速范围为 `0.25×` 至 **`64×`**；
  - Auto-Warp 自动加速：开局严格保持 **`≥ 15 s` 的 `1×` 观察窗**，在轨返分离、120 km EI、首次 60 km 谷底、跃出顶点、二次再入、10 km 开伞等闹钟节点前自动阶梯降回 `1×`；
  - 终局结果横幅**顶部停靠**，不遮挡落地的返回器；
  - 参数面板支持配置：**起点（5,000 km 轨返分离 / 120 km 再入界面）**、**再入方式（半弹道跳跃 / 直接弹道对比）**、**再入角偏差（±1.5°）**、**升阻比缩放（0.80–1.20）**、**大气密度扰动（±25%）**、**四子王旗风速**；支持多 Worker **蒙特卡洛落点打靶**与遥测 JSON/CSV 导出。

---

## 6. 分阶段实施计划与验收标准

沿用嫦娥五号一期“三阶段逐段提交 + 独立验证 + Chromium 实机 QA”节奏：

| 阶段 | 范围 | 核心交付物 | 验收标准 |
|---|---|---|---|
| **Phase 1：物理内核、NPC 制导与蒙特卡洛** | 纯计算层（无渲染/UI 依赖） | `core/reentry/*`、`physics/heating.ts` 扩展、`physics/reentryAtmosphere.ts`、`physics/skipReentryDynamics.ts`、`guidance/skipEntryPredictor.ts`、`guidance/skipEntryGuidance.ts`、`control/skipEntryRcs.ts`、`sim/skipReentrySimulation.ts`、`sim/skipReentryMonteCarlo*.ts` | 标称 5,000 km & 120 km 均精准着陆四子王旗（误差 < 3 km、谷底 ~60 km、跃出 > 105 km、峰值过载 < 5.5 g、触地 ≤ 13 m/s）；过浅弹飞/过陡超限/直接弹道对比复现；蒙特卡洛串并行逐位一致；地球 `golden.test.ts` 与月球全部现有单测 0 回归 |
| **Phase 2：3D 模型、四子王旗地景、远景月球与镜头声学** | 渲染层与音频层 | `render/reentry/change5ReturnerModel.ts`、`skipReentryCameras.ts`、`skipReentryScene.ts`、`world.ts` 草原扩展、`sky.ts` 月相远景扩展、`audio/reentryAudio.ts` | 5,000 km 轨返分离规避 + 远景月球可见、120→60→120 km 激波/碳化大底/两级伞渲染正常、四子王旗昼夜切换无接缝、5 机位阻尼/交互与资源 `dispose()` 单元测试全通过 |
| **Phase 3：广播 HUD、高度-时间画中画、路由集成与全流程 QA** | 交互 UI、路由装配与接力 | `ui/skipProfileInset.ts`（高度-时间/星下点/地月总览）、`skipReentryHud.ts`、`skipReentryCharts.ts`、`skipReentryParamEditor.ts`、`skipReentryMission.ts`、大厅 `CHANGE5` 第 5 剖面、`CE5_FULL_MISSION` 终局接力按钮 | `pnpm typecheck`、`pnpm build`、`VITEST_MAX_WORKERS=3 pnpm test` 全绿；Chromium（1440×900）实机跑通 5,000 km 分离 → 高度-时间水漂波形实时渲染 → 黑障 → 四子王旗开伞着陆、直接再入对比、蒙特卡洛与 `CE5_FULL_MISSION` 接力跳转，0 控制台报错 |

### 6.1 实测验收记录与广播 UI 统一（已验收）

- **标称与边界弹道实测**：
  - `SEPARATION_5000KM` 与 `ENTRY_120KM` 双起点均精准收敛至四子王旗：首次下潜谷底 **62.86 km**（**5.43 g**）、跃出最高点 **117.10 km**、二次峰值过载 **4.21 g**、总航程 **6,650.32 km**、距四子王旗目标误差 **332 m**、高原稳态触地速度 **11.36 m/s**（`SAFE_TOUCHDOWN`），两段黑障之间在开普勒跃出段正常恢复通信；
  - 走廊与对比验证：过浅再入（`+0.9°`）复现 `SKIP_ESCAPE`，过陡（`-1.6°`）复现 `OVERLOAD_EXCEEDED`（11.68 g），`DIRECT_BALLISTIC` 直接弹道模式无跃出且峰值达 **11.64 g**（验证跳跃式再入削峰约 53%）；
  - 128 次多 Worker 蒙特卡洛打靶：**100% 安全着陆**，CEP50 **0.59 km**、CEP90 **2.26 km**，串行与多 Worker 逐位一致。
- **广播级 UI 统一重构**：提炼共享组件 `src/ui/broadcastHeader.ts`、`src/ui/broadcastPlayback.ts`、`src/ui/broadcastEventArc.ts` 与 `src/ui/skipReentryInstruments.ts`，与月球 / 地球 / 天问二号保持 1:1 直播布局（顶栏 6 图标工具栏 + 底部旋转事件弧/大字时钟/双表盘/四列无边框遥测 + 左上可折叠「高度—时间」打水漂剖面画中画 + 默认收起的 `F` 飞行控制与 `G` 制导叠层），并补齐夜间探照灯照明与 50 m² 主伞顶部净空构图。
- **全量验证与实机 QA**：`pnpm typecheck`、`pnpm build` 与 `VITEST_MAX_WORKERS=3 pnpm test`（197 默认测试文件、2,389 项测试全绿，0 失败）；架构单向依赖检查 0 违规；真实 Chromium（`1440×900`）全流程交互与昼夜视觉验收通过，0 控制台/页面报错。

---

## 7. 公开资料与学术参考索引

1. 王勇、杨扬等，《嫦娥五号跳跃式再入制导、导航与控制技术》，《中国科学：技术科学》 / 空间控制领域专论。
2. 中国航天科技集团五院总体部、502 所、508 所公开报道与技术论文（《空间控制技术与应用》《航天返回与遥感》《力学与实践》：《浅析“嫦娥五号”回家之路》）。
3. 国家航天局（CNSA）2020-12-17 嫦娥五号任务公报（5,000 km 轨返分离 01:13、120 km 再入 01:33、10 km 开伞与 50 m² 主伞、四子王旗着陆 01:59、1,731 g 月壤样品）。
4. Tauber, M. E. & Sutton, K., *Stagnation-Point Radiative Heating Relations for Earth and Mars Entries*, Journal of Spacecraft and Rockets, 1991.
5. Lu, P., *Entry Guidance: A Unified Method*, Journal of Guidance, Control, and Dynamics, 2014（数值预测-校正倾侧角制导架构参考）。
