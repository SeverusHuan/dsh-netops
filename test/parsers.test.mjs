import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyAliases, commandsFor } from '../lib/inspect.js'
import { parse as parseCisco } from '../lib/parsers/cisco_ios.js'
import { parse as parseH3C } from '../lib/parsers/h3c_comware.js'
import { parse as parseHuawei } from '../lib/parsers/huawei_vrp.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const thresholds = { cpu: 80, memory: 80, disk: 85, uptimeHours: 24 }

let failed = 0
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : `：得到 ${JSON.stringify(actual)}，期望 ${JSON.stringify(expected)}`}`)
}

function profile(name) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles', `${name}.json`), 'utf8'))
}

function fixtures(vendor) {
  const dir = path.join(HERE, 'fixtures', vendor)
  const outputs = {}
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.txt')) continue
    outputs[path.basename(file, '.txt')] = fs.readFileSync(path.join(dir, file), 'utf8')
  }
  return outputs
}

// ---------------------------------------------------------------- 华三（真实 HCL 设备输出）
console.log('=== 华三 Comware（真实设备输出） ===')
const h3cProfile = profile('h3c_comware')
const h3c = parseH3C(fixtures('h3c'), h3cProfile, thresholds)
check('型号', h3c.model, 'S5820V2-54QS-GE')
check('CPU 5 分钟', h3c.cpu.last5m, 6)
check('内存使用率', h3c.memory.usedPct, 77.3)
check('风扇状态', h3c.fans.map((fan) => fan.state), ['normal', 'normal'])
check('电源状态', h3c.powers.map((power) => power.state), ['normal', 'normal'])
check('最高温度', Math.max(...h3c.temps.map((temp) => temp.temperature)), 44)
check('序列号', h3c.serial, 'DPPMWWB76')
check('运行时长 > 0', h3c.uptimeHours > 0, true)

// ---------------------------------------------------------------- 华为
console.log('\n=== 华为 VRP（构造样本） ===')
const huaweiProfile = profile('huawei_vrp')
const huawei = parseHuawei(fixtures('huawei'), huaweiProfile, thresholds)
check('型号', huawei.model, 'S5720-28X-SI-AC')
check('版本', huawei.os, '5.170 (S5720 V200R011C10SPC600)')
check('CPU', huawei.cpu.last5m, 12)
check('内存使用率', huawei.memory.usedPct, 50)
check('风扇状态', huawei.fans.map((fan) => fan.state), ['normal', 'normal'])
check('电源状态（Supply 视为正常）', huawei.powers.map((power) => power.state), ['normal'])
check('温度', huawei.temps[0].temperature, 45)
check('磁盘使用率', huawei.disk.usedPct, 50)
check('序列号', huawei.serial, '210235G7JXYZ')
check('运行时长', Math.round(huawei.uptimeHours), 2092)
check('没有异常告警', huawei.alerts.length, 0)

// ---------------------------------------------------------------- 思科
console.log('\n=== 思科 IOS（构造样本） ===')
const ciscoProfile = profile('cisco_ios')
const cisco = parseCisco(applyAliases(fixtures('cisco'), ciscoProfile), ciscoProfile, thresholds)
check('型号', cisco.model, 'WS-C2960-24TT-L')
check('版本', cisco.os, '15.0(2)SE11')
check('CPU 5 秒 / 1 分 / 5 分', [cisco.cpu.last5s, cisco.cpu.last1m, cisco.cpu.last5m], [5, 6, 7])
check('内存使用率', cisco.memory.usedPct, 19)
check('风扇状态', cisco.fans.map((fan) => fan.state), ['normal', 'normal'])
check('电源状态', cisco.powers.map((power) => power.state), ['normal'])
check('温度', cisco.temps[0].temperature, 32)
check('磁盘使用率', cisco.disk.usedPct, 64.9)
check('序列号', cisco.serial, 'FOC1234X5YZ')
check('没有异常告警', cisco.alerts.length, 0)

// ---------------------------------------------------------------- profile 一致性
console.log('\n=== 命令与别名 ===')
check('思科 fan/power/thermal 只跑一次 show env all', commandsFor(ciscoProfile, ['fan', 'power', 'thermal']), ['environment'])
check('思科全量去重后 6 条命令', commandsFor(ciscoProfile, ['identity', 'uptime', 'cpu', 'memory', 'fan', 'power', 'thermal', 'disk']).length, 6)
check('华三全量 9 条命令', commandsFor(h3cProfile, ['identity', 'uptime', 'cpu', 'memory', 'fan', 'power', 'thermal', 'disk']).length, 9)
check('别名把 fan 指向 environment', Boolean(applyAliases({ environment: 'x' }, ciscoProfile).fan), true)

const profileDir = path.join(ROOT, 'profiles')
for (const file of fs.readdirSync(profileDir)) {
  if (!file.endsWith('.json')) continue
  const spec = JSON.parse(fs.readFileSync(path.join(profileDir, file), 'utf8'))
  const missing = []
  for (const [checkName, keys] of Object.entries(spec.checks ?? {})) {
    for (const key of keys) if (!spec.commands?.[key]) missing.push(`${checkName}→${key}`)
  }
  check(`${file} 的检查项都指向已定义的命令`, missing, [])
}

console.log(`\n${failed === 0 ? '全部通过' : `${failed} 项失败`}`)
process.exit(failed === 0 ? 0 : 1)
