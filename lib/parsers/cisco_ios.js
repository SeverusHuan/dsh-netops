import {
  firstMatch,
  firstNumber,
  parseFixedWidthRow,
  parseStorage,
  parseUptimeText,
  round,
} from './_common.js'
import { evaluate } from './evaluate.js'

const UNSUPPORTED = /% ?invalid input|unrecognized command|incomplete command|% ?too many arguments/i

export function parse(outputs, profile, thresholds = {}) {
  const version = outputs.version ?? ''
  const inventory = outputs.inventory ?? ''

  const unsupported = []
  for (const [key, text] of Object.entries(outputs ?? {})) {
    if (typeof text === 'string' && UNSUPPORTED.test(text)) unsupported.push(key)
  }

  const model =
    firstMatch(inventory, /PID:\s*([^,\r\n]+?)\s*,/i) ??
    firstMatch(version, /^cisco\s+(\S+)\s+\(/mi)
  const os = firstMatch(version, /Version\s+([^,\r\n]+),/i) ?? firstMatch(version, /Version\s+([^\r\n]+)/i)
  const uptimeHours = parseUptimeText(firstMatch(version, /uptime is ([^\r\n]+)/i) ?? '')

  const cpuMatch = /five seconds:\s*(\d+)%[^;\r\n]*;\s*one minute:\s*(\d+)%[^;\r\n]*;\s*five minutes:\s*(\d+)%/i.exec(
    outputs.cpu ?? '',
  )
  const cpu = {
    last5s: cpuMatch ? Number(cpuMatch[1]) : firstNumber(outputs.cpu, /five seconds:\s*(\d+)%/i),
    last1m: cpuMatch ? Number(cpuMatch[2]) : firstNumber(outputs.cpu, /one minute:\s*(\d+)%/i),
    last5m: cpuMatch ? Number(cpuMatch[3]) : firstNumber(outputs.cpu, /five minutes:\s*(\d+)%/i),
  }

  const memory = parseCiscoMemory(outputs.memory)
  const disk = parseStorage(outputs.flash)

  const env = outputs.environment ?? ''
  const fans = parseEnvBlocks(env, /^FAN\s*(\d+)?\s*(?:is|:)\s*(.+)$/i).map((row) => ({
    id: row.id,
    raw: row.raw,
    state: ciscoState(row.raw),
  }))
  const powers = parseEnvBlocks(env, /^POWER\s*SUPPLY\s*(\d+)?\s*(?:is|:)\s*(.+)$/i).map((row) => ({
    id: row.id,
    raw: row.raw,
    state: ciscoState(row.raw),
  }))

  const tempValue = firstNumber(env, /Temperature Value:\s*(\d+)\s*Degree Celsius/i)
  const temps =
    tempValue === null
      ? []
      : [{ slot: '', sensor: 'Temperature', temperature: tempValue, lower: null, warning: 60, alarm: 70 }]

  const serial =
    firstMatch(inventory, /SN:\s*(\S+)/i) ?? firstMatch(version, /Processor board ID\s+(\S+)/i)
  const deviceName = firstMatch(inventory, /NAME:\s*"([^"]+)"/i)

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

/**
 * show memory statistics 有两种写法：
 *   表头 Total(b) Used(b) + 一行 Processor ...（固定宽度）
 *   "Processor Pool Total: 123456 Used: 65432"
 */
function parseCiscoMemory(text) {
  const value = String(text ?? '')
  const empty = { totalKB: null, usedKB: null, freeKB: null, usedPct: null }

  const pool = /Processor Pool Total:\s*([\d,]+)\s+Used:\s*([\d,]+)/i.exec(value)
  if (pool) {
    const totalBytes = Number(pool[1].replace(/,/g, ''))
    const usedBytes = Number(pool[2].replace(/,/g, ''))
    return bytesToMemory(totalBytes, usedBytes)
  }

  const simple = /^Processor\s+\S+\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)/im.exec(value)
  if (simple) {
    const totalBytes = Number(simple[1].replace(/,/g, ''))
    const usedBytes = Number(simple[2].replace(/,/g, ''))
    return bytesToMemory(totalBytes, usedBytes)
  }

  const headerLine = value.split(/\r?\n/).find((line) => /Total\(b\)/i.test(line) && /Used\(b\)/i.test(line))
  const dataLine = value.split(/\r?\n/).find((line) => /^Processor\s/i.test(line))
  if (headerLine && dataLine) {
    const row = parseFixedWidthRow(headerLine, dataLine)
    const totalKey = Object.keys(row).find((key) => /^Total/i.test(key))
    const usedKey = Object.keys(row).find((key) => /^Used/i.test(key))
    if (totalKey && usedKey) {
      const totalBytes = Number(String(row[totalKey]).replace(/,/g, ''))
      const usedBytes = Number(String(row[usedKey]).replace(/,/g, ''))
      if (Number.isFinite(totalBytes) && Number.isFinite(usedBytes)) return bytesToMemory(totalBytes, usedBytes)
    }
  }

  return empty
}

function bytesToMemory(totalBytes, usedBytes) {
  if (!Number.isFinite(totalBytes) || !Number.isFinite(usedBytes) || totalBytes <= 0) {
    return { totalKB: null, usedKB: null, freeKB: null, usedPct: null }
  }
  return {
    totalKB: Math.round(totalBytes / 1024),
    usedKB: Math.round(usedBytes / 1024),
    freeKB: Math.round((totalBytes - usedBytes) / 1024),
    usedPct: round((usedBytes / totalBytes) * 100),
  }
}

function parseEnvBlocks(text, pattern) {
  const rows = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = pattern.exec(line.trim())
    if (!match) continue
    const raw = (match[2] ?? '').trim()
    if (!raw) continue
    rows.push({ id: match[1] ?? '', raw })
  }
  return rows
}

function ciscoState(raw) {
  const text = String(raw ?? '').toLowerCase()
  if (/not present|absent|fault|fail|error|off/.test(text)) return 'abnormal'
  if (/\bok\b|normal|good/.test(text)) return 'normal'
  return 'unknown'
}
