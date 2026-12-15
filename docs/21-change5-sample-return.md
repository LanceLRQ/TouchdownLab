# 21 · 嫦娥五号月球采样返回（着陆 · 采样 · 月面起飞 · 环月交会对接）技术规格与实施方案

> 状态：**已定稿（待分阶段实施）**  
> 分支：`feat/change5-sample-return`（基于 `feat/change4-lunar-hda`）  
> 适用范围：月球域（`LUNAR_LANDING`）第二款可驾驶/可仿真载具 `CHANGE5`（嫦娥五号着陆器+上升器组合体及轨返对接目标）。  
> 范围约定：首期完整实现**月球采样返回闭环（200 km 环月降轨 → 吕姆克山着陆避障 → 月面双采样与展旗 → 无塔架月面起飞入轨 → 环月远程导引与 21 s 抱爪交会对接 & 样品转移）**；月地转移与返回器 **11.2 km/s 半弹道跳跃式再入（太空打水漂）+ 四子王旗伞降** 留作二期独立扩展（见 §10）。

---

## 1. 任务定位与相对嫦娥四号的差异化目标

嫦娥四号（[docs/18](./18-change4-lunar-hda.md)–[20](./20-change4-orbital-descent-and-ui.md)）已建立完整的月面软着陆、光学粗避障 + 激光精避障（HDA）、四腿缓冲、100 km 环月降轨、多 PiP 与广播级 HUD 体系。嫦娥五号绝不能做成“换皮嫦娥四号”，必须突出中国首次地外天体采样返回任务的四大工程特色：

1. **重型组合体着陆与“发射台姿态”因果联动**：着上组合体环月分离质量约 **3,780 kg**（远重于嫦娥四号 ~2.73 t），同型 7500 N 变推力主发推重比更低、推进剂裕度更紧；更重要的是，**着陆器就是上升器的月面临时发射台**——着陆落点倾角（标称 ≤ 2°，起飞工程许可 ≤ 8°）直接决定后续月面起飞能否安全调平入轨。
2. **月面表钻结合双采样与独立织物国旗展示**：着陆后执行浓缩叙事流程（2 m 钻取采样 → 3.7 m 四自由度机械臂表取送样封装 1,731 g → 1 s 二级杆系国旗展开），同时明确提示真实月面工作约 48 小时并支持一键跳过直接进入起飞准备。
3. **无塔架月面倾斜起飞 + 自适应动力显式制导**：上升器搭载 **3000 N 固定推力主发**，依托着陆器顶部**导流锥**分流尾焰，完整复现《中国科学: 技术科学》2021 专刊的三阶段起飞制导（**垂直上升调平 → 姿态程序转弯 → 自适应动力显式制导射入 15×180 km 椭圆轨**），并支持玩家人为注入发射台倾角（0°–15°）与推力偏差（±5%）做闭环鲁棒性实验。
4. **月球轨道无人交会对接（LOR）与 21 秒 K 型三抱爪捕获**：上升器经 **4 次远程导引** 追上 200 km 环月等待轨上的轨返组合体，近程段按 **5 km → 1 km → 100 m → 30 m → 18 m** 停泊点执行微波/激光/光学敏感器接力与 LVLH 相对 6-DOF 精控逼近，最后触发 **21 秒 K 型三抱爪捕获（1 s 捕获 + 10 s 校正 + 10 s 锁紧）** 与 **626 mm 连杆棘爪样品容器转移**。

---

## 2. 权威工程参数与物理自洽核验

数据可信度沿用 [docs/README.md](./README.md) 约定：`[官方]`、`[论文]`、`[估算]`、`[近似]`。

### 2.1 着陆区与测控链路

| 参数 | 取值 | 来源与说明 |
| :--- | :--- | :--- |
| 着陆点名称 | 风暴洋北部 · 吕姆克山北（天船基地） | `[官方]` CNSA 命名 *Statio Tianchuan* |
| 着陆点坐标 | `43.058°N, 51.916°W` | `[官方]` LRO 与降落相机精定位结果 |
| 地形特征 | 年轻玄武岩月海平原（约 13–20 亿年），整体较平缓但散布次级撞击坑与碎石 | `[论文]` 对应新增预设 `MONS_RUMKER_MARE` |
| 测控通信 | **月球正面直连地球深空测控网**（喀什 / 佳木斯 / 阿根廷站） | `[官方]` 无需鹊桥中继；双向时延 RTT ≈ `2.56 s`（单程 `~1.28 s`），X 频段直连 |
| 着陆平台实测倾角 | ~2°（工程允许月面起飞上限约 8°–10°） | `[论文]` 模拟器设 `padTiltLimitDeg = 8°`（软告警 `6°`） |

### 2.2 着上组合体（Lander + Ascender Stack）下降参数

