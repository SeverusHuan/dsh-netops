export function firstMatch(text, pattern) {
  const match = pattern.exec(text ?? '')
  return match && match[1] !== undefined ? String(match[1]).trim() : null
}

export function firstNumber(text, pattern) {
  const match = pattern.exec(text ?? '')
  return match && match[1] !== undefined ? Number(match[1]) : null
}

/** "Device Info on Slot 1:\nDevice ID.  Status\n 1   Normal" → [{id, raw}] */
export function parseStatusTable(text) {
  const rows = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    if (/device\s*id\.?\s*status/i.test(line)) continue
    const match = /^\s*(\d+)\s+(\S.*?)\s*$/.exec(line)
    if (!match) continue
    rows.push({ id: match[1], raw: match[2] })
  }
  return rows
}

export function statusOf(raw) {
  const text = String(raw ?? '').trim().toLowerCase()
  if (!text) return 'unknown'
  if (/abnormal|fault|fail|error|critical|not present|absent|offline/.test(text)) return 'abnormal'
  if (/normal|present|good|\bok\b/.test(text)) return 'normal'
  return 'unknown'
}

/**
 * 温度表：列宽靠空格对齐，传感器名里也可能有空格，所以按 token 切：
 * 第一个 token 是槽位，最后 4 个数字是 温度/下限/告警/严重，中间是传感器名。
 */
export function parseTemperatureTable(text) {
  const rows = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!/^-{3,}\s*$/.test(line.trim()) && !line.trim()) continue
    const tokens = line.trim().split(/\s+/)
    if (tokens.length < 6) continue
    if (!/^\d+(\/\d+)?$/.test(tokens[0])) continue
    const numbers = tokens.slice(-4)
    if (!numbers.every((token) => /^-?\d+$/.test(token))) continue
    const sensor = tokens.slice(1, -4).join(' ')
    if (!sensor) continue
    rows.push({
      slot: tokens[0],
      sensor,
      temperature: Number(numbers[0]),
      lower: Number(numbers[1]),
      warning: Number(numbers[2]),
      alarm: Number(numbers[3]),
    })
  }
  return rows
}

export function round(value, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/** "12 weeks, 3 days, 4 hours, 5 minutes" / "1 week, 2 days" → 小时数 */
export function parseUptimeText(text) {
  const value = String(text ?? '')
  const unit = (pattern) => {
    const match = pattern.exec(value)
    return match ? Number(match[1]) : 0
  }
  const weeks = unit(/(\d+)\s*weeks?/i)
  const days = unit(/(\d+)\s*days?/i)
  const hours = unit(/(\d+)\s*hours?/i)
  const minutes = unit(/(\d+)\s*minutes?/i)
  if (weeks + days + hours + minutes === 0) return null
  return weeks * 168 + days * 24 + hours + minutes / 60
}

const SIZE_UNIT_KB = { '': 1, k: 1, kb: 1, m: 1024, mb: 1024, g: 1024 * 1024, gb: 1024 * 1024, t: 1024 * 1024 * 1024 }

function toKB(number, unit) {
  const factor = SIZE_UNIT_KB[String(unit ?? '').toLowerCase()] ?? 1
  return Math.round(Number(String(number).replace(/,/g, '')) * factor)
}

/**
 * 各家 flash / 磁盘占用写法不一样，统一成 KB。
 * 已覆盖：H3C「N KB total (M KB free)」、Cisco「N bytes total (M bytes free)」、
 * 华为/通用「Total: 1G Used: 512M」「Total space: 1024M, Free space: 512M」。
 */
export function parseStorage(text) {
  const empty = { totalKB: null, freeKB: null, usedPct: null }
  const value = String(text ?? '')

  let match = /([\d,]+)\s*KB\s+total\s*\(\s*([\d,]+)\s*KB\s+free\s*\)/i.exec(value)
  if (match) {
    const totalKB = Number(match[1].replace(/,/g, ''))
    const freeKB = Number(match[2].replace(/,/g, ''))
    return { totalKB, freeKB, usedPct: totalKB > 0 ? round(((totalKB - freeKB) / totalKB) * 100) : null }
  }

  match = /([\d,]+)\s*bytes\s+total\s*\(\s*([\d,]+)\s*bytes\s+free\s*\)/i.exec(value)
  if (match) {
    const totalKB = Math.round(Number(match[1].replace(/,/g, '')) / 1024)
    const freeKB = Math.round(Number(match[2].replace(/,/g, '')) / 1024)
    return { totalKB, freeKB, usedPct: totalKB > 0 ? round(((totalKB - freeKB) / totalKB) * 100) : null }
  }

  const totalMatch = /(?:total(?:\s+space|\s+capacity)?|total\s+memory)\s*[:：]?\s*([\d,]+)\s*([KMGT]?)B?/i.exec(value)
  const usedMatch = /used(?:\s+space)?\s*[:：]?\s*([\d,]+)\s*([KMGT]?)B?/i.exec(value)
  const freeMatch = /(?:free(?:\s+space|\s+capacity)?|available)\s*[:：]?\s*([\d,]+)\s*([KMGT]?)B?/i.exec(value)

  if (totalMatch) {
    const totalKB = toKB(totalMatch[1], totalMatch[2])
    let usedKB = usedMatch ? toKB(usedMatch[1], usedMatch[2]) : null
    let freeKB = freeMatch ? toKB(freeMatch[1], freeMatch[2]) : null
    if (usedKB === null && freeKB !== null) usedKB = totalKB - freeKB
    if (freeKB === null && usedKB !== null) freeKB = totalKB - usedKB
    if (totalKB > 0 && usedKB !== null) {
      return { totalKB, freeKB, usedPct: round((usedKB / totalKB) * 100) }
    }
  }

  return empty
}

/** 固定宽度表格：按表头里每列起始位置切数据行（Cisco 的 show memory statistics 用） */
export function parseFixedWidthRow(headerLine, dataLine) {
  const columns = []
  const regex = /\S+/g
  let match
  while ((match = regex.exec(headerLine)) !== null) columns.push({ name: match[0], start: match.index })
  const row = {}
  columns.forEach((column, index) => {
    const end = index + 1 < columns.length ? columns[index + 1].start : dataLine.length
    row[column.name] = dataLine.slice(column.start, end).trim()
  })
  return row
}
