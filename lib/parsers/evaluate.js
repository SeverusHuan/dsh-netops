/**
 * 三家厂商共用的指标判定：解析器只负责把命令输出变成数字，告警规则都在这里，
 * 保证换厂商后阈值和口径一致。
 */
export function evaluate(metrics, thresholds = {}) {
  const alerts = []
  const notes = []
  const cpu = metrics.cpu ?? {}
  const memory = metrics.memory ?? {}
  const disk = metrics.disk ?? {}
  const fans = metrics.fans ?? []
  const powers = metrics.powers ?? []
  const temps = metrics.temps ?? []
  const uptimeHours = metrics.uptimeHours ?? null

  const cpuLimit = thresholds.cpu ?? 80
  const cpuValue = cpu.last5m ?? cpu.last1m ?? cpu.last5s
  if (cpuValue !== null && cpuValue !== undefined && cpuValue >= cpuLimit) {
    alerts.push({
      severity: cpuValue >= cpuLimit + 10 ? 'critical' : 'warn',
      message: `CPU ${cpuLabel(cpu)} ${cpuValue}%（阈值 ${cpuLimit}%）`,
    })
  }

  const memLimit = thresholds.memory ?? 80
  if (memory.usedPct !== null && memory.usedPct !== undefined && memory.usedPct >= memLimit) {
    alerts.push({
      severity: memory.usedPct >= memLimit + 10 ? 'critical' : 'warn',
      message: `内存使用率 ${memory.usedPct}%（阈值 ${memLimit}%）`,
    })
  }

  const diskLimit = thresholds.disk ?? 85
  if (disk.usedPct !== null && disk.usedPct !== undefined && disk.usedPct >= diskLimit) {
    alerts.push({ severity: 'warn', message: `flash 使用率 ${disk.usedPct}%（阈值 ${diskLimit}%）` })
  }

  for (const fan of fans) {
    if (fan.state !== 'normal') {
      const label = fan.id ? `风扇 ${fan.id}` : '风扇'
      alerts.push({ severity: 'critical', message: `${label} 状态异常：「${fan.raw}」` })
    }
  }
  for (const power of powers) {
    if (power.state !== 'normal') {
      const label = power.id ? `电源 ${power.id}` : '电源'
      alerts.push({ severity: 'critical', message: `${label} 状态异常：「${power.raw}」` })
    }
  }

  for (const temp of temps) {
    const warning = Number(temp.warning ?? temp.upper ?? 65)
    const alarm = Number(temp.alarm ?? 75)
    const reading = Number(temp.temperature)
    if (!Number.isFinite(reading)) continue
    if (reading >= alarm) {
      alerts.push({ severity: 'critical', message: `温度 ${temp.sensor || ''} ${reading}℃ 达到严重阈值 ${alarm}℃` })
    } else if (reading >= warning) {
      alerts.push({ severity: 'warn', message: `温度 ${temp.sensor || ''} ${reading}℃ 超过告警阈值 ${warning}℃` })
    }
  }

  const minUptime = thresholds.uptimeHours ?? 24
  if (uptimeHours !== null && uptimeHours < minUptime) {
    alerts.push({
      severity: 'info',
      message: `运行时长 ${formatHours(uptimeHours)}（< ${minUptime}h），可能刚重启过`,
    })
  }

  if (fans.length === 0) notes.push('没有读到风扇信息（可能是无风扇型号或该命令不受支持）')
  if (powers.length === 0) notes.push('没有读到电源信息')
  if (temps.length === 0) notes.push('没有读到温度信息')

  return { alerts, notes }
}

function cpuLabel(cpu) {
  if (cpu.last5m !== null && cpu.last5m !== undefined) return '5 分钟'
  if (cpu.last1m !== null && cpu.last1m !== undefined) return '1 分钟'
  return '当前'
}

export function formatHours(hours) {
  if (hours === null || hours === undefined) return '-'
  if (hours >= 24) {
    const days = Math.floor(hours / 24)
    return `${days}天${Math.round(hours - days * 24)}小时"`
  }
  return `${Number(hours).toFixed(1)}小时`
}
