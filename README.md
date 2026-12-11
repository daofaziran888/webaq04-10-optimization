# 光缆巡检记录

登记光缆区段与杆塔信息，管理光时域测试与故障定位，生成巡线报告与统计。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 光缆区段 | `segment` | 光缆区段 | 区段编号、起点位置、终点位置 |
| 杆塔记录 | `pole` | 杆塔记录 | 杆塔编号、杆塔类型、经纬坐标 |
| 光时域测试 | `ot` | 光时域测试 | 区段编号、测试波长、衰减值 |
| 接头记录 | `splice` | 接头记录 | 接头编号、接头位置、熔接损耗 |
| 路径变更 | `route` | 路径变更 | 原路径、新路径、变更原因 |
| 故障定位 | `fault` | 故障定位 | 区段编号、断点距离、发现时间 |
| 抢修记录 | `recover` | 抢修记录 | 故障编号、抢修方案、恢复时间 |
| 余量记录 | `margin` | 余量记录 | 区段编号、备缆长度、盘留位置 |
| 仪器台账 | `device` | 仪器台账 | 仪器编号、仪器型号、校准日期 |
| 现场照片 | `photo` | 现场照片 | 照片编号、拍摄对象、杆塔编号 |
| 鸟害记录 | `colony` | 鸟害记录 | 区段编号、鸟粪等级、防护措施 |
| 标识标记 | `posted` | 标识标记 | 标桩编号、标桩类型、位置描述 |
| 巡线合同 | `contract` | 巡线合同 | 合同文档号、巡线范围、服务商名 |
| 巡线安排 | `plan` | 巡线安排 | 区段编号、计划日期、巡线人员 |
| 巡线报告 | `report` | 巡线报告 | 巡线日期、区段编号、发现问题 |
| 资料归档 | `archive` | 资料归档 | 档案编号、归档日期、档案类型 |
| 统计数据 | `stats` | 统计数据 | 统计月份、巡线里程、故障次数 |
| 巡线交接 | `handover` | 巡线交接 | 交出人员、接手人员、交接区段 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `fiber-patrol-desk:entries` 这一项，或调用 `resetModule(模块)`。

## 光时域阈值与故障定位工作台（FT-7 / F-07 场景）

- 两个波长（1310 nm、1550 nm）共用同一异常阈值 **0.35 dB/km**，判定为严格大于：
  `0.35` 判正常，`0.41` 判异常；每条读数按各自实测值独立判定，规则内核在
  `frontend/src/domain/attenuation.ts`（含分批/并发到达的测试编号保留与撤回过滤）。
- `ot` 种子固定 **80 项测量**，末尾两项是同一区段 **FT-7** 的一对读数：
  第 79 行 `1310nm / 0.35 / FT7-OT-1310-01`（正常），
  第 80 行 `1550nm / 0.41 / FT7-OT-1550-01`（异常，生成工单 **F-07** 待办）。
  OT 表新增「阈值判定」列与异常行标识，异常行可「故障受理」直达工作台。
- 故障定位工作台路由为 `/fault`（别名 `/fault-workbench`），通用故障登记台账保留在
  `/fault-records`；工单、回执、经办流转持久化在
  `fiber-patrol-desk:fault-desk:v1`（种子见 `frontend/src/data/fault-desk-seed.ts`，
  状态机在 `frontend/src/domain/fault-desk.ts`，视图在
  `frontend/src/views/FaultWorkbench.vue`）。
- 工作台可「核对检测面板」所报波长/读数/测试编号；F-07 初始为原经办罗砚持单领取、
  核查未完成。OT 记录撤回并补入同区段新的 1550 nm 异常读数后：
  - 原经办可「查证新异常」并「继续当前派工」、登记「接续操作」；
  - 或「交回案头」，由新接手人填写姓名后「新接手人接手」并「查证补测」。
- 领取/接手/核查/交回/派工/接续全部写入回执时间线，旧回执（F-01 ~ F-06）可重新打开
  查看当时接手记录与实际领用测试编号；已撤回读数与 0.35 正常的 1310 读数均不能再被
  核查受理，重开回执本身不新增核查记录。
- 场景规则回归测试：`cd frontend && npm test`（`tests/fault-desk.test.ts`）。
- 390 × 844 正式构建几何验收：`npm run build && npm run preview` 后，
  `/ot` 中 FT-7 的 0.41 异常行页首坐标校准为 4351 px；`/fault` 选中 FT-7 后
  异常读数与接续操作均在页首下 850 px 以内。
