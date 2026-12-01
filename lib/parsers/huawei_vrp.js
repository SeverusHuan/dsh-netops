import { firstMatch, firstNumber, parseStorage, parseUptimeText, round } from './_common.js'
import { evaluate } from './evaluate.js'

const UNSUPPORTED = /unrecognized command|invalid input|too many arguments|incomplete command|error:\s*unrecognized/i

export function parse(outputs, profile, thresholds = {}) {
  const version = outputs.version ?? ''
  const inventory = outputs.inventory ?? ''

  const unsupported = []
  for (const [key, text] of Object.entries(outputs ?? {})) {
    if (typeof text === 'string' && UNSUPPORTED.test(text)) unsupported.push(key)
  }

  const model =
    firstMatch(version, /HUAWEI\s+(\S+)\s+(?:Routing Switch|Switch|Router)/i) ??
    firstMatch(version, /VRP.*?\(([A-Za-z0-9-]+)\s+V\d/i) ??
    firstMatch(version, /^(\S+)\s+uptime is/mi)
  const os = firstMatch(version, /Version\s+([^\r\n]+)/i)
  const uptimeHours = parseUptimeText(firstMatch(version, /uptime is ([^\r\n]+)/i) ?? '')

  const cpuCurrent = firstNumber(outputs.cpu, /CPU Usage\s*[:：]\s*(\d+)\s*%/i)
  const cpu = { last5s: null, last1m: null, last5m: cpuCurrent }

  const memPercent = firstNumber(outputs.memory, /Memory Using Percentage Is:\s*(\d+)\s*%/i)
  const memTotalMB = firstNumber(outputs.memory, /System Total Memory Is:\s*(\d+)\s*M/i)
  const memUsedMB = firstNumber(outputs.memory, /Total Memory Used Is:\s*(\d+)\s*M/i)
  const memTotalKB = memTotalMB === null ? null : memTotalMB * 1024
  const memUsedKB = memUsedMB === null ? null : memUsedMB * 1024
  const memory = {
    totalKB: memTotalKB,
    usedKB: memUsedKB,
    freeKB: memTotalKB !== null && memUsedKB !== null ? memTotalKB - memUsedKB : null,
    usedPct:
      memPercent ??
      (memTotalKB !== null && memUsedKB !== null && memTotalKB > 0
        ? round((memUsedKB / memTotalKB) * 100)
        : null),
  }

  const disk = parseStorage(outputs.flash)

  const fans = parseComponents(outputs.fan, 'FAN').map((row) => ({
    id: row.id,
    raw: row.raw,
    state: huaweiState('fan', row.raw),
  }))
  const powers = parseComponents(outputs.power, 'PWR|POWER').map((row) => ({
    id: row.id,
    raw: row.raw,
    state: huaweiState('power', row.raw),
  }))
  const temps = parseHuaweiTemps(outputs.environment)

  const serial =
    firstMatch(inventory, /(?:Device serial number|Serial Number|ESN)\s*[:：]\s*(\S+)/i) ??
    firstMatch(inventory, /\bSN\s*[:：]\s*(\S+)/i)
  const deviceName = firstMatch(inventory, /(?:Device name|Board Type)\s*[:：]\s*(\S+)/i)

  const { alerts, notes } = evaluate({ cpu, memory, disk, fans, powers, temps, uptimeHours }, thresholds)
  if (unsupported.length > 0) notes.push(`以下命令在该设备上不被支持：${unsupported.join('、')}`)

  return {
    model,
    os,
    serial,
    deviceName,
    mac: null,
    uptimeHours: round(uptimeHours, 2),
    cpu,
    memory,
    disk,
    fans,
    powers,
    temps,
    alerts,
    notes,
    unsupported,
  }
}

/** "FAN1  present  [Normal]" / "FAN 1: Normal" → [{id:'1', raw:'present [Normal]'}] */
function parseComponents(text, prefixPattern) {
  const rows = []
  const pattern = new RegExp(`^\\s*(?:${prefixPattern})\\s*(\\d+)?\\b(.*)$`, 'i')
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = pattern.exec(line)
    if (!match) continue
    const raw = (match[2] ?? '').trim()
    if (!raw) continue
    rows.push({ id: match[1] ?? '', raw })
  }
  return rows
}

function huaweiState(kind, raw) {
  const text = String(raw ?? '').toLowerCase()
  if (kind === 'power' && /supply/.test(text)) return 'normal'
  if (/abnormal|fault|fail|error|not present|absent|offline/.test(text)) return 'abnormal'
  if (/normal|present|\bok\b/.test(text)) return 'normal'
  return 'unknown'
}

/**
 * VRP 的温度表格式不统一，两种都认：
 *   "1  Temp  45  0  80"（槽位 传感器 温度 下限 上限）
 *   "Temperature : 45 C"
 */
function parseHuaweiTemps(text) {
  const rows = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue

    const simple = /Temperature\s*[:：]\s*(-?\d+)/i.exec(trimmed)
    if (simple && !/^\d/.test(trimmed)) {
      rows.push({ slot: '', sensor: 'Temperature', temperature: Number(simple[1]), warning: 65, alarm: 75 })
      continue
    }

    const tokens = trimmed.split(/\s+/)
    if (tokens.length < 5) continue
    if (!/^\d+(\/\d+)?$/.test(tokens[0])) continue
    const numbers = tokens.slice(-3)
    if (!numbers.every((token) => /^-?\d+$/.test(token))) continue
    const sensor = tokens.slice(1, -3).join(' ')
    if (!sensor) continue
    rows.push({
      slot: tokens[0],
      sensor,
      temperature: Number(numbers[0]),
      lower: Number(numbers[1]),
      warning: Number(numbers[2]),
      alarm: Number(numbers[2]) + 10,
    })
  }
  return rows
}
