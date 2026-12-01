# dsh-netops

Network device inspection for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`).
只读巡检网络设备：CPU、内存、风扇、电源、温度、磁盘、运行时长，SSH 与 Telnet 都支持，
覆盖 **华三（H3C）/ 华为（Huawei）/ 思科（Cisco）**，每次巡检留一份可追溯的报告。

[![dsh-plugin](https://img.shields.io/badge/dsh-plugin-blue)](https://github.com/topics/dsh-plugin)

## 它解决什么

在对话框里说一句「巡检全部设备」，agent 调用插件跑一组只读命令，把每台设备的原始输出落盘，
解析成结构化指标，按阈值挑出关注项，最后给你一张横向对比表和一份 Markdown 报告。

- **只读**：不改任何配置，不进入 system-view。
- **SSH / Telnet 同一份清单**：设备记录里写 `protocol` 即可，Telnet 走 Netmiko 的 telnet 通道。
- **原始输出可复查**：`runs/<runId>/raw/<设备>.json` 保存每条命令的原文，解析出问题能对回去。
- **厂商可扩展**：命令集在 `profiles/<platform>.json`，解析器在 `lib/parsers/<platform>.js`。

## 支持的厂商

| 厂商 | `platform` | 命令风格 | 验证程度 |
|---|---|---|---|
| 华三 H3C | `h3c_comware` | `display version` / `display cpu-usage` | **真机验证**（HCL 上 S5820V2-54QS-GE、S6850） |
| 华为 Huawei | `huawei_vrp` | `display version` / `display cpu-usage` | 解析器用真实格式样本验证，**待真机确认** |
| 思科 Cisco | `cisco_ios` | `show version` / `show processes cpu` | 解析器用真实格式样本验证，**待真机确认** |

单台巡检右上角有「厂商」下拉；批量巡检在 Excel 里多一列「厂商」（填 华三/华为/思科，可留空默认华三）。
同一台设备的命令只跑一次（思科的 `show env all` 同时提供风扇、电源、温度），不同厂商的风扇/电源/温度判定口径统一在 `lib/parsers/evaluate.js`。

解析器回归测试：

```sh
npm test        # node test/parsers.test.mjs，36 项断言
```

`test/fixtures/h3c` 是 HCL 上抓下来的真实输出，`huawei` / `cisco` 是按官方输出格式构造的样本。

## 安装

仓库已声明 `dsh.bundle`，三种装法任选：

```sh
# 1) 从 npm（发布后）
dsh plugin add dsh-netops

# 2) 直接从 GitHub
dsh plugin add github:SeverusHuan/dsh-netops

# 3) 本地目录（开发时）
dsh plugin add /path/to/dsh-netops
```

装好后在 **插件** 页能看到「网络运维（Ansible）」，工具 `netops_devices`、`netops_inspect`、`netops_run_report` 随即可用。

> 运行环境（Python + netmiko）见下一节；**不需要 WSL2 或 Ansible**。

## 运行环境

只需要三样东西，**不需要 WSL2、Ansible 或 Docker**：

| 需要 | 说明 |
|---|---|
| dsh 0.2.2+ | 宿主 |
| Python 3.8+ | Windows 用 <https://www.python.org/downloads/> 的安装包，勾选 *Add python.exe to PATH* |
| netmiko | `python -m pip install netmiko` |

装完插件后先生成环境自检：

```
你：检查一下巡检环境
```

agent 会调用 `netops_doctor` 逐项检查 Python、netmiko、数据目录、设备清单，需要时再测管理地址端口，
缺什么就直接给可复制的修复命令。

> Ansible 是**后续版本的可选执行器**（届时 WSL2 / Linux 跳板机 / Docker 任选其一），不是现在的前置条件；
> 现在这条只读巡检链路完全不经过 Ansible。

## 配置

插件行的 config 只需要 **数据目录**：

```yaml
- id: dsh-netops
  name: dsh-netops
  config:
    rootDir: 'H:\网络问题\netops'
```

机器相关的东西（Python 路径、账号密码）放在数据目录下的 `netops.local.json`，**不进仓库、不进 profile 的 patch**：

```json
{
  "python": "C:\\...\\python.exe",
  "username": "admin",
  "password": "******"
}
```

优先级：环境变量 `NETOPS_PASSWORD` > `netops.local.json` > 插件 config > 内置默认值。

### 设备清单

`<rootDir>/devices.json`：

```json
{
  "devices": [
    { "id": "sw1", "host": "192.168.0.1", "protocol": "ssh", "platform": "h3c_comware", "group": "access" }
  ]
}
```

`protocol` 取 `ssh` 或 `telnet`；`platform` 对应 `profiles/` 里的文件名。

## 使用

```
你：巡检一下全部设备
你：只看核心交换机，用 telnet
你：把刚才那份报告发我
```

对应的工具调用与返回：

| 工具 | 作用 |
|---|---|
| `netops_doctor` | 环境自检（Python / netmiko / 数据目录 / 设备清单 / 可选端口连通性） |
| `netops_devices` | 列出设备清单（id / 地址 / 协议 / 平台 / 分组） |
| `netops_inspect` | 巡检并生成报告；可指定 `devices`、`checks`、`protocol` |
| `netops_run_report` | 读回某次运行的完整报告 |

检查项：`identity`、`uptime`、`cpu`、`memory`、`fan`、`power`、`thermal`、`disk`。
阈值默认 CPU ≥ 80%、内存 ≥ 80%、磁盘 ≥ 85%、运行时长 < 24h 提示，可在 `netops.local.json` 的 `thresholds` 里改。

## 产物

```
<rootDir>/
├─ devices.json
├─ netops.local.json        # 本机配置与凭据
├─ runs/<runId>/
│  ├─ report.md             # 人类可读报告
│  ├─ summary.csv           # 多台横向对比
│  ├─ raw/<设备>.json        # 每条命令的原始输出
│  └─ meta.json
└─ reports/<runId>.md       # 长期留档
```

## 独立巡检面板（可选）

不想开 DSH 也能用：面板是一个本地页面 + 一个 5 KB 启动器，巡检逻辑和插件**完全共用**同一份代码（`lib/inspect.js`），
所以结果、报告、原始输出都落在同一个 `runs/` 目录，DSH 里的 `netops_run_report` 也能读到面板跑出来的报告。

```powershell
# 方式一：直接跑（需要 Node 20+）
node gui/launch.mjs