| 参数 | 取值 | 来源与说明 |
| :--- | :--- | :--- |
| 整器发射质量 | ~8,200 kg（四器宝塔构型，$\Phi 4.414\text{ m} \times 7.155\text{ m}$） | `[官方]` 仅用于载具规格展示 |
| 轨返/着上分离轨道 | **200 km × 200 km** 环月圆轨道 | `[官方]` 轨返组合体留守此轨道等待对接 |
| 降轨目标椭圆轨道 | **15 km × 200 km**（两次降轨控制，模拟中以远月点降轨点火 + 停泊期提示表达） | `[官方]` / `[论文]` |
| 着上组合体分离湿重 | **3,780 kg**（干重含满载上升器 **1,780 kg** + 下降推进剂 **2,000 kg**） | `[论文]` 《嫦娥五号探测器 GNC 系统设计》记 3,735–3,780 kg，下降消耗近 2 t |
| 着陆器主发动机 | **7500 N 变推力发动机**（1,500–7,500 N 连续节流，$I_{sp} = 310\text{ s}$，延迟 `0.08 s`） | `[官方]` 与嫦娥三/四号同型 |
| 姿控系统（着上下降段） | 150 N / 10 N 推力器组，等效三轴最大力矩 `780 N·m`，$I_{sp} = 290\text{ s}$ | `[近似]` 相对嫦娥四号（650 N·m）按更大转动惯量等比放大 |
| 几何与触地参数 | 机身包络 `2.4 × 2.4 × 3.2 m`（含上升器），着陆垫分布半径 `2.25 m`，四腿缓冲行程 `0.28 m`，主喷管离地净空 `0.62 m` | `[估算]` 依据公开展品与宝塔构型比例 |
| 动力下降初始推重比 | $7500 / (3780 \times 1.622) \approx 1.22$（嫦娥四号约 `1.69`） | 物理核算：主减速段持续更长（~900 s），与真实嫦娥五号动力下降约 15 分钟一致 |

### 2.3 上升器（Ascender）月面起飞与入轨参数

| 参数 | 取值 | 来源与说明 |
| :--- | :--- | :--- |
| 上升器构型 | 八棱柱箱板结构 + 两翼太阳翼 + 顶部样品密封接口 + 底部 3000 N 喷管 | `[官方]` |
| 起飞质量分配 | 起飞湿重 **760 kg** = 干重 **360 kg**（含 1.731 kg 月壤样品）+ 起飞推进剂 **400 kg** | `[估算]` 综合多篇文献（干重 300–400 kg、推进剂近 400 kg）并满足 Tsiolkovsky 严格自洽 |
| 上升器主发动机 | **3000 N 固定推力发动机**，$I_{sp} = 312\text{ s}$（$v_e \approx 3,060\text{ m/s}$），点火建立延迟 `0.06 s` | `[官方]` / `[论文]` 航天科技六院公开比冲 312 s |
| 上升器姿控 | 20 台 10 N / 150 N 推力器组，等效三轴最大力矩 `220 N·m`，$I_{sp} = 290\text{ s}$ | `[近似]` |
| 标称工作时长与耗剂 | 主发工作约 **360 s（6 min）**，主发耗剂 $\dot m \cdot t = (3000 / 3060) \times 360 \approx 353\text{ kg}$，加姿控耗剂 ~15–25 kg，剩余推进剂留作远距离导引 | **物理严格自洽**：$\Delta v = 3060 \ln(760 / 387) \approx 2,065\text{ m/s}$，扣除 ~200–280 m/s 重力与转向损耗后，刚好射入 **15 km × 180 km** 环月椭圆轨道（近月点标称速度 ~1,715 m/s） |
| 目标入轨参数 | 近月点 **$15\text{ km} \pm 1.5\text{ km}$**，远月点 **$180\text{ km} \pm 8\text{ km}$**，轨道面倾角误差 **$\le 0.35^\circ$** | `[论文]` 对应 `ASCENT_INSERTION_OK` 验收判据 |

### 2.4 轨返组合体（Orbiter + Returner）与环月交会对接参数

| 参数 | 取值 | 来源与说明 |
| :--- | :--- | :--- |
| 目标轨道 | **200 km × 200 km** 环月圆轨道（轨道速度 ~1,588 m/s，周期 ~127.6 min） | `[官方]` |
| 远程导引策略 | 上升器自 15×180 km 经 **4 次远程导引变轨** 逐步抬高近/远月点并调相，进入轨返前方 **50 km**、上方 **10 km** 交班点 | `[官方]` / `[论文]` |
| 近程停泊与敏感器接力 | `5 km`（微波雷达）→ `1 km`（微波 + 激光雷达）→ `100 m`（激光 + 光学敏感器）→ `30 m`（光学精测对准）→ `18 m`（捕获准备）→ `0 m`（接触捕获） | `[官方]` / `[论文]` |
| 抱爪对接机构 | 轨返组合体前端 **3 组 120° 均布 K 型抱爪**，握持上升器 3 根对接连杆 | `[官方]` |
| 21 秒对接序列 | **1 s 捕获**（抱爪闭合握杆）→ **10 s 校正**（消除相对偏角与偏心）→ **10 s 锁紧**（刚性压紧） | `[官方]` |
| 对接容差门槛 | 接触时横向偏移 $\le 0.12\text{ m}$，轴向相对速度 `0.05–0.25 m/s`，横向速度 $\le 0.05\text{ m/s}$，三轴姿角偏差 $\le 3.5^\circ$ | `[估算]` 决定 `CAPTURE_SUCCESS` 或 `CAPTURE_MISSED` / `RENDEZVOUS_COLLISION` |
| 样品转移机构 | 连杆棘爪式转移机构，轴向行程 **626 mm**，将密封样品罐由上升器推入返回器内 | `[官方]` |

