# Changelog

## 0.5.0 — 多厂商巡检

- 支持 **华三 Comware / 华为 VRP / 思科 IOS**：新增 `profiles/huawei_vrp.json`、`profiles/cisco_ios.json` 与对应解析器
- 面板单台表单新增「厂商」下拉；Excel 批量模板新增「厂商」列（华三 / 华为 / 思科，可留空默认华三）
- 告警判定抽到 `lib/parsers/evaluate.js`，三家共用同一套阈值口径
- 同一台设备的相同命令只跑一次，输出按 `aliases` 分发（思科 `show env all` 同时提供风扇/电源/温度）
- 新增解析器回归测试：`npm test`（36 项断言；华三用真实设备输出，华为/思科按官方格式样本）

## 0.4.1 — 导出 Excel

- 面板：单台结果与批量结果都可以「保存为 Excel」，右上角可选保存目录（File System Access API，回退到另存为/下载）
- 每次巡检自动在 `runs/<runId>/` 写入 `result.xlsx`
- 导出列：设备、IP、协议、型号、版本、序列号、运行时长、CPU、内存、风扇、电源、最高温度、磁盘、关注项

## 0.4.0 — 批量巡检（Excel）

- 面板新增批量巡检：下载模板 → 填表 → 拖回页面预览 → 并发执行 → 进度条 → 横向对比表
- 零依赖 xlsx 读写（`lib/xlsx.js`），支持共享字符串与内联字符串
- 执行器支持并发（默认 3 台）与逐台进度文件

## 0.3.0 — 独立巡检面板

- `gui/`：本地面板（仅监听 127.0.0.1）+ 5 KB 启动器 `dist/dsh-netops-gui.exe`（Edge app 模式打开）
- 单台巡检表单、最近巡检记录、报告查看
- 解析器修复：uptime 单复数（`1 hour`）、报告设备名优先显示主机名

## 0.2.1 — 环境自检

- 新增 `netops_doctor`：检查 Python / netmiko / 数据目录 / 设备清单 /（可选）管理地址端口连通性，并给出修复命令

## 0.2.0 — 运行时长

- 巡检项新增 `uptime`；表格与报告展示运行时长
- 支持临时设备（不写入设备清单）

## 0.1.0 — 初始版本

- DSH 插件：`netops_devices` / `netops_inspect` / `netops_run_report`
- 华三 Comware 巡检（CPU、内存、风扇、电源、温度、磁盘、身份），SSH 与 Telnet
- 每次巡检生成 `report.md`、`summary.csv`、`raw/*.json`
