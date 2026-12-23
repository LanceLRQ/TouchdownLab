# TouchdownLab · 航天着陆与回收模拟实验室

航天器着陆与回收三维仿真系统 · Spacecraft Landing & Recovery Simulator

<p align="center">
  <strong>中文</strong> · <a href="./README.en.md">English</a> · <a href="https://rocket.hutao.wiki/"><strong>在线体验（主站）</strong></a> · <a href="https://lancelrq.github.io/TouchdownLab/">GitHub Pages 镜像</a>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: GPL-3.0" src="https://img.shields.io/badge/License-GPLv3-blue.svg" /></a>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6.svg" />
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-WebGL2%20HDR-000000.svg" />
  <img alt="Zero Framework" src="https://img.shields.io/badge/Frontend-Zero%20Framework-2ea44f.svg" />
  <a href="https://edgeone.ai"><img alt="Hosted on Tencent EdgeOne Makers" src="https://img.shields.io/badge/Hosted%20on-EdgeOne%20Makers-0052D9.svg" /></a>
</p>

<p align="center">
  <img src="./docs/images/lobby-cz10b.webp" alt="TouchdownLab 火箭回收大厅 · 长征十号乙与海南商业航天发射场 LC-2" width="100%" /><br />
  <sub>首页展台大厅 · 长征十号乙与海南商业航天发射场 LC-2</sub>
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/images/tianwen2-sampling.webp" alt="天问二号在小行星 2016 HO3 上方随动垂降、翻滚状态小窗与力学辅助线" width="100%" /><br />
      <sub>天问二号 · 小行星 2016 HO3 随动垂降与非主轴翻滚状态小窗</sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/images/cz10b-net-catch.webp" alt="长征十号乙南海领航者号网系软捕获与终局操作栏" width="100%" /><br />
      <sub>长征十号乙 · 南海“领航者”号网系软捕获</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <img src="./docs/images/superheavy-liftoff.webp" alt="超重助推器 33 台猛禽甲烷蓝焰升空与 Starbase 发射台" width="70%" /><br />
      <sub>超重助推器 · 33 发猛禽液氧甲烷蓝焰升空</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/images/ce4-15km-follow.webp" alt="嫦娥四号 · 15 km 动力下降追踪视角" width="100%" /><br />
      <sub>嫦娥四号 · 15 km 动力下降追踪视角</sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/images/ce4-2km-hazard.webp" alt="嫦娥四号 · 2 km 光学粗避障" width="100%" /><br />
      <sub>嫦娥四号 · 2 km 光学粗避障</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/images/tw1-descent.webp" alt="天问一号 · 乌托邦平原上空的动力下降" width="100%" /><br />
      <sub>天问一号 · 乌托邦平原上空的动力下降</sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/images/tw1-selfie.webp" alt="天问一号 · 分离相机拍摄祝融号与着陆平台" width="100%" /><br />
      <sub>天问一号 · 分离相机拍摄祝融号与着陆平台</sub>
    </td>
  </tr>
</table>

TouchdownLab 在浏览器中模拟航天器着陆与回收。**12 款载具、29 个任务剖面**涵盖 8 款地球载具的 13 个回收剖面、天问二号在小行星 2016 HO3（469219 Kamoʻoalewa）的 3 个剖面、嫦娥四号的 4 个月背着陆剖面、嫦娥五号的 5 个采样返回与再入剖面，以及天问一号从停泊降轨到祝融号巡视的 4 个剖面。

**闭环仿真**实时计算载具的位置、姿态、点火时机和推进剂消耗。飞行面板按周期展示制导决策，可观察六自由度变质量刚体动力学、姿态控制和执行机构约束如何影响结果。天问二号历史复盘单独使用 548 帧重建位姿，支持直接拖动时间轴。

> [!WARNING]
> **AI 仿真与免责声明**：本模拟项目全程由 AI 辅助与生成。全部动力学方程、推进与气动模型、制导控制律及地理高程均基于公开资料进行了工程简化与数值近似。**模拟数据绝不代表真实航天飞行环境、实际测控遥测或真实火箭内部参数，不保证精度与工程适用性，不适用于任何真实航天工程设计、安全评估或决策；软件按“现状（AS IS）”提供，使用风险由使用者自行承担。** 完整声明、第三方商标/涂装权属及组件许可说明见 [NOTICE.md](./NOTICE.md)。

---

## 快速开始

```bash
pnpm install
pnpm dev          # 默认监听 0.0.0.0:5180（支持本机与局域网访问）
```

