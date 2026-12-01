import {
  firstMatch,
  firstNumber,
  parseStatusTable,
  parseStorage,
  parseTemperatureTable,
  parseUptimeText,
  round,
  statusOf,
} from './_common.js'
import { evaluate } from './evaluate.js'

const UNSUPPORTED = /unrecognized command|invalid input|% ?too many arguments|incomplete command/i

export function parse(outputs, profile, thresholds = {}) {
  const version = outputs.version ?? ''
  const board = outputs.board ?? ''
  const inventory = outputs.inventory ?? ''

  const unsupported = []
  for (const [key, text] of Object.entries(outputs ?? {})) {
    if (typeof text === 'string' && UNSUPPORTED.test(text)) unsupported.push(key)
  }

  const model =
    firstMatch(version, /BOARD TYPE:\s*(\S+)/) ??
    firstMatch(version, /H3C\s+(\S+)\s+uptime is/) ??
    firstMatch(board, /^\s*\d+\s+(\S+)\s+(?:Master|Standby|Slave)/m)
  const os = firstMatch(version, /H3C Comware Software, Version\s*([^\r\n]+)/)
  const uptimeHours = parseUptimeText(firstMatch(version, /uptime is ([^\r\n]+)/) ?? '')

  const cpu = {
    last5s: firstNumber(outputs.cpu, /(\d+)\s*%\s*in last 5 seconds/i),
    last1m: firstNumber(outputs.cpu, /(\d+)\s*%\s*in last 1 minute/i),
    last5m: firstNumber(outputs.cpu, /(\d+)\s*%\s*in last 5 minutes/i),
  }

  const memMatch = /^\s*Mem:\s+(\d+)\s+(\d+)\s+(\d+)/m.exec(outputs.memory ?? '')
  const memory = memMatch
    ? {
        totalKB: Number(memMatch[1]),
        usedKB: Number(memMatch[2]),
        freeKB: Number(memMatch[3]),
        usedPct: Number(memMatch[1]) > 0 ? round((Number(memMatch[2]) / Number(memMatch[1])) * 100) : null,
      }
    : { totalKB: null, usedKB: null, freeKB: null, usedPct: null }

  const disk = parseStorage(outputs.flash)

  const fans = parseStatusTable(outputs.fan).map((row) => ({ id: row.id, raw: row.raw, state: statusOf(row.raw) }))
  const powers = parseStatusTable(outputs.power).map((row) => ({ id: row.id, raw: row.raw, state: statusOf(row.raw) }))
  const temps = parseTemperatureTable(outputs.environment)

  const serial = firstMatch(inventory, /DEVICE_SERIAL_NUMBER:\s*(\S+)/)
  const deviceName = firstMatch(inventory, /DEVICE_NAME:\s*(\S+)/)
  const mac = firstMatch(inventory, /MAC_ADDRESS:\s*(\S+)/)

  const { alerts, notes } = evaluate(
    { cpu, memory, disk, fans, powers, temps, uptimeHours },
    thresholds,
  )
  if (unsupported.length > 0) notes.push(`以下命令在该设备上不被支持：${unsupported.join('、')}`)

  return {
    model,
    os,
    serial,
    deviceName,
    mac,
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