# 方式二：打包成 exe（Windows 自带 csc，不用装任何打包工具）
powershell -ExecutionPolicy Bypass -File scripts\build-gui.ps1
# 产物：dist\dsh-netops-gui.exe，整个 dist 文件夹可直接复制给别人
```

双击 exe 会：

1. 找到 Node（同目录 `node.exe` > `NETOPS_NODE` > PATH > 常见安装路径）；
2. 在 `127.0.0.1:7681` 起一个只监听本机的服务；
3. 用 Edge 的 app 模式开一个无地址栏窗口。

面板里填 **IP、端口、协议（SSH/Telnet）、用户名、密码**，点「开始巡检」即可；
结果显示型号、版本、运行时长、CPU、内存、风扇、电源、温度、磁盘与关注项，历史记录可点开看完整报告。
关窗口后点页面右上角「退出」结束本地服务。

数据目录优先级：`--root` > 环境变量 `NETOPS_HOME` > `gui/gui.config.json` > `~/dsh-netops`。

### 批量巡检（Excel）

面板里的「批量巡检」卡片：

1. 点 **下载模板**，拿到 `netops-devices-template.xlsx`；
2. 按行填 `IP地址 / 端口 / 用户名 / 密码 / 登录方式 / 厂商`——端口可留空（SSH 默认 22、Telnet 默认 23），
   登录方式填 `ssh` 或 `telnet`；以 `#` 或「说明」开头的行会被忽略，可以当备注；
3. 把文件拖回页面，预览识别结果（有问题的行标红、不参与巡检）；
4. 点 **开始批量巡检**，进度条实时显示完成数，结束后是横向对比表；
5. 一次批量巡检生成**一份**报告，所有设备都在同一个 `runs/<runId>/` 下。

默认并发 3 台（`concurrency`，太激进会被设备限流），一次最多 50 台（`maxDevicesPerRun`）。
表头也能识别英文（`ip / username / password / protocol`）；认不出表头时按列序 A=IP、B=用户名、C=密码、D=登录方式。

### 导出 Excel

- 每次巡检都会自动在 `runs/<runId>/` 下留一份 `result.xlsx`（单台和批量都有）；
- 面板结果区有 **保存为 Excel**：弹系统「另存为」（或直接写进你选的目录）；
- 右上角 **选择保存目录** 用浏览器目录授权，选一次之后所有导出都直接写进去，不再弹窗；
- 列：设备、IP、协议、型号、版本、序列号、运行时长(小时)、CPU(%)、内存(%)、风扇、电源、最高温度(℃)、磁盘(%)、关注项；失败的设备也会占一行，备注里写明失败原因。

> 目录选择用的是 File System Access API，需要 Edge/Chrome 86+ 且页面在 `127.0.0.1`（满足安全上下文）。
> 不支持时自动退回系统「另存为」或浏览器下载。

## 目录结构

```
index.js                 Host 入口（apply / 工具注册）
lib/options.js           配置解析与优先级
lib/store.js             设备清单读取
lib/inspect.js           巡检编排：生成任务 → 执行 → 解析 → 报告
lib/runner.js            起 Python 执行器（ctx.subprocess，失败退回 child_process）
lib/report.js            Markdown / CSV / 摘要表格
lib/parsers/h3c_comware.js  华三：设备输出 → 结构化指标
lib/parsers/huawei_vrp.js   华为：display 系列解析
lib/parsers/cisco_ios.js    思科：show 系列解析
lib/parsers/evaluate.js     三家共用的阈值判定（CPU/内存/磁盘/风扇/电源/温度/运行时长）
lib/parsers/_common.js      解析小工具（uptime、容量、固定宽度表格）
profiles/h3c_comware.json   命令集、登录参数、检查项映射
scripts/netops_runner.py    本地执行器（Netmiko，SSH 与 Telnet）
assets / locale / docs      图标、界面文案、插件详情
```

## 安全

- 巡检只跑只读命令，不需要 enable，也不进配置视图。
- 密码只存在于 `netops.local.json` 与本机进程内存；执行器的临时 job 文件在每次运行后删除，不写进报告。
- 报告只记录指标与非敏感字段；原始输出里如果出现密码（比如配置回显），提交 issue 前请先自查。

## 路线图

- [x] M1 只读巡检（H3C Comware）+ 报告
- [x] 独立巡检面板（exe / 本地页面）
- [x] M1.5 批量巡检（Excel 模板导入 + 并发 + 进度）
- [ ] M2 配置下发：模板 + 变量 → 渲染预览 → 备份 → 串行下发 → 回读
- [ ] M3 配置编写页面（设备清单、模板、预览、运行记录）
- [ ] M4 安全设备网页截图巡检
- [ ] 更多厂商 profile（Huawei VRP、Cisco IOS/NX-OS）

## License

MIT