---

## 3. 任务剖面与全状态机设计

沿用嫦娥四号“**完整流程 + 关键节点直达切片**”设计，共定义 **4 个嫦娥五号任务剖面**（均纳入 `LunarProfileId` 联合类型，与既有 4 个 `CE4_*` 剖面共存）：

| 剖面 ID | 中文名 / 英文名 | 起始状态 | 涵盖阶段 | 核心玩法焦点 |
| :--- | :--- | :--- | :--- | :--- |
| `CE5_FULL_MISSION` | 200 km 全流程采样返回 / 200 km Full Sample Return | 200 km 圆轨 | 降轨 → 15 km 动力下降 & HDA → 浓缩双采样/展旗 → 月面起飞 15×180 km → 4 次远程导引 → 近程交会 & 21 s 抱爪对接 + 样品转移 | 端到端完整体验，“落点倾角 → 起飞调平 → 入轨精度 → 交会对接”全链路串联 |
| `CE5_LUNAR_DESCENT` | 200 km 吕姆克山着陆 / 200 km Mons Rümker Landing | 200 km 圆轨 | 200 km 降轨 → 15×200 km 滑行 → 15 km 主减速 → 2 km 光学粗避障 → 100 m 激光精避障 → 四腿软着陆 | 重型 3.78 t 降落、风暴洋地形避障、4 策略对比、考核**着陆平台起飞倾角许可（≤ 8°）** |
| `CE5_SURFACE_ASCENT` | 月面起飞与入轨 / Lunar Surface Ascent | 吕姆克山月面（着陆器顶） | 起飞前解锁对准 → 垂直上升调平 → 姿态程序转弯 → 自适应显式制导射入 15×180 km | 玩家可调**发射台倾角（0°–15°）、主发推力偏差（±5%）、制导模式（显式闭环 vs 开环程序）** |
| `CE5_ORBITAL_RENDEZVOUS` | 环月交会对接 · 抱爪捕获 / Lunar Orbit Rendezvous | 200 km 环月轨道 `5 km` 或 `100 m` 进近点（参数可选） | 近程停泊（5 km → 1 km → 100 m → 30 m → 18 m）→ 最终逼近 → 21 s 三抱爪捕获 → 626 mm 样品转移 | LVLH 相对 6-DOF 控制、敏感器接力、光学十字靶标 PiP、三抱爪捕获特写与对接容差考验 |

### 3.1 扩展阶段枚举（`LunarPhase`）

在保留全部既有 `CE4` 阶段的前提下，为 `CHANGE5` 追加以下阶段（`CE4` 永远不会进入这些阶段，零影响既有状态机与测试）：

```text
[着陆段 · 复用]
ORBIT_COAST (200 km) → DEORBIT_BURN → TRANSFER_COAST (15×200 km + 停泊期提示)
→ MAIN_BRAKING → PITCH_UP → COARSE_AVOIDANCE → APPROACH_DESCENT
→ HOVER_SCAN → AVOIDANCE_TRANSLATE → SLOW_DESCENT → FREE_FALL_TOUCHDOWN → TOUCHDOWN

[月面作业段 · 新增]
→ SURFACE_SAMPLING (钻取 10 s → 表取送样 14 s → 国旗 1 s 展开 + 5 s 封装对准；支持一键跳过)

[月面起飞段 · 新增]
→ ASCENT_PREFLIGHT (3 s 解锁压紧释放 + 惯导倾角标定)
→ ASCENT_VERTICAL (0–15 s，3000 N 点火、导流锥排焰、强力调平至铅垂线)
→ ASCENT_PITCH_TURN (15–45 s，大角度俯仰/偏航切入目标轨道面)
→ ASCENT_ORBIT_INSERT (45–~360 s，自适应显式制导加速至 15×180 km 关机)
→ ASCENT_COAST (入轨验证与太阳翼/状态稳定)

[环月交会对接段 · 新增]
→ LOR_FAR_PHASING (4 次远程导引变轨，轨道示意图 PiP 展示双星追赶至 50 km/10 km 交班点)
→ LOR_APPROACH (5 km → 1 km → 100 m → 30 m → 18 m 多停泊点 LVLH 相对逼近)
→ LOR_FINAL_CAPTURE (18 m → 0 m 精控对准)
→ LOR_CLAW_LOCK (21 s 序列：1 s 捕获 → 10 s 校正 → 10 s 锁紧)
→ LOR_SAMPLE_TRANSFER (626 mm 样品容器转移至返回器 + 上升器解锁撤离)
→ MISSION_COMPLETE / FAILED
```