> 开发环境使用 Node.js 24 和 pnpm ≥ 10。在项目根目录运行 `nvm use` 可切换到 [.nvmrc](./.nvmrc) 指定的版本。普通 Web 可按 [.env.example](./.env.example) 设置 `VITE_HO3_MEDIA_BASE_URL` 加载天问二号外部对照影像。未配置时仍可使用三维模型对照或拖入本地 MP4。

常用开发命令：

```bash
pnpm dev          # 启动开发服务器（http://localhost:5180）
pnpm test         # 运行全量单元测试与弹道整定测试（Vitest）
pnpm typecheck    # TypeScript 严格类型检查
pnpm build        # 类型检查 + 生产构建
pnpm preview      # 预览生产构建产物
pnpm pack:toy     # 单独构建、检查并压缩 B 站 Toy（另需 Python 3）
```

[GitHub Pages 工作流](./.github/workflows/deploy-pages.yml)在推送到 `main` 后运行应用控制、国际化和大厅测试，再按 `/TouchdownLab/` 子路径构建和部署。全量仿真回归在本地运行 `pnpm test`。

### B 站 Toy 版

在已安装依赖的仓库根目录执行 `pnpm pack:toy`。脚本使用 Python 3 标准库校验资源、路径和包体，将构建结果写入 `dist-toy/`，生成 `release/touchdownlab-toy-<版本>.zip`。普通 Web 仍由 `pnpm build` 写入 `dist/`，不加载 Toy SDK。两个 Toy 产物均由 Git 忽略，命令不会上传或提审。

- **分享**跟随当前页面。普通飞行从同一任务起点暂停，超重助推器可快进到着陆点火。天问二号历史复盘直接定位到分享时刻和机位。
- **保存截图**位于飞行工具菜单。支持相册的 B 站 App 保存 JPEG，浏览器下载 PNG，图片仅包含主视口。
- **我的实验室**可从大厅打开，提供最近任务、各剖面最近一套整备参数和继续复盘。Toy 还会记住语言、音量、静音和昼夜。登录后使用私有云存档，访客使用本机存档。

Toy 保留 29 个剖面。天问二号使用本地三维重建，关闭外部影像和本地 MP4 对照。首发功能已接入，仍待 B 站真机验收。详见 [Toy 打包与验收](./docs/26-bilibili-toy-integration.md)。

---

## 支持载具与任务剖面

<table>
  <tr>
    <td align="center" width="8%"><img src="./src/assets/vehicles/falcon9.svg" alt="猎鹰 9 号" height="86" /><br /><sub><strong>猎鹰 9 号</strong><br />液氧煤油 · 陆/海</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/falcon-heavy.svg" alt="重型猎鹰" height="86" /><br /><sub><strong>重型猎鹰</strong><br />27 机三芯 · 4 剖面</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/super-heavy.svg" alt="超重助推器" height="86" /><br /><sub><strong>超重助推器</strong><br />液氧甲烷 · 塔臂</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/starship.svg" alt="星舰上面级" height="86" /><br /><sub><strong>星舰上面级</strong><br />液氧甲烷 · 再入</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/new-glenn.svg" alt="新格伦" height="86" /><br /><sub><strong>新格伦</strong><br />液氧甲烷 · 悬停海收</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/new-shepard.svg" alt="新谢泼德" height="86" /><br /><sub><strong>新谢泼德</strong><br />液氧液氢 · 双体回收</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/zhuque3.svg" alt="朱雀三号" height="86" /><br /><sub><strong>朱雀三号</strong><br />液氧甲烷 · 返/下</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/cz10b.svg" alt="长征十号乙" height="86" /><br /><sub><strong>长征十号乙</strong><br />液氧煤油 · 网捕</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/tianwen2.svg" alt="天问二号" height="86" /><br /><sub><strong>天问二号</strong><br />小行星 2016 HO3</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/change4.svg" alt="嫦娥四号" height="86" /><br /><sub><strong>嫦娥四号</strong><br />环月 · 避障</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/change5.svg" alt="嫦娥五号" height="86" /><br /><sub><strong>嫦娥五号</strong><br />采样 · 交会</sub></td>
    <td align="center" width="8%"><img src="./src/assets/vehicles/tianwen1.svg" alt="天问一号" height="86" /><br /><sub><strong>天问一号</strong><br />火星 · 祝融号</sub></td>
  </tr>
</table>

