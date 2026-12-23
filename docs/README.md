# TouchdownLab · 航天着陆与回收模拟实验室文档索引

这里收录仿真模型、任务设计和各版本的验收记录。01–05 记录最初的猎鹰 9 号设计，各载具的后续变更见对应专项文档。当前功能与运行方式见[项目首页](../README.md)，B 站 Toy 的独立打包和上线检查见 [26](./26-bilibili-toy-integration.md)。

## 文档清单

| 文档 | 内容 | 用途 |
|---|---|---|
| [01-falcon9-parameters.md](./01-falcon9-parameters.md) | 猎鹰 9 号 Block 5 真实参数调研 | 载具建模的数据来源，`src/vehicle/falcon9.ts` 直接对应此文档 |
| [02-flight-profile.md](./02-flight-profile.md) | 发射与回收飞行剖面、事件时间线 | 飞行状态机与事件触发条件的依据 |
| [03-guidance-control-algorithms.md](./03-guidance-control-algorithms.md) | 制导律、姿态控制、发动机控制算法设计 | 核心算法实现规格，含完整公式与伪代码 |
| [04-architecture.md](./04-architecture.md) | 技术架构、模块划分、接口契约 | 代码组织与模块间协议 |
| [05-implementation-plan.md](./05-implementation-plan.md) | 任务分解、并发派工、验收标准 | 施工计划与质量门禁 |
| [06-open-issues.md](./06-open-issues.md) | **当前进度、契约债务、待办、已修正的规格错误** | **活文档 —— 开新会话或接手时先读这一篇** |
| [07-references.md](./07-references.md) | 外部参考资料索引，含核验状态标注 | 查证某个判断的外部依据（第三方 PDF 与译稿不随仓库分发，仅留链接与摘录） |
| [08-aero-descent-trim-feedforward.md](./08-aero-descent-trim-feedforward.md) | 气动下降段配平前馈改造方案（**已实施**，见 06 文档 E35） | 落点偏差 1166 → 399 m 的方案与实施记录；含**四处**被实测推翻的原始结论（§7.3 的着陆燃烧假设与 §7.4 的增益取值后来也被 E37/E39 推翻） |
| [09-ui-redesign-broadcast.md](./09-ui-redesign-broadcast.md) | 新版 UI 方案初版（**已被 11 取代**，保留为过程记录） | 设计令牌、组件规格、落地路径（早期静态 HTML 草稿已移出仓库） |
| [10-ui-design-directions.md](./10-ui-design-directions.md) | UI 设计方向三选一 + "AI 味"成因复盘（**已选定 C · 电影级 FUI**） | 三套设计方向文字复盘（早期静态比选草稿已移出仓库） |
| [11-ui-c-deepening.md](./11-ui-c-deepening.md) | C 方案深化：广播层 + 工程抽屉 + **旋转自适应弧形事件轴**（**已实施**） | 含旋转弧的几何推导与两处自激振荡的踩坑记录；文首列出实施时的三处偏离 |
| [12-render-modernization.md](./12-render-modernization.md) | 3D 渲染现代化改造：WebGL2 后期管线、程序化贴图、箭体/发射场/LZ/驳船重建模、海面、尾焰、粒子、云层、夜间模式（**已实施**） | §6 列出与规格的偏离、性能实测与已知局限；渲染层新缺陷 E71~E75 记在 docs/06 |
| [13-starship-tower-catch.md](./13-starship-tower-catch.md) | 星舰上面级再入与超重助推器塔臂捕获 | 飞船从 120 km 再入界面起算，见[三机翻转、双机制动与单机进臂](./13-starship-tower-catch.md#飞船返回与捕获)。助推器 V3 见第 25 篇 |
| [14-ui-perf-montecarlo-audit.md](./14-ui-perf-montecarlo-audit.md) | UI 清晰度审查、3D 渲染/仿真性能诊断与前端蒙特卡洛/遥测规划（**已实施**） | 记录 UI 审查基线、性能诊断与蒙特卡洛打靶/遥测导出落地方案 |
| [15-falcon-heavy-multi-booster.md](./15-falcon-heavy-multi-booster.md) | 重型猎鹰（Falcon Heavy）多助推器回收模拟方案（**已实施**） | 27 机捆绑动力学、三体编排、多 Worker 并行、多场站渲染与多火箭镜头演示架构 |
| [16-new-glenn-recovery.md](./16-new-glenn-recovery.md) | 新格伦（New Glenn 7×2）海上回收模拟方案（**已实施**） | 7 台 BE-4 参数核验（含灰机百科）、6 腿六边形倾覆、官方船旁偏移→单机悬停平移制导、LPV1 *Jacklyn* 与 LC-36 建模 |
| [17-new-shepard-recovery.md](./17-new-shepard-recovery.md) | 新谢泼德（New Shepard）亚轨道双体回收与通用降落伞方案（**已实施**） | 单台 BE-3PM 氢氧动力、无翻转亚轨道 VTVL、环形翼与 8 片气动减速板、可复用行星无关降落伞引擎、载人舱双体伴飞与导播视角 |
| [18-change4-lunar-hda.md](./18-change4-lunar-hda.md) | 嫦娥四号月球软着陆与悬停自主避障（HDA）方案（**已实施**） | 7500 N 深度变推力悬停、确定性四层月面地形与交互式手动/自动随机放障、虚拟激光三维扫描与 4 种自主避障算法对比、四腿弹塑性触地缓冲与热力雷达可视化 |
| [19-change4-full-descent.md](./19-change4-full-descent.md) | 嫦娥四号 15 km 六阶段动力下降与粗—精接力避障方案（**已实施**） | 15 km 月心球面动力下降、主减速与快速调整段、2 km 虚拟光学阴影粗避障与 100 m 激光精避障接力、Auto-Warp 自动加速与 15 km 球面月表远景 |
| [20-change4-orbital-descent-and-ui.md](./20-change4-orbital-descent-and-ui.md) | 嫦娥四号 100 km 环月轨道全流程降轨与统一广播级 UI 重构方案（**已实施**） | 100 km 环月降轨 / 椭圆轨进近 / 15 km 动力下降 / 200 m 悬停避障四剖面统一流程、全月球三平面贴图与 Floating Origin、全面复用项目广播级 HUD/事件轴/仪表/抽屉/快捷键/闹钟体系 |
| [21-change5-sample-return.md](./21-change5-sample-return.md) | 嫦娥五号月球采样返回（着陆 · 采样 · 月面起飞 · 环月交会对接）方案（**已实施**） | 3.78 t 着上组合体 200 km 降轨与吕姆克山着陆、表钻双采样与 1 s 展旗、3000 N 无塔架倾斜起飞自适应显式制导入 15×180 km 轨道、4 次远程导引与 21 s K 型三抱爪交会对接及样品转移 |
| [22-change5-skip-reentry.md](./22-change5-skip-reentry.md) | 嫦娥五号半弹道跳跃式再入与四子王旗回收方案（**已实施**） | 5,000 km 轨返分离与 120 km 切入双起点、地球解析球复用 + 天穹远景月球、数值预测-校正（NPC）倾侧角打水漂制导与横向 S 反转、双黑障与两级伞四子王旗回收、实时「高度—时间」打水漂剖面画中画 |
| [23-lunar-interactive-gameplay.md](./23-lunar-interactive-gameplay.md) | 月球玩法交互深化方案：100 m 人工选址 vs AI & 30 m 手动 6-DOF 交会对接（**已实施**） | 100 m 激光首扫悬停待选闸门、避障雷达与 3D 月面双向选址、同起跑点 AI 基准快算对比与重选/观摩；嫦娥五号 30 m 手动 6-DOF RCS 对接（真实 CW 轨道耦合、SAS 姿稳、光学靶镜 HUD、四项捕获灯与键鼠双控） |
| [24-tianwen1-mars-edl.md](./24-tianwen1-mars-edl.md) | 天问一号两器分离、火星着陆与祝融号巡视 | [停泊降轨与自动 4×](./24-tianwen1-mars-edl.md#自动飞行观察指南)、环绕器跟拍、抛底展腿、人工闸门与选址、双轨驶离、[浏览器与性能复验](./24-tianwen1-mars-edl.md#自动飞行与渲染复验) |
| [25-super-heavy-v3-flight-16.md](./25-super-heavy-v3-flight-16.md) | 超重助推器 V3 返场与塔臂捕获优化实施方案（**已实施**） | 第 16 飞与仿真对照，P0–P3 实施记录、扰动矩阵、回收分镜与性能实测 |
| [26-bilibili-toy-integration.md](./26-bilibili-toy-integration.md) | B 站 Toy 航天模拟工具（**首发功能已接入，待真机验收**） | `pnpm pack:toy` 独立打包、分享、截图、存档、我的实验室、平台验收与后续计划 |

## 项目定位

TouchdownLab 在浏览器中模拟航天器着陆与回收，支持 12 款载具、29 个任务剖面。普通 Web 和 B 站 Toy 共用仿真内核和三维场景。Toy 的分享、截图和存档由独立构建启用。

## 从任务开始阅读

- **地球回收**可从[猎鹰 9 号的推重比约束](./01-falcon9-parameters.md#5-关键约束推导)了解着陆点火时机，再看[重型猎鹰三芯协同](./15-falcon-heavy-multi-booster.md)、[超重助推器返场与回收侧景](./25-super-heavy-v3-flight-16.md)及[星舰上面级分级减机](./13-starship-tower-catch.md#飞船返回与捕获)。
- **月球与返回地球**涵盖嫦娥四号避障、嫦娥五号采样返回、[人工选址与手动对接](./23-lunar-interactive-gameplay.md)及[跳跃式再入](./22-change5-skip-reentry.md)。
- **火星着陆与巡视**可从[停泊降轨开始观看](./24-tianwen1-mars-edl.md#自动飞行观察指南)。小行星任务包括天问二号采样、演练及基于 548 帧重建位姿的历史复盘。
- **发动机尾焰与姿控喷流**见[跨任务推进特效](./12-render-modernization.md#跨任务推进特效)，包括地球、月球、火星和小行星环境下的差异。

## 技术选型

| 维度 | 选择 |
|---|---|
| 构建工具 | Vite |
| 语言 | TypeScript（矢量/四元数运算受益于类型检查） |
| 3D 渲染 | Three.js |
| 物理保真度 | 完整 6-DOF 刚体 |
| 地球任务 | 陆地与海上回收、塔臂和网系捕获、亚轨道双体回收 |
| 动力下降制导 | ZEM/ZEV 最优能量制导 + 点火时刻在线求解 |

## 数据可信度约定

调研数据在文档中按可信度分级标注，实现时不得混淆：

| 标记 | 含义 |
|---|---|
| **[官方]** | SpaceX 官网、FAA/NASA 公开文件明确给出 |
| **[遥测]** | 发射直播实时遥测叠加显示，逐次任务有波动 |
| **[估算]** | 业界普遍引用但无官方确认，或由公开数据反推 |
| **[近似]** | 缺乏公开数据，采用工程经验值或同类构型类比 |