### 3.2 扩展结局判据（`LunarOutcome`）

保留既有 5 种着陆结局，新增采样返回专属结局：
- `PAD_TILT_EXCEEDED`：着陆器虽未倾翻（8° < 倾角 ≤ 12°），但超过月面起飞安全倾角红线（全流程中阻止自动起飞或强制告警；在 `CE5_SURFACE_ASCENT` 切片中仍允许用户尝试极限强行调平起飞！）。
- `ASCENT_INSERTION_OK` / `ASCENT_INSERTION_FAILED`：月面起飞切片结局，按近月点、远月点与轨道面倾角误差判定。
- `DOCKING_COMPLETE` / `CAPTURE_MISSED` / `RENDEZVOUS_COLLISION`：交会对接及全流程最终结局。

---

## 4. 核心算法与物理建模规格

严格遵守 [docs/04-architecture.md](./04-architecture.md) 依赖铁律：
- `src/guidance/lunar/*` **禁止** import `src/physics/*`；
- `src/render/lunar/*` 与 `src/audio/*` **禁止** import `src/physics/*`、`src/guidance/*`、`src/sim/*`；
- 所有数值积分、制导、噪声均使用确定性 PRNG（零 `Math.random()`、零墙钟依赖），保证纯 Node Vitest 比特级可复现。

### 4.1 月球多载具参数化抽象（`LunarVehicleSpec`）