| 载具 | 任务 ID | 发射 / 起点 | 回收方式与目标 | 关键特征 |
|---|---|---|---|---|
| **猎鹰 9 号 Block 5**<br>Falcon 9 | `F9_RTLS` | LC-39A | 陆地返场（LZ-1） | 9 台梅林 1D、四片钛合金栅格舵、折叠式碳纤维着陆腿、hoverslam 着陆 |
| **猎鹰 9 号 Block 5**<br>Falcon 9 | `F9_ASDS` | LC-39A | 海上无人回收船（ASDS） | 下程海面回收、在线船位布放、波浪海面与驳船甲板着陆 |
| **重型猎鹰**<br>Falcon Heavy | `FH_TRIPLE` | LC-39A | 双侧返场（LZ-1 / LZ-2）+ 芯级海上（OCISLY） | 27 台梅林 1D 捆绑上升、芯级主动降节流、三体独立 6-DOF 闭环、自然错峰双着陆与双连音爆 |
| **重型猎鹰**<br>Falcon Heavy | `FH_EXPENDABLE_CORE` | LC-39A | 双侧返场（LZ-1 / LZ-2）+ 芯级一次性弃用 | 高载荷剖面（46 t），芯级无栅格翼/着陆腿且推至燃料耗尽被动滑行，双侧精准返场 |
| **重型猎鹰**<br>Falcon Heavy | `FH_TRIPLE_ASDS` | LC-39A | 三箭全海上回收（ASOG / OCISLY / JRTI） | 三艘无人回收船同场解算与曲率贴合海面，三箭分赴大西洋不同下程驳船着陆 |
| **重型猎鹰**<br>Falcon Heavy | `FH_DUAL_ASDS_EXPENDABLE` | LC-39A | 双侧海上（ASOG / JRTI）+ 芯级一次性弃用 | 最大载荷剖面（54 t），双侧海上双船解算与独立甲板导播，芯级按计划弃用 |
| **超重助推器**<br>Super Heavy | `SH_CATCH` | Starbase 2 号台 | 发射塔机械臂“筷子”捕获 | V3 构型、33 台猛禽发动机（3/10/20 编组）、三片栅格翼、热分离、RCS 点喷、回收侧景与塔臂捕获判据 |
| **星舰上面级**<br>Starship | `SHIP_CATCH` | 120 km 再入界面（EI） | 再入 → 腹部下落 → 翻转 → 塔臂捕获 | 四片襟翼修正落点，海平面猛禽三机翻转、双机制动、单机进臂。三台真空机仅作外观展示 |
| **新格伦 7×2**<br>New Glenn | `NG_ASDS` | 卡角 LC-36 | 大西洋 LPV1 *Jacklyn* 海上回收 | 7 台 BE-4 液氧甲烷、2 边条翼 + 4 常驻前气动舵、6 条内置液压腿、船旁偏移减速 → 单机低空悬停横向平移对中软着陆 |
| **新谢泼德**<br>New Shepard | `NS_SUBORBITAL` | 西德州 Corn Ranch | 推进模块着陆坪 VTVL + 载人舱伞降双体回收 | 单台 BE-3PM 液氧液氢（18% 深度节流）、环形翼 + 8 片气动减速板、无翻转亚轨道软着陆 + 载人舱双级降落伞与反推气垫 + 双体导播视角 |
| **朱雀三号**<br>Zhuque-3 (ZQ-3) | `ZQ3_RTLS` | 酒泉 LC-96B | 陆地返场（酒泉返场坪） | 9 台天鹊-12A 液氧甲烷发动机、不锈钢箭体、四片栅格舵、倒 U 形切口着陆支架 |
| **朱雀三号**<br>Zhuque-3 (ZQ-3) | `ZQ3_DOWNRANGE` | 酒泉 LC-96B | 下程陆地回收（民勤着陆坪） | 戈壁荒漠地貌、60 m × 60 m 方形混凝土场坪、下程再入与着陆支架展开 |
| **长征十号乙**<br>Long March 10B (CZ-10B) | `CZ10B_NET_CATCH` | 海南商业航天发射场 LC-2 | 下程飞往南海“领航者”号，海上网系捕获 | 平台位置解算、井字拦阻索收紧、四挂钩锁扣、悬吊缓冲 |
| **天问二号** | `TW2_SAMPLING` | 2016 HO3 上方 34 m | 随动垂降、接触采样、复飞 | 6-DOF 非主轴翻滚随动制导、采样臂缓冲、采样量与太阳翼净空监测 |
| **天问二号** | `TW2_REHEARSAL_300M` | 2016 HO3 上方 300 m | 经 100 m、34 m 下降至 3.6 m 后复飞 | 完整非接触下降演练（支持最高 `256×` 快进与时间线闹钟） |
| **天问二号** | `TW2_REHEARSAL_REPLAY` | 2026-11-20 演练全程（4h） | 548 帧重建位姿 4 小时精准复盘 | 4h 可拖拽时间轴、同姿态 3D 模型对照、翻滚状态小窗、支持最高 `512×`，普通 Web 可对照本地 MP4 或外部影像 |
| **嫦娥四号** | `CE4_ORBITAL_DESCENT` | 100 km 环月圆轨 | 降轨至月背软着陆 | 远月点点火、100×15 km 椭圆轨对月定向巡航 |
| **嫦娥四号** | `CE4_ELLIPTICAL_APPROACH` | 近月点前 240 s | 椭圆轨末段进近 | 对月定向、调姿、15 km 主减速点火 |
| **嫦娥四号** | `CE4_FULL_DESCENT` | 15 km 近月点 | 动力下降与软着陆 | 7500 N 变推力主发、2 km 光学粗避障与 100 m 激光精避障 |
| **嫦娥四号** | `CE4_HOVER_HDA` | 月面上方 200 m | 悬停避障与触地 | 四策略选点、4 m γ 关机、四腿缓冲 |
| **嫦娥五号** | `CE5_FULL_MISSION` | 200 km 环月圆轨 | 全流程采样返回 | 着陆、采样、起飞、四次变轨、交会对接与样品转移 |
| **嫦娥五号** | `CE5_LUNAR_DESCENT` | 200 km 环月圆轨 | 吕姆克山着陆 | 两级避障、8° 起飞许可、表钻采样与展旗 |
| **嫦娥五号** | `CE5_SURFACE_ASCENT` | 着陆器顶 | 月面起飞与入轨 | 3000 N 主发、倾角与推力偏差实验、显式与开环制导对比 |
| **嫦娥五号** | `CE5_ORBITAL_RENDEZVOUS` | 100 m 或 5 km 停泊点 | 环月交会对接 | LVLH 逼近、敏感器接力、21 s 抱爪捕获与 626 mm 样品转移 |
| **嫦娥五号** | `CE5_SKIP_REENTRY` | 5,000 km 轨返分离或 120 km EI | 四子王旗半弹道跳跃式再入 | NPC 倾侧角“打水漂”制导、S 型反转、双黑障、两级伞回收与实时高度-时间画中画 |
| **天问一号** | `TW1_ORBIT_SEP`（火星默认） | 两器分离前 15 s | 停泊降轨 · 两器分离 | 跟拍环绕器抬轨和太阳翼对日，进入舱滑行至 125 km 进入界面，继续着陆和巡视 |
| **天问一号** | `TW1_FULL_EDL` | 125 km 进入界面前 15 s | 乌托邦平原软着陆 | 升力进入、等离子体发光与连续中继、倾侧反转、超声速开伞与动力下降 |
| **天问一号** | `TW1_CHUTE_TO_LAND` | 20.80 km、Ma 3.41 | 配平、开伞与抛背罩 | 观察抛大底、展腿和锁定，选择背罩规避方向，分离约 1 s 后点火 |
| **天问一号** | `TW1_HOVER_HDA` | 火面上方 200 m | 100 m 悬停与祝融号驶离 | 自定义布障、激光选址对决、双轨驶离与火面巡视 |

