import { buildSheet } from './xlsx.js'

export const SHEET_HEADERS = [
  '设备',
  'IP',
  '协议',
  '型号',
  '版本',
  '序列号',
  '运行时长(小时)',
  'CPU(%)',
  '内存(%)',
  '风扇',
  '电源',
  '最高温度(℃)',
  '磁盘(%)',
  '关注项',
]

function fansText(items) {
  if (!Array.isArray(items) || items.length === 0) return '-'
  const normal = items.filter((item) => item.state === 'normal').length
  return `${normal}/${items.length}`
}

function tempText(temps) {
  if (!Array.isArray(temps) || temps.length === 0) return '-'
  return String(Math.max(...temps.map((temp) => temp.temperature)))
}

/** 巡检结果 → Excel（一行一台设备，失败设备也占一行，方便对照） */
export function buildRunSheet({ findings = [], failures = [] } = {}) {
  const rows = [SHEET_HEADERS]

  for (const finding of findings) {
    rows.push([
      finding.hostname || finding.id || '',
      finding.host ?? '',
      finding.protocol ?? '',
      finding.model ?? '',
      finding.os ?? '',
      finding.serial ?? '',
      finding.uptimeHours ?? '',
      finding.cpu?.last5m ?? '',
      finding.memory?.usedPct ?? '',
      fansText(finding.fans),
      fansText(finding.powers),
      tempText(finding.temps),
      finding.disk?.usedPct ?? '',
      (finding.alerts ?? []).map((alert) => alert.message).join('；'),
    ])
  }

  for (const failure of failures) {
    rows.push([
      failure.id ?? '',
      failure.host ?? '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      `失败：${failure.error ?? '未知错误'}`,
    ])
  }

  return buildSheet(rows, {
    sheetName: '巡检结果',
    widths: [16, 16, 8, 20, 22, 18, 14, 10, 10, 10, 10, 14, 10, 46],
  })
}