新增 `src/core/lunar/lunarVehicles.ts` 与 `src/vehicle/change5.ts`，把当前 [lunarConstants.ts](file:///Volumes/Data/github/playground/landing-simulate/src/core/lunar/lunarConstants.ts) 中的飞行器、轨道、推进、链路常量收口为只读 `LunarVehicleSpec` 对象：
- `CHANGE4_SPEC`：数值与现有常量**逐位一致**，确保所有 `CE4_*` 既有单测与遥测零漂移。
- `CHANGE5_SPEC`：填入 §2.2–§2.4 参数，同时附带 `commMode: 'QUEQIAO_RELAY' | 'DIRECT_DSN'` 字段以驱动顶部测控链路芯片（嫦娥四号走 `lunarRelay.ts` 鹊桥中继；嫦娥五号走深空测控直连计算函数 `computeDirectDsnLink()`）。

### 4.2 风暴洋地形预设（`MONS_RUMKER_MARE`）

在 [lunarTerrain.ts](file:///Volumes/Data/github/playground/landing-simulate/src/core/lunar/lunarTerrain.ts) 新增 `MONS_RUMKER_MARE`：
- 宏观地形：较低频平坦玄武岩月海起伏（基础坡度 1.5°–3.5°），模拟风暴洋年轻熔岩平原。
- 中微观障碍：较浅的次级撞击坑集群与低矮尖锐月海角砾石（高度 0.25–0.9 m），着陆 HDA 算法重点考验在看似平坦的区域里规避小坑缘与碎石、同时寻找**倾角最小（< 4°）的发射台平地**。
- 可选扩展：在 `CE5_LUNAR_DESCENT` 中为 4 种 HDA 策略的评分项呈现“预计起飞平台倾角”指标，直观体现着陆与起飞的联动。

### 4.3 月面起飞 6-DOF 动力学与自适应显式制导

新增两个严格解耦的模块：

1. **动力学层 `src/physics/lunar/ascentDynamics.ts`**：
   - 在月心惯性/月固球面坐标系下运行 200 Hz RK4 / 半隐式刚体积分（与 `lunarDynamics.ts` 共用 `moonGravity`、`moonSphericalAltitudeM`、`moonRadialUp`）。
   - 初始状态直接继承着陆器的位置、姿态四元数（包含着陆地形倾角）或切片配置中的用户自定义倾角 `padTiltDeg`（0°–15°）与发射方位角 `launchAzimuthDeg`。
   - 物理特征：
     - **固定推力 3000 N**（不可深度节流，支持用户注入 `thrustBiasPct` ∈ `[-5%, +5%]`）；
     - 质量实时递减（$760\text{ kg} \to \sim 387\text{ kg}$），惯量张量随质量线性缩放；
     - 姿控 220 N·m PD 闭环 + 推进剂同步消耗；
     - 羽流导流锥近地扰动模型（高度 `< 8 m` 时产生与发射台倾角成正比的微小横推/倾覆扰动力矩，迫使垂直上升段姿控真实做功）。
2. **制导层 `src/guidance/lunar/lunarAscentGuidance.ts`**：
   - **制导策略选项**（可供玩家在工程抽屉/参数面板对比）：
     - `EXPLICIT_ADAPTIVE`（默认，真实嫦娥五号方案）：
       - **0–15 s（垂直上升调平）**：目标推力轴锁定当地铅垂 `localUp`，强力消除着陆平台初始倾角，确保安全脱离着陆器与羽流区。
       - **15–45 s（姿态程序转弯）**：平滑俯仰倾转至目标射向角，建立正向切向速度并抑制面外漂移。
       - **45 s–关机（自适应动力显式制导）**：基于实时导航加速度在线辨识当前有效加速度 $a_T = F/m$ 与耗尽时间 $\tau = v_e / a_T$，每周期迭代求解剩余飞行时间 $t_{go}$ 与线性切线推力方向指令 $\mathbf{u}(t) = \text{normalize}(\mathbf{A} + \mathbf{B} t)$，使得关机时刻径向高度 $r = R_M + 15\text{ km}$、径向速度 $v_r = 0$、切向速度 $v_\theta = v_{p,15\times 180}$（~1,715 m/s）、面外位置与速度归零；当满足轨道能量/近月点速度截止判据时精准关机（并像 `DEORBIT_BURN` 一样在单个 5 ms 步内做二分精确定时关机）。
     - `OPEN_LOOP_PITCH`（对照基准）：固定名义俯仰时间表 + 定时关机。当用户注入 `padTiltDeg = 10°` 或 `thrustBiasPct = -4%` 时，可直观看到开环程序入轨高度大幅偏离甚至坠毁，而自适应显式制导依然精准射入 `15×180 km` 轨道！

### 4.4 环月交会对接（LOR）动力学与抱爪捕获

新增两个严格解耦的模块：

1. **动力学层 `src/physics/lunar/rendezvousDynamics.ts`**：
   - **远程导引段（`LOR_FAR_PHASING`）**：在月心轨道坐标系内同步传播**上升器**与**200 km 轨返组合体**两颗星的二体轨道，按真实工程节奏执行 4 次有限推力脉冲变轨（霍曼抬高 + 调相 + 圆化 + 轨道面微调），在压缩时间线（支持 64× 自动加速，附真实约 54 小时远程导引耗时提示）中抵达轨返前方 50 km、上方 10 km 交班点。
   - **近程自主段（`LOR_APPROACH` → `LOR_CLAW_LOCK`）**：切换至以轨返组合体为原点的 **LVLH 相对坐标系（Clohessy-Wiltshire / Hill 方程 + 6-DOF 相对姿态动力学）**，以 200 Hz 积分上升器相对位置 $\boldsymbol{\rho} = (x_{\text{along}}, y_{\text{cross}}, z_{\text{radial}})$、相对速度 $\dot{\boldsymbol{\rho}}$ 与相对四元数 $\mathbf{q}_{\text{rel}}$；真实包含科里奥利力与轨道潮汐重力梯度项（$n = \sqrt{\mu_M / r_0^3} \approx 8.21 \times 10^{-4}\text{ rad/s}$）。
   - **敏感器接力模型**：按距离分段切换测量源与确定性噪声水平（`> 1 km` 微波雷达 → `100 m–1 km` 激光雷达 → `< 100 m` 光学成像敏感器三点合作靶标），输出到 HUD 遥测与决策日志。
2. **制导层 `src/guidance/lunar/rendezvousGuidance.ts`**：
   - 停泊点状态机：`5 km` → `1 km` → `100 m`（悬停检视 10 s）→ `30 m`（光学对准 10 s）→ `18 m`（捕获前最后确认 8 s）→ `0 m`（沿对接走廊以 `0.15 m/s` 恒速平滑逼近）。
   - 使用 CW 相对速度前馈 + 滑模/PD 走廊约束控制器，确保上升器严格位于光学视场安全走廊锥内；并支持玩家注入初始相对偏差（横向偏移、滚转偏角）观察闭环纠偏。
   - **21 秒 K 型三抱爪状态机**：接触平面触发容差检验 → 合格则锁定刚体相对运动并驱动 `clawProgress`（0–1 s 抱爪闭合、1–11 s 姿态回正拉齐、11–21 s 锁紧到位）→ 进入 `LOR_SAMPLE_TRANSFER` 驱动 `transferProgress`（0 → 626 mm 样品容器转移）→ 完成！

---

## 5. 程序化 3D 建模、镜头与视听方案

按已确认决策（A2），延续 [change4Model.ts](file:///Volumes/Data/github/playground/landing-simulate/src/render/lunar/change4Model.ts) 的纯 Three.js 程序化建模 + 定制 PBR 贴图路线（轻量、零外部 GLB 体积膨胀、关节动画可控）。

### 5.1 嫦娥五号着上组合体（`src/render/lunar/change5StackModel.ts`）

拆分为两个独立可分离的 `THREE.Group` 子树，共享并扩展 [change4Textures.ts](file:///Volumes/Data/github/playground/landing-simulate/src/render/lunar/change4Textures.ts) 的金箔法线、太阳电池阵与国旗贴图：

- **着陆器段（`landerGroup`）**：
  - 宽体金色多层隔热组件（MLI）主体 + 底部 7500 N 主发动机喷管 + 四套带主支柱/副撑杆的缓冲着陆腿（复用 `bindLeg` 压缩联动机制）。
  - **顶部金属导流锥**：位于上升器正下方的锥形耐烧蚀排气导流结构，起飞分离后清晰裸露可见。
  - **钻取采样装置**：着陆器一侧竖直导轨 + 可伸缩旋转钻杆，在 `SURFACE_SAMPLING` 阶段钻入月表并扬起细微钻屑。
  - **4-DOF 表取机械臂**：肩/大臂/肘/小臂/铲挖采样头 4 关节联动，演示“月面铲土 → 抬升对准上升器顶部入口 → 投递封装”。
  - **独立国旗展示机构**：侧壁二级折杆 + 织物国旗（比例 `2.0 : 0.9`），在采样结束时 1 秒动态弹出展开。
- **上升器段（`ascenderGroup`）**：
  - 顶置八棱柱金/银热控构型 + 两翼太阳翼 + 顶部光学合作靶标与 3 根 120° 对接连杆 + 顶部样品密封舱口 + 底部 3000 N 喷管 + 20 组姿控喷口位姿。
  - **起飞分离**：在 `ASCENT_VERTICAL` 瞬间由着陆器子节点解绑为独立世界变换，着陆器原地保留在吕姆克山月面（镜头可回望！）。

### 5.2 轨返组合体（`src/render/lunar/change5OrbiterModel.ts`）

仅在环月轨道交会段显示（低轨/月面段隐藏，避免无谓绘制）：
- **轨道器**：银白色隔热圆筒体 + 过渡锥段 + 两侧大展弦比双翼太阳帆板 + 前端支撑对接舱。
- **K 型三抱爪机构**：前端 120° 均布 3 组可动画开合的金属双臂抱爪，随 `clawProgress` 实时呈现张开待命 → 1 s 闭合握杆 → 10 s 拉紧对正 → 10 s 锁死。
- **钟形返回器与样品转移推杆**：轨道器后端/对接舱轴线可见经典倒伞/钟形防热大底返回器；在 `LOR_SAMPLE_TRANSFER` 阶段，舱门打开、连杆棘爪将银金色密封样品罐沿 626 mm 行程平滑送入返回器内。

### 5.3 专属特效、镜头与音频

- **导流锥四向羽流分流**：复用并扩展 [lunarPlume.ts](file:///Volumes/Data/github/playground/landing-simulate/src/render/lunar/lunarPlume.ts)，当上升器距着陆器 `< 12 m` 且 3000 N 主发开机时，在导流锥处叠加四向水平喷射羽流与月面二次扬尘粒子。
- **新增相机视角与 PiP**：
  - 保留既有 `FOLLOW / LANDER_CAM / SURFACE / HEATMAP / ORBIT`。
  - 起飞阶段自动启用 **着陆器回望视角（`PAD_LOOKBACK`）**（既可切主视口也可作为画中画 PiP，还原嫦娥五号着陆器全景相机拍下上升器喷火升空的经典画面）。
  - 交会对接阶段画中画 PiP 自动切为 **交会光学靶标相机（`DOCKING_OPTICAL`）**：在真实渲染画中画上叠加精密光学十字分划、三点靶心误差圈、相对距离/速度与三抱爪状态指示灯；轨道示意图 PiP 同步切换为 **双星轨道追赶图**（200 km 蓝轨轨返 + 15×180 km 橙轨上升器 + 4 次变轨点标注）。
- **结构传声扩展（[lunarAudio.ts](file:///Volumes/Data/github/playground/landing-simulate/src/audio/lunarAudio.ts)）**：
  - 新增 3000 N 上升器主发高频壳体共振频段（相对 7500 N 更清脆紧绷）；
  - 新增压紧释放机构解锁爆栓瞬态、钻取低频机械振颤、以及 K 型三抱爪“捕获咔哒 → 校正伺服 → 锁紧闷响”三段程序化机械音效。

---

## 6. UI / HUD、大厅接入与交互规范

1. **主页大厅接入**：
   - 将 [homeLobbyDomains.ts](file:///Volumes/Data/github/playground/landing-simulate/src/ui/homeLobbyDomains.ts#L140-L155) 中已有的 `CHANGE5` 卡片从 `PLANNED` 升级为正式可启动载具，配置 4 个剖面入口与专属扁平工程插画 [change5.svg](file:///Volumes/Data/github/playground/landing-simulate/src/assets/vehicles/change5.svg)。
   - 保持 `LUNAR_LANDING` 域双载具并列选择（嫦娥四号 / 嫦娥五号），URL hash 路由（`src/app/viewState.ts`）识别全部 `CE5_*` 剖面。
2. **严格遵守项目既有行星 UX 规范**：
   - 时间倍率上限 **`64×`**（绝不出现 128×/256×）；
   - Auto-Warp 起始处包含 **`T+00:00` 起始节点 + 开场 ≥ 15 s `1×` 观察保护**；
   - 全部 3D 视口支持鼠标拖拽旋转与滚轮缩放；
   - 结局横幅**固定顶部**（不遮挡探测器/抱爪特写）；
   - 压缩等待段（15×200 km 停泊期、48 h 月面采样、54 h 远程导引）均弹出简洁的**真实任务耗时告知条**，并保留“跳过”交互。
3. **顶部链路芯片与仪表自适应**：
   - 嫦娥四号继续显示 `鹊桥 L2 · RTT 2.97 s`；
   - 嫦娥五号自动切换为 `深空网直连 · 喀什/佳木斯 · RTT 2.56 s`（着陆/采样/起飞阶段）与 `轨返微波/光学锁定`（交会阶段）；
   - 工程抽屉按当前阶段动态展示关联读数：着陆段保留 HDA 热力图与 4 策略对比；起飞段切换为**发射台倾角 / 显式制导 $t_{go}$ / 瞬时近远月点**；交会段切换为**相对位置 $\boldsymbol{\rho}$ / 接近率 / 抱爪 21 s 进度条**。

---

## 7. 文件目录规划（增量变更清单）

遵循现有模块组织，所有新增代码与单测就近落位：

```text
src/
├── assets/vehicles/change5.svg                  # 大厅嫦娥五号载具图标
├── core/lunar/
│   ├── lunarVehicles.ts                         # LunarVehicleSpec (CHANGE4 / CHANGE5)
│   ├── lunarRelay.ts                            # 扩展 computeDirectDsnLink()
│   ├── lunarTerrain.ts                          # 新增 MONS_RUMKER_MARE 预设
│   └── types.ts                                 # 扩展 CE5_* 剖面、阶段、起飞/交会状态与渲染帧字段
├── vehicle/
│   ├── change4.ts                               # 委托 CHANGE4_SPEC（零行为改动）
│   ├── change5.ts                               # CHANGE5 常量与默认配置工厂
│   └── lunarStateMachine.ts                     # 扩展采样、起飞、交会阶段转换与结局判据
├── physics/lunar/
│   ├── lunarDynamics.ts                         # 接收可选 spec（默认 CHANGE4_SPEC）
│   ├── ascentDynamics.ts                        # 月面 3000 N 倾斜起飞 6-DOF 动力学
│   └── rendezvousDynamics.ts                    # 远程双星追赶 + 近程 LVLH/CW 6-DOF 动力学
├── guidance/lunar/
│   ├── lunarAscentGuidance.ts                   # 三阶段起飞制导（自适应显式制导 + 开环对照）
│   └── rendezvousGuidance.ts                    # 远程 4 次变轨规划 + 近程停泊逼近 + 21 s 抱爪状态机
├── sim/
│   ├── lunarSimulation.ts                       # 统一编排 CE4 与 CE5 全生命周期
│   └── lunarWarp.ts                             # CE5_* 倍率表（上限 64×）与预设闹钟
├── render/lunar/
│   ├── change5StackModel.ts                     # 程序化着上组合体（钻具/机械臂/国旗/导流锥/可分离上升器）
│   ├── change5OrbiterModel.ts                   # 程序化轨返组合体（K 型三抱爪/返回器/样品推杆）
│   ├── lunarPlume.ts                            # 扩展导流锥四向排焰与起飞月尘
│   ├── lunarCameras.ts                          # 新增 PAD_LOOKBACK 与 DOCKING_OPTICAL 镜头
│   └── lunarSceneController.ts                  # 按载具切换模型，支持双体（着陆器+上升器 / 上升器+轨返）渲染
├── audio/lunarAudio.ts                          # 扩展 3000 N 共振、解锁爆栓、钻取、三抱爪机械音效
└── ui/
    ├── homeLobbyDomains.ts                      # 激活 CHANGE5 卡片与 4 剖面入口
    ├── lunarOrbitInset.ts                       # 扩展双星追赶轨道视图
    ├── lunarCameraInset.ts                      # 扩展交会光学十字靶标叠加层
    └── lunarHud.ts / lunarEngineering.ts / lunarParamEditor.ts / lunarSpecModal.ts
```

---

## 8. 分期施工计划与质量门禁

为控制单次变更复杂度、保证每阶段都可独立编译、单测与实机浏览器视觉验收，拆分为 **3 个独立可交付阶段**：

### Phase 1：多载具底座 + 吕姆克山着陆 + 月面双采样与展旗
- **交付范围**：
  - `LunarVehicleSpec` 参数化抽象与 `CHANGE5` 着上组合体配置（确保 `CHANGE4` 全套 4 剖面与所有既有单测零回归）；
  - 风暴洋 `MONS_RUMKER_MARE` 地形预设与 `CE5_LUNAR_DESCENT` 剖面（200 km 降轨 → 15 km 动力下降 → HDA 着陆 + 发射台起飞倾角评估）；
  - `change5StackModel.ts` 完整程序化 3D 模型（含四腿缓冲、钻取钻杆、4-DOF 机械臂、1 s 国旗展开、顶部导流锥与顶置八棱柱上升器）；
  - 浓缩月面双采样 + 展旗流程（带 48 h 真实耗时提示与“跳过采样”按钮）；
  - 主页大厅激活 `CHANGE5` 卡片、`change5.svg` 图标、深空测控直连顶部链路芯片。
- **验收门禁**：`pnpm typecheck`、`pnpm build`、`VITEST_MAX_WORKERS=3 pnpm test` 全绿（含 `golden.test.ts` 与全部 `CE4` 测试），Chromium 实机验证大厅切换、200 km 着陆、风暴洋地形避障、钻取/机械臂/展旗 3D 动画与深空测控芯片。

### Phase 2：月面无塔架倾斜起飞 + 自适应显式制导入轨
- **交付范围**：
  - `ascentDynamics.ts` 与 `lunarAscentGuidance.ts`（垂直上升调平 → 姿态程序转弯 → 自适应动力显式制导 + 开环程序对照）；
  - `CE5_SURFACE_ASCENT` 切片剖面与参数实验台（发射台倾角 `0°–15°`、3000 N 推力偏差 `±5%`、显式/开环制导切换）；
  - 上升器与着陆器 3D 物理分离、导流锥四向排焰、月面二次扬尘、`PAD_LOOKBACK` 着陆器回望视角、3000 N 结构传声与解锁音效；
  - 工程抽屉起飞专项遥测（发射台倾角、实时 $t_{go}$、瞬时近/远月点、轨道面倾角误差）。
- **验收门禁**：确定性单测验证标称起飞射入 `15 km ± 1.5 km × 180 km ± 8 km`、大倾角（10°）与推力偏差（±5%）下自适应显式制导显著优于开环对照；Chromium 实机验证起飞分离、导流锥喷焰与着陆器回望镜头。

### Phase 3：环月交会对接 + 21 秒三抱爪捕获 + 全流程串联
- **交付范围**：
  - `rendezvousDynamics.ts` 与 `rendezvousGuidance.ts`（4 次远程导引双星轨道追赶 + 近程 LVLH/CW 6-DOF 逼近与多级停泊 + 21 s 三抱爪捕获 + 626 mm 样品转移）；
  - `change5OrbiterModel.ts` 轨返组合体 3D 模型（三组可动 K 型抱爪 + 钟形返回器 + 样品转移推杆动画）；
  - `DOCKING_OPTICAL` 光学十字靶标 PiP、双星追赶轨道 PiP、三抱爪机械音效；
  - 完整打通 `CE5_ORBITAL_RENDEZVOUS` 与 `CE5_FULL_MISSION`（落月 → 采样 → 起飞 → 远程导引 → 近程抱爪对接与样品转移）；
  - 同步更新 `README.md`、`README.en.md` 与 `docs/README.md` 实施状态。
- **验收门禁**：单测覆盖 CW 相对动力学稳定性、4 次远程变轨精度、21 s 抱爪容差正/负例及全流程端到端确定性跑通；Chromium 实机验证全流程串联、光学靶标 PiP、三抱爪捕获与样品转移特写，零控制台报错。

---

## 9. 架构约束与防回归红线

1. **零回归铁律**：所有地球火箭（含 `src/sim/golden.test.ts`）、天问二号小行星、嫦娥四号 4 剖面及其 HDA 策略对比在三个阶段结束后必须保持行为完全一致。
2. **纯数据帧解耦**：渲染器只消费 `LunarRenderFrame` 快照（含可选的 `ascenderPose`、`orbiterPose`、`samplingProgress`、`flagProgress`、`clawProgress`、`transferProgress`），不直接读取物理引擎实例。
3. **性能预算**：新增程序化模型控制总三角面数在 25k 以内，复用 PBR 纹理与几何缓存，并在场景销毁时完整 `dispose()`，防止切换载具时显存泄漏。

---

## 10. 二期扩展预留（本轮不实施）

- **`CE5_SKIP_REENTRY`（半弹道跳跃式再入 · 太空打水漂）**：月地转移末段以 ~11.2 km/s 切入地球 120 km 大气界面 → 60 km 升力拉起跃出至 ~110–140 km 惯性滑行 → 二次再入热流与黑障峰值 → 10 km 两级降落伞（减速伞 + 主伞）→ 内蒙古四子王旗着陆。届时将复用地球域的 `atmosphere.ts`、`heating.ts`、`parachute.ts`、`reentryPlasma.ts` 与 `capsuleChute.ts`，并新增地球大气跳跃式倾侧角（Bank Angle）制导律。
- **嫦娥六号月背采样返回变体**：在完成嫦娥五号后，可直接复用同一套着上/轨返模型与算法，切换至南极-艾特肯盆地（阿波罗盆地）+ 鹊桥二号中继通信。