---

## 核心特性

- **自动观看天问一号全程**。在大厅选择「火星 → 停泊降轨 · 两器分离」，保持「手动 EDL 闸门」和「100 m 人工选址」关闭，启动模拟。保留底栏「自动」，巡航最高 `4×`，关键事件回到 `1×`。手动点击 `4×` 会退出自动模式。可交换环绕器跟拍小窗与主画面，按 `6` 看环火全景。[分离与着陆观察指南](./docs/24-tianwen1-mars-edl.md#自动飞行观察指南)

- **天问一号与祝融号火星着陆巡视**（`MARS_EDL`）有三种玩法。手动闸门模式用 `A/D` 调整倾侧角，`R` 反转，`T/P/J` 依次控制配平翼、降落伞和背罩。开伞时着陆腿收拢，抛大底约 10 s 后开始展开。可在精扫区布放岩块与浅坑，在 100 m 悬停时从雷达或 3D 火面选址，与同一起点的 AI 比较落点质量和剩余推进剂。触地后进入压缩演示，用 `W/A/S/D` 或触屏驾驶祝融号，最后用分离相机保存着巡合影 PNG。[任务说明](./docs/24-tianwen1-mars-edl.md)列出实飞数据、估算参数和手动通关时序。
- **嫦娥与天问推进特效**复用火箭回收的羽流膨胀、点火、关机和激波间距计算。真空中压缩波消隐，火星羽流随当地大气密度和喷管净空变化。交会、返回器滚转和天问二号采样的姿控喷流随喷口指令变化。[各任务的喷流与仪表](./docs/12-render-modernization.md#跨任务推进特效)

- **嫦娥五号月球采样返回与跳跃式再入**覆盖从 200 km 环月圆轨到四子王旗着陆的完整返回链路：着陆器在吕姆克山完成钻取、机械臂表取和展旗，实际落点与倾角决定上升器能否起飞；显式制导将上升器送入 15 × 180 km 轨道并经四次远程变轨在光学画中画中以三抱爪完成 21 s 捕获锁紧与 626 mm 样品转移，随后可一键接力进入 `CE5_SKIP_REENTRY`——从 5,000 km 轨返分离或 120 km 大气界面起算，以在线数值预测-校正（NPC）倾侧角控制和横向 S 反转完成“太空打水漂”、双黑障穿越与两级伞四子王旗回收，支持跳跃 vs 直接弹道对比、昼夜雪原切换、多 Worker 蒙特卡洛打靶与实时「高度—时间」剖面画中画。

- **月球软着陆与自主避障（嫦娥四号）**从 100 km 环月圆轨降轨开始，经 100×15 km 停泊轨道对月定向巡航，依次执行 2 km 光学粗避障和 100 m 激光三维精避障。可手工布障或按种子自动随机布障，一键对比同地形下 4 种 HDA 算法，在三维视口叠加幽灵轨迹与落点。轨道态势、LCAM / 3D 环月相机和避障监视小窗跟随下降过程，直至四腿弹塑性缓冲触地。鹊桥中继遥测与着陆器结构传声可独立开关。

- **小行星随动采样与 4h 实拍姿态复盘**采用 Zhuoxiao 的 MIT 许可 2016 HO3 形状重建、非主轴翻滚参数与 548 帧姿态反演数据。六自由度制导跟踪星体表面靶点，支持单 WebGL 上下文离屏驱动的**同姿态三维模型对照**、**非主轴翻滚状态小窗**、细粒度**力学辅助线图例**（惯性/固连轨迹、视线 LOS、太阳方向、角动量 L、体轴与采样靶区）、4h 拖拽复盘时间轴，以及普通 Web 的本地 MP4 拖入 / 可选外置对照影像（`VITE_HO3_MEDIA_BASE_URL`）。追踪、固连、导航、采样、自拍和分屏六种深空机位可用数字键 `1–6` 切换。

### 1. 确定性 6-DOF 物理与多段闭环制导

- **确定性内核**：无 `Math.random()`、无墙钟依赖，相同配置两次运行结果**逐位一致**；仿真在 Web Worker 后台定频运行（物理 200 Hz RK4、控制 100 Hz、制导 10 Hz、遥测 20 Hz，着陆末段 20 m 以下制导升至物理步频）。
- **核心难点：无法悬停的 Hoverslam / Suicide Burn**：猎鹰 9 号与朱雀三号着陆时即便单机打到节流下限，推重比仍大于 1，无法悬停。制导层在线二分求解唯一点火时刻，并结合 ZEM/ZEV 最优能量制导、终端油门二分与触地关机完成软着陆。
- **五段闭环制导链路**：
  - **上升段**：引力转弯 + Max-Q 节流桶 + 轴向过载限幅 + MECO 回收燃料预算反向规划
  - **返场段**：落点预报 + 割线法反解燃烧时长与方位角，按落点收敛关机
  - **再入段**：一维二分反解燃烧时长 + 峰值动压保护（星舰含再入热流、过载与 L/D 气动控制）
  - **气动下降段**：栅格舵 / 气动襟翼配平前馈 + 落点误差横向修正
  - **动力下降与捕获段**采用 ZEM/ZEV 最优能量制导与在线二分点火，按任务判定触地、塔臂捕获或网系捕获。
- **多 Worker 蒙特卡洛散布分析与数据导出**：支持单箭任务的批量参数扰动并行打靶（多 Worker 线程池流式汇总，与串行同种子逐位一致），统计落点分布、成功率与失败归因，并支持导出单次运行遥测数据（重型猎鹰多体蒙特卡洛暂未开放）。

### 2. Three.js 三维可视化

- **程序化模型与涂装**由 Three.js `BufferGeometry` 与 Canvas 纹理生成，涵盖箭体、场站和回收设施。嫦娥四号着陆器与天问一号环绕器还使用随仓库分发的 [GLB 模型](./public/models/)。地球远景采用 NASA Blue Marble 底图。
- **精细火箭外观建模**：
  - 独立洁净涂装（并在画面设置中提供“熏黑涂装（彩蛋）”开关，含猎鹰 9 号着陆腿遮蔽留白、朱雀三号不锈钢/涂装与尾裙加强筋）
  - 三款差异化栅格舵建模、猎鹰 9 号与朱雀三号折叠/展开着陆腿及三级伸缩撑杆
  - 猎鹰 9 号 9 台梅林 1D、超重 33 台猛禽与热分离环/导流脊、星舰 6 台猛禽与隔热瓦/襟翼铰链罩
  - 长征十号乙采用七机布局。回收时，动态井字拦阻索收紧，四个挂钩锁扣，二阶弹簧-阻尼模型驱动悬吊缓冲动画。
  - 长征十号乙与朱雀三号在底层规格中预留构型变体，可扩展整流罩与全栈尺寸。
- **WebGL2 + HDR 后期渲染与程序化声学**包括 MSAA、四级 Dual-Kawase Bloom、AgX 色调映射、按需追焦阴影、单遍三层积云、按推进剂区分的甲烷蓝/煤油黄尾焰与高空对数扩散羽流、起飞水汽/撞击粒子、海浪法线，以及实时程序化发动机轰鸣、双响音爆与多箭空间音效。支持昼夜光照热切换、高画质/流畅优先切换。
- **地球任务机位**包括跟随、箭载、地面、环绕、分屏、塔顶或回收平台、再入。重型猎鹰另有导播、双坪和三路分屏，超重助推器可在「飞行控制 → 观测机位」选择「回收侧景」。

### 3. 航天直播风交互界面（中英双语）

- **底部播放条**支持暂停、单步 +0.5 s、重跑、机位切换和事件回看。手动倍速上限随剖面变化，地球火箭为 `16×`，月球任务为 `16×` 至 `64×`，天问一号为 `64×`，天问二号历史复盘为 `512×`。
- **自动加速（Auto-Warp）**在巡航段提速，接近关键节点时降速观察。可点「立即加速」跳过等待，手动选择倍速会退出自动模式。天问一号自动上限为 `4×`。嫦娥四号环月降轨、嫦娥五号月面下降、完整任务和跳跃式再入默认最高 `32×`，其他月球剖面为 `16×`。嫦娥四号悬停避障默认手动播放。
- **右侧工程数据抽屉（四标签页）**：
  - **动力燃料**：实时发动机点阵与推力/推重比、总节流、推进剂余量与 RCS 姿控
  - **制导算法**：落点/ZEM 雷达、`t_go`、ZEM/ZEV 与点火余量、俯仰/攻角双标尺、动压 `q`/马赫数与气动面，并在标题栏提供全量决策日志快捷入口
  - **飞行图表**：高度剖面、速度-高度 suicide burn 边界、节流历史与动压曲线（星舰含再入热流与过载），底部支持 JSON / CSV 遥测导出
  - **运行设置**：时间线闹钟管理，以及相机、渲染画质、昼夜光照、镜头微震、熏黑涂装与发动机音效控制
- **图层控制与可自定义快捷键**：顶栏「图层」菜单统一管理各 HUD 叠层显隐（默认隐藏左侧「飞行控制 (`F`)」与右侧「制导遥测 (`G`)」以保持 3D 画面纯净，导播画中画出现时制导遥测自动顺移至其下方），支持 `H` 纯净画面录屏，以及操作指南内的键盘组合键与 Xbox 手柄动态改键。
- **工具菜单、钛蓝幽灵按钮与矢量品牌字标**：全站采用低干扰深空钛蓝幽灵按钮与统一暗色磨砂下拉选择器，大厅与启动页内置零闪烁矢量 SVG 品牌字标。顶栏「工具」菜单收口了**参数摘要**、**蒙特卡洛打靶**（多 Worker 并行双栏散点统计、后台保活与单发复现）和**全量决策日志**（动态阶段筛选、仅看饱和、关键字搜索与 `L` 快捷键）三个独立磨砂弹层，并内置**昼夜光照**与**高画质 / 流畅优先**单击热切换；界面支持中英文即时切换，字体本地自托管离线可用。

---

## 系统架构

严格单向分层依赖：`guidance/` 与 `control/` **不得依赖 `physics/`**（制导只能使用自身预报模型，禁止偷看真值），`render/` **不得依赖 `physics/`、`guidance/` 或 `sim/`**。

```text
src/
├── core/       数学库（矢量/四元数/求根）· RK4 积分器 · 物理常量 · 发射/着陆站点配置
├── physics/    US1976 大气 · J2 重力 · 分段气动 · 变质量刚体动力学 · 坐标系转换
├── vehicle/    载具规格与变体 · 发动机/栅格舵/襟翼/RCS/作动器模型 · 飞行状态机 · 任务注册
├── guidance/   上升 · 返场 · 再入 · 气动下降 · 动力着陆/捕获 · 在线弹道预报器
├── control/    姿态控制 · 执行机构控制分配（TVC / 栅格舵 / 襟翼 / RCS）· 节流控制
├── sim/        仿真主循环与分频 · Web Worker · 遥测采样 · 蒙特卡洛 · 塔臂与网系捕获 · 数据导出
├── render/     Three.js 场景 · 箭体程序化建模与涂装 · 尾焰/粒子/云海/场站 · 多机位与后期
├── audio/      Web Audio 合成 · 火箭声学 · 着陆器结构传声
├── toy/        B 站 Toy 的 SDK 适配、分享、截图、存档与实验室
├── ui/         直播风 HUD · 事件弧 · 工程抽屉 · 发动机图 · 图表 · 独立打靶/决策日志/规格/声明弹层
└── app/        应用装配、路由与状态协调
```

项目使用 TypeScript 严格模式和原生 DOM。小行星、月球、跳跃式再入与火星任务的物理和场景按需加载。普通 Web 还会延后加载天问二号复盘数据。运行 `pnpm test` 查看当前测试统计。基准与散布矩阵测试由 `LUNAR_BENCHMARK`、`CATCH_MATRIX` 和 `SHIP_MATRIX` 分别启用。

---

## 已知边界与技术文档

- 全部物理与气动参数均基于公开资料工程简化，部分工况的运力边界与极端高风末段姿态角仍与真实任务存在差异。
- 高精度地景集中在发射与回收场站周边，地球远景采用卫星底图，并提供程序化底图回退。
- 鹊桥链路与着陆器结构传声采用演示模型。四策略对比统一从 200 m 末段开始，耗油量不含轨道段。
- 更多设计推导、实验记录与验收数据见 [`docs/`](./docs/README.md)：
  - [docs/01 ~ 05](./docs/README.md)：参数调研、飞行剖面、制导控制算法与架构设计
  - [docs/06-open-issues.md](./docs/06-open-issues.md)：工程踩坑记录与已知边界追踪
  - [docs/12-render-modernization.md](./docs/12-render-modernization.md)：渲染管线与 HDR 视觉设计
  - [docs/13-starship-tower-catch.md](./docs/13-starship-tower-catch.md)：星舰上面级三机翻转、分级减机与进塔避碰
  - [docs/15-falcon-heavy-multi-booster.md](./docs/15-falcon-heavy-multi-booster.md)：重型猎鹰三箭协同回收、多船解算与多视口导播方案
  - [docs/16-new-glenn-recovery.md](./docs/16-new-glenn-recovery.md)：新格伦 7×2 参数标定、船旁偏移 → 单机悬停平移制导、LPV1 *Jacklyn* 与 LC-36 建模验收
  - [docs/17-new-shepard-recovery.md](./docs/17-new-shepard-recovery.md) · 新谢泼德双体回收与降落伞
  - [docs/18-change4-lunar-hda.md](./docs/18-change4-lunar-hda.md) · 月面地形、激光扫描与避障选点
  - [docs/19-change4-full-descent.md](./docs/19-change4-full-descent.md) · 15 km 动力下降与光学粗避障
  - [docs/20-change4-orbital-descent-and-ui.md](./docs/20-change4-orbital-descent-and-ui.md) · 环月轨道、飞行界面、鹊桥中继、着陆器声学与算法对比
  - [docs/21-change5-sample-return.md](./docs/21-change5-sample-return.md) · 嫦娥五号月面采样、起飞入轨、环月交会与样品转移
  - [docs/22-change5-skip-reentry.md](./docs/22-change5-skip-reentry.md) · 嫦娥五号 5,000 km 轨返分离、半弹道跳跃式再入 NPC 制导与四子王旗回收
  - [docs/23-lunar-interactive-gameplay.md](./docs/23-lunar-interactive-gameplay.md) · 月面人工选址与手动交会对接
  - [docs/24-tianwen1-mars-edl.md](./docs/24-tianwen1-mars-edl.md) · 天问一号火星 EDL 闸门、人工选址与祝融号巡视合影
  - [docs/25-super-heavy-v3-flight-16.md](./docs/25-super-heavy-v3-flight-16.md) · 超重助推器 V3 返场、捕获与第 16 飞对照
  - [docs/26-bilibili-toy-integration.md](./docs/26-bilibili-toy-integration.md) · B 站 Toy 独立打包、功能范围与验收

---

## 一点碎碎念

这个项目始于 2026 年 8 月 19 日朱雀三号回收成功那天。一时兴起，让 Claude 去翻了些猎鹰 9 号的公开资料，想做一个打开浏览器就能看的回收模拟器。

整个项目的调研与编码基本都交给了 AI 自主探索推进。希望这个小工具能做一点航天科普，让更多人直观感受到工程与科学的魅力。它肯定还有不少疏漏，如果你发现了问题，欢迎提 Issue，也欢迎直接提 PR 帮忙修一修。

不论中美，不论商业航天还是国家队，实现火箭回收本身就是非常了不起的成就。技术总有先行者与后来者，但最终的成果属于全人类。欢迎客观交流，拒绝阴阳怪气和拉踩。

## 欢迎参与贡献

欢迎社区贡献代码、提出 Issue 或交流制导控制与三维渲染思路！无论是新增可复用火箭型号与回收任务剖面、改进 GNC 制导/控制算法、优化 Three.js 程序化建模与视觉效果，还是完善中英文文档与测试用例，都欢迎提交 Pull Request：

1. Fork 本仓库并创建特性分支（如 `feat/new-vehicle` 或 `fix/landing-guidance`）
2. 遵循分层架构约束（`guidance/` 与 `control/` 不依赖 `physics/`，`render/` 不依赖 `physics/`、`guidance/` 或 `sim/`）
3. 提交前请确保类型检查与测试全部通过：
   ```bash
   pnpm typecheck
   pnpm test
   ```
4. 发起 Pull Request，简要说明改动背景与验证结果

> **贡献指南与授权说明**：完整协作规范、红线约束与贡献授权条款见 [CONTRIBUTING.md](./CONTRIBUTING.md)。向本仓库提交 PR 即视同同意您的贡献除按 GNU GPL-3.0 发布外，亦适用 [NOTICE.md](./NOTICE.md) 第二节所述的“未修改嵌入与展示例外”及面向公益、教学、科研与航天机构的免费专项授权政策。

---

## 开源协议、AI 声明与商标权属

- **开源协议**：本项目原创源代码采用 [GNU General Public License v3.0 (GPL-3.0)](./LICENSE) 协议开源，衍生作品须同样遵循 GPL-3.0 协议开放源代码（防止闭源换皮售卖）。
- **科普展示、嵌入例外与免费专项授权**（详见 [NOTICE.md](./NOTICE.md) 第二节）：
  - **未修改嵌入与展示例外（GPL-3.0 第 7 条）**：欢迎航天自媒体、高校课堂、科技馆展厅及机构在不修改源码且完整保留页面来源与免责声明的前提下，直接录屏直播、离线部署或通过 `iframe` / WebView 嵌入原版应用，不触发对宿主系统的 GPL 传染；
  - **公益、教学与航天机构免费专项授权**：高校科研团队、公益科普展厅以及商业航天/航天研发机构，如需深度集成或定制子模块到闭源系统中且不便适用 GPL-3.0，可通过 GitHub 联系作者说明用途，核实后可获授**免费的书面非 GPL 专项授权**。
- **AI 参与说明**：本项目在架构实现、动力学建模、算法调优、三维程序化建模与界面设计全流程中由 AI 辅助生成（包括 GPT 6.3 Astra、Gemini 4 Neon、Claude Fable、Claude Opus；特别感谢 [@cycsics](https://github.com/cycsics/) 提供 AI 订阅支持）。
- **工程安全免责声明**：本项目定位为航天科普、算法演示与技术交流，**模型经大幅简化，不保证精度与工程适用性，不适用于任何真实航天工程设计、安全评估或决策；软件按“现状（AS IS）”提供，不附带任何担保**。
- **商标与外观权属**归各自权利人，包括 SpaceX 及其载具、Blue Origin 与新格伦 / LPV1 *Jacklyn*、蓝箭航天及朱雀三号、CASC、CALT、中国火箭（CHINAROCKET）、长征十号乙、“领航者”号、海南商业航天发射场、天问二号探测器（Tianwen-2）、嫦娥四号着陆器及中国国家航天局（CNSA）。项目与上述机构不存在官方隶属、授权、赞助或背书关系。详见 [NOTICE.md](./NOTICE.md) 与 [THIRD-PARTY-LICENSES.txt](./public/THIRD-PARTY-LICENSES.txt)。
- **公开资料与第三方开源致谢**包括 `exoplanet5/tianwen-2`（MIT License，2016 HO3 形状与姿态反演数据）、`three-globe`（MIT License）、NASA Blue Marble、中国探月工程公开的嫦娥四号影像、蓝箭航天、新华社、人民日报、央视新闻、人民画报、维基百科、灰机卫星百科，以及微博 @空天逐梦、@卡尔达瓦里希 与 B站 @云上天镜SpaceLens。完整链接见 [NOTICE.md](./NOTICE.md)。
- **在线托管致谢**：在线演示主站由 [Tencent EdgeOne Makers](https://edgeone.ai) 提供静态托管与全球边缘加速，备用镜像托管于 GitHub Pages。
