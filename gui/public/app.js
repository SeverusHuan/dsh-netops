const $ = (id) => document.getElementById(id)

const state = {
  status: null,
  lastRun: null,
  running: false,
  saveDir: null,
  lastPayload: null,
  lastBatch: null,
}

init()

async function init() {
  wire()
  try {
    const status = await getJson('/api/status')
    state.status = status
    renderEnv(status)
    renderChecks(status.checks ?? [])
    if (status.username) $('username').value = status.username
    renderRuns(status.runs ?? [])
  } catch (error) {
    showError(`连接本地面板失败：${error.message}`)
  }
}

function wire() {
  $('run').addEventListener('click', runInspect)
  $('refresh').addEventListener('click', refreshRuns)
  $('open-report').addEventListener('click', () => state.lastRun && showReport(state.lastRun))
  $('closeReport').addEventListener('click', () => $('reportDialog').close())
  $('quit').addEventListener('click', quit)
  $('protocol').addEventListener('change', () => {
    $('port').placeholder = $('protocol').value === 'telnet' ? '23' : '22'
  })
  $('history').addEventListener('click', (event) => {
    const row = event.target.closest('.run')
    if (row) showReport(row.dataset.run)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('input') && !state.running) runInspect()
  })

  $('download-template').addEventListener('click', () => {
    window.location.href = '/api/template.xlsx'
  })
  $('pick').addEventListener('click', () => $('file').click())
  $('file').addEventListener('change', (event) => {
    const file = event.target.files?.[0]
    if (file) importFile(file)
    event.target.value = ''
  })
  $('run-batch').addEventListener('click', runBatch)
  $('pick-dir').addEventListener('click', chooseSaveDir)
  $('save-excel').addEventListener('click', () => saveCurrentExcel('single'))
  $('save-batch-excel').addEventListener('click', () => saveCurrentExcel('batch'))

  const dropzone = $('dropzone')
  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault()
    dropzone.classList.add('drag')
  })
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'))
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault()
    dropzone.classList.remove('drag')
    const file = event.dataTransfer?.files?.[0]
    if (file) importFile(file)
  })
}

function renderEnv(status) {
  const env = $('env')
  env.textContent = ''
  $('version').textContent = `v${status.version}`
  env.append(chip(`Python`, true), chip('netmiko', true), chip(status.rootDir, true))
  if (!status.devices || status.devices.length === 0) {
    env.append(chip('设备清单未配置', false))
  }
}

function chip(text, ok) {
  const span = document.createElement('span')
  span.className = `chip ${ok ? 'ok' : 'bad'}`
  span.textContent = text
  span.title = text
  return span
}

function renderChecks(checks) {
  const box = $('checks')
  box.textContent = ''
  for (const check of checks) {
    const label = document.createElement('label')
    label.className = 'check'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.value = check.id
    input.checked = true
    label.append(input, document.createTextNode(check.label))
    box.append(label)
  }
}

function selectedChecks() {
  const picked = [...document.querySelectorAll('#checks input:checked')].map((input) => input.value)
  return picked.length > 0 ? picked : undefined
}

async function runInspect() {
  if (state.running) return
  const host = $('host').value.trim()
  if (!host) {
    showError('请填写设备 IP 地址')
    $('host').focus()
    return
  }

  const body = {
    host,
    port: $('port').value.trim() || undefined,
    protocol: $('protocol').value,
    platform: $('platform').value,
    username: $('username').value.trim(),
    password: $('password').value,
    checks: selectedChecks(),
  }

  setRunning(true)
  hideError()
  $('hint').className = 'hint'
  $('hint').textContent = '巡检中…（每台大约 10 秒）'

  try {
    const data = await postJson('/api/inspect', body)
    state.lastRun = data.runId
    renderResult(data)
    await refreshRuns()
  } catch (error) {
    showError(error.message)
  } finally {
    setRunning(false)
    $('hint').textContent = ''
  }
}

function setRunning(running) {
  state.running = running
  $('run').disabled = running
  $('run').textContent = running ? '巡检中…' : '开始巡检'
}

function renderResult(data) {
  $('result').classList.remove('hidden')
  if (data?.runId) {
    state.lastPayload = { runId: data.runId, findings: data.findings ?? [], failures: data.failures ?? [] }
  }
  const finding = (data.findings && data.findings[0]) ?? null

  $('r-name').textContent = finding ? (finding.hostname || finding.id) : '巡检失败'
  const seconds = (data.elapsedMs / 1000).toFixed(1)
  $('r-meta').textContent = finding
    ? `${finding.host} · ${finding.protocol} · 用时 ${seconds}s · ${data.runId}`
    : `${data.runId} · 用时 ${seconds}s`

  const tilesBox = $('tiles')
  tilesBox.textContent = ''
  const alertsBox = $('alerts')
  alertsBox.textContent = ''

  if (!finding) {
    const failure = (data.failures && data.failures[0]) || (data.runnerErrors && { error: data.runnerErrors[0] })
    showError(failure?.error || '没有拿到任何巡检数据')
    $('paths').textContent = ''
    return
  }

  const limits = state.status?.thresholds ?? { cpu: 80, memory: 80, disk: 85 }
  tilesBox.append(
    tile('型号', finding.model ?? '-'),
    tile('版本', finding.os ?? '-'),
    tile('运行时长', uptime(finding.uptimeHours)),
    tile('CPU', pct(finding.cpu?.last5m), level(finding.cpu?.last5m, limits.cpu, limits.cpu - 12)),
    tile('内存', pct(finding.memory?.usedPct), level(finding.memory?.usedPct, limits.memory, limits.memory - 12)),
    tile('风扇', fans(finding.fans)),
    tile('电源', fans(finding.powers)),
    tile('最高温度', maxTemp(finding.temps), tempLevel(finding.temps)),
    tile('磁盘', pct(finding.disk?.usedPct), level(finding.disk?.usedPct, limits.disk, limits.disk - 10)),
  )

  for (const alert of finding.alerts ?? []) {
    const row = document.createElement('div')
    row.className = `alert ${alert.severity}`
    const tag = document.createElement('span')
    tag.className = 'tag'
    tag.textContent = { critical: '严重', warn: '告警', info: '提示' }[alert.severity] ?? alert.severity
    const text = document.createElement('span')
    text.textContent = alert.message
    row.append(tag, text)
    alertsBox.append(row)
  }

  const paths = $('paths')
  paths.textContent = ''
  const code = document.createElement('code')
  code.textContent = data.reportPath
  paths.append(document.createTextNode('报告：'), code)
}

function tile(key, value, tone = '') {
  const box = document.createElement('div')
  box.className = `tile ${tone}`.trim()
  const k = document.createElement('div')
  k.className = 'k'
  k.textContent = key
  const v = document.createElement('div')
  v.className = 'v'
  v.textContent = value
  box.append(k, v)
  return box
}

function level(value, bad, warn) {
  if (value === null || value === undefined) return ''
  if (value >= bad) return 'bad'
  if (value >= warn) return 'warn'
  return 'good'
}

function tempLevel(temps) {
  if (!temps || temps.length === 0) return ''
  const worst = temps.reduce((acc, temp) => (temp.temperature > acc.temperature ? temp : acc), temps[0])
  if (worst.temperature >= worst.alarm) return 'bad'
  if (worst.temperature >= worst.warning) return 'warn'
  return 'good'
}

function pct(value) {
  return value === null || value === undefined ? '-' : `${value}%`
}

function uptime(hours) {
  if (hours === null || hours === undefined) return '-'
  if (hours >= 24) {
    const days = Math.floor(hours / 24)
    return `${days}天${Math.round(hours - days * 24)}小时`
  }
  return `${Number(hours).toFixed(1)}小时`
}

function fans(items) {
  if (!items || items.length === 0) return '-'
  const normal = items.filter((item) => item.state === 'normal').length
  return `${normal}/${items.length}`
}

function maxTemp(temps) {
  if (!temps || temps.length === 0) return '-'
  return `${Math.max(...temps.map((temp) => temp.temperature))}℃`
}

async function refreshRuns() {
  const data = await getJson('/api/runs')
  renderRuns(data.runs ?? [])
}

function renderRuns(runs) {
  const box = $('history')
  box.textContent = ''
  if (!runs || runs.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'empty'
    empty.textContent = '还没有巡检记录'
    box.append(empty)
    return
  }
  for (const run of runs) {
    const row = document.createElement('div')
    row.className = 'run'
    row.dataset.run = run.runId

    const when = document.createElement('span')
    when.className = 'when'
    when.textContent = formatTime(run.startedAt) || run.runId

    const badge = document.createElement('span')
    const failed = Number(run.failed ?? 0)
    badge.className = `badge ${failed > 0 ? 'bad' : 'ok'}`
    badge.textContent = failed > 0 ? `${failed} 台失败` : '成功'

    const count = document.createElement('span')
    count.className = 'when'
    count.textContent = run.devices?.length ? run.devices.join('，') : ''

    row.append(when, count, badge)
    box.append(row)
  }
}

async function showReport(runId) {
  try {
    const data = await getJson(`/api/runs/${encodeURIComponent(runId)}`)
    $('reportTitle').textContent = runId
    $('reportBody').textContent = data.report ?? '（空）'
    $('reportDialog').showModal()
  } catch (error) {
    showError(`读取报告失败：${error.message}`)
  }
}

async function quit() {
  try {
    await postJson('/api/quit', {})
  } catch {
    // 服务已经退出也无所谓
  }
  window.close()
}

function formatTime(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function showError(message) {
  const box = $('error')
  box.textContent = message
  box.classList.remove('hidden')
}

function hideError() {
  const box = $('error')
  box.textContent = ''
  box.classList.add('hidden')
}

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: 'application/json' } })
  return parse(response)
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return parse(response)
}

async function parse(response) {
  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (!response.ok) throw new Error(data?.error ?? `请求失败（HTTP ${response.status}）`)
  return data
}

/* ---------------- 批量巡检 ---------------- */

const batch = { devices: [], errors: [], timer: null }

async function importFile(file) {
  if (!/\.xlsx$/i.test(file.name)) {
    showError('请选择 .xlsx 文件（模板里的「下载模板」可以直接用）')
    return
  }
  $('batch-hint').textContent = '解析中…'
  try {
    const buffer = await file.arrayBuffer()
    const data = await upload('/api/devices/import', buffer)
    batch.devices = Array.isArray(data.devices) ? data.devices : []
    batch.errors = Array.isArray(data.errors) ? data.errors : []
    renderPreview()
  } catch (error) {
    showError(`导入失败：${error.message}`)
  } finally {
    $('batch-hint').textContent = ''
  }
}

function renderPreview() {
  const summary = $('import-summary')
  summary.classList.remove('hidden')
  summary.className = 'notice'
  summary.textContent = ''

  const ok = document.createElement('span')
  ok.className = batch.devices.length ? 'ok' : 'bad'
  ok.textContent = `识别到 ${batch.devices.length} 台设备`
  summary.append(ok)

  if (batch.errors.length > 0) {
    const bad = document.createElement('span')
    bad.className = 'bad'
    bad.textContent = `${batch.errors.length} 行被跳过`
    summary.append(bad)
  }

  const wrap = $('preview-wrap')
  const table = $('preview')
  table.textContent = ''
  wrap.classList.toggle('hidden', batch.devices.length === 0 && batch.errors.length === 0)

  const thead = document.createElement('thead')
  thead.append(
    rowEl(
      ['th', 'th', 'th', 'th', 'th', 'th', 'th'],
      ['行', 'IP 地址', '端口', '厂商', '用户名', '登录方式', '状态'],
    ),
  )
  const tbody = document.createElement('tbody')

  for (const device of batch.devices) {
    const tr = rowEl(
      ['td', 'td', 'td', 'td', 'td', 'td', 'td'],
      [
        device.row,
        device.host,
        device.port ?? '默认',
        platformLabel(device.platform),
        device.username,
        device.protocol,
        '待巡检',
      ],
    )
    tbody.append(tr)
  }

  for (const error of batch.errors) {
    const tr = rowEl(
      ['td', 'td', 'td', 'td', 'td', 'td', 'td'],
      [error.row, error.host ?? '-', '-', '-', '-', '-', error.message],
    )
    tr.className = 'row-bad'
    tbody.append(tr)
  }

  table.append(thead, tbody)
  $('run-batch').disabled = batch.devices.length === 0
}

async function runBatch() {
  if (batch.devices.length === 0) return
  $('run-batch').disabled = true
  $('batch-hint').textContent = '启动中…'
  $('batch-table').textContent = ''
  $('batch-wrap').classList.add('hidden')
  $('batch-alerts').textContent = ''
  hideError()

  try {
    const data = await postJson('/api/inspect-batch', {
      devices: batch.devices,
      checks: selectedChecks(),
    })
    setProgress(0, data.total)
    $('progress').classList.remove('hidden')
    pollBatch(data.batchId)
  } catch (error) {
    showError(error.message)
    $('run-batch').disabled = false
    $('batch-hint').textContent = ''
  }
}

function pollBatch(batchId) {
  if (batch.timer) clearInterval(batch.timer)
  batch.timer = setInterval(async () => {
    try {
      const job = await getJson(`/api/batch/${encodeURIComponent(batchId)}`)
      setProgress(job.completed, job.total)
      if (job.status === 'running') {
        $('batch-hint').textContent = `巡检中… ${job.completed}/${job.total}`
        return
      }

      clearInterval(batch.timer)
      batch.timer = null
      $('batch-hint').textContent = ''
      $('run-batch').disabled = false

      if (job.status === 'error') {
        showError(`批量巡检失败：${job.error}`)
        return
      }

      renderBatchResults(job)
    } catch (error) {
      clearInterval(batch.timer)
      batch.timer = null
      $('run-batch').disabled = false
      showError(`查询进度失败：${error.message}`)
    }
  }, 1200)
}

function setProgress(completed, total) {
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0
  $('bar').style.width = `${pct}%`
}

function renderBatchResults(job) {
  state.lastBatch = job
  $('save-batch-excel').disabled = false
  const table = $('batch-table')
  table.textContent = ''
  const thead = document.createElement('thead')
  thead.append(
    rowEl(
      ['th', 'th', 'th', 'th', 'th', 'th', 'th', 'th', 'th', 'th', 'th'],
      ['设备', 'IP', '厂商', '型号', '运行时长', 'CPU', '内存', '风扇', '温度', '磁盘', '关注'],
    ),
  )
  const tbody = document.createElement('tbody')

  for (const finding of job.findings ?? []) {
    const tr = rowEl(
      ['td', 'td', 'td', 'td', 'td', 'td', 'td', 'td', 'td', 'td', 'td'],
      [
        finding.hostname || finding.id,
        finding.host,
        platformLabel(finding.platform),
        finding.model ?? '-',
        uptime(finding.uptimeHours),
        pct(finding.cpu?.last5m),
        pct(finding.memory?.usedPct),
        fans(finding.fans),
        maxTemp(finding.temps),
        pct(finding.disk?.usedPct),
        String(finding.alerts?.length ?? 0),
      ],
    )
    if ((finding.alerts?.length ?? 0) > 0) tr.className = 'clickable'
    tr.addEventListener('click', () => job.runId && showReport(job.runId))
    tbody.append(tr)
  }

  for (const failure of job.failures ?? []) {
    const tr = rowEl(
      ['td', 'td', 'td', 'td', 'td', 'td', 'td', 'td', 'td', 'td', 'td'],
      [failure.id, failure.host, '-', '-', '-', '-', '-', '-', '-', '-', failure.error],
    )
    tr.className = 'row-bad'
    tbody.append(tr)
  }

  table.append(thead, tbody)
  $('batch-wrap').classList.remove('hidden')

  const alerts = $('batch-alerts')
  alerts.textContent = ''
  for (const finding of job.findings ?? []) {
    for (const alert of finding.alerts ?? []) {
      const item = document.createElement('div')
      item.className = `alert ${alert.severity}`
      const tag = document.createElement('span')
      tag.className = 'tag'
      tag.textContent = { critical: '严重', warn: '告警', info: '提示' }[alert.severity] ?? alert.severity
      const text = document.createElement('span')
      text.textContent = `${finding.hostname || finding.id}：${alert.message}`
      item.append(tag, text)
      alerts.append(item)
    }
  }

  if (job.reportPath) {
    const paths = document.createElement('div')
    paths.className = 'paths'
    const code = document.createElement('code')
    code.textContent = job.reportPath
    const button = document.createElement('button')
    button.className = 'ghost'
    button.textContent = '查看报告'
    button.addEventListener('click', () => showReport(job.runId))
    paths.append(document.createTextNode('报告：'), code, button)
    alerts.append(paths)
  }
}

function rowEl(tags, cells) {
  const tr = document.createElement('tr')
  cells.forEach((value, index) => {
    const cell = document.createElement(tags[index] ?? 'td')
    cell.textContent = String(value ?? '')
    tr.append(cell)
  })
  return tr
}

async function upload(url, buffer) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    body: buffer,
  })
  return parse(response)
}

/* ---------------- 导出 Excel ---------------- */

async function chooseSaveDir() {
  if (typeof window.showDirectoryPicker !== 'function') {
    showError('这个浏览器不支持「选择目录」（需要 Edge/Chrome 86+）；不选也没关系，保存时会走系统另存为/下载')
    return
  }
  try {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' })
    state.saveDir = handle
    $('save-dir').textContent = `保存到：${handle.name}`
  } catch (error) {
    if (error?.name !== 'AbortError') showError(`选择目录失败：${error.message}`)
  }
}

async function saveCurrentExcel(kind) {
  const payload = kind === 'batch' ? state.lastBatch : state.lastPayload
  if (!payload || !payload.runId) {
    showError('还没有可保存的巡检结果')
    return
  }

  const filename = `巡检_${payload.runId}.xlsx`
  try {
    const blob = await fetchExcel(payload)
    const saved = await writeBlob(blob, filename)
    if (saved) $('save-dir').textContent = `已保存：${saved}`
  } catch (error) {
    if (error?.name === 'AbortError') return
    showError(`保存失败：${error.message}`)
  }
}

async function fetchExcel(payload) {
  const response = await fetch('/api/export.xlsx', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      runId: payload.runId,
      findings: payload.findings ?? [],
      failures: payload.failures ?? [],
    }),
  })
  if (!response.ok) {
    let message = `导出失败（HTTP ${response.status}）`
    try {
      const data = await response.json()
      if (data?.error) message = data.error
    } catch {}
    throw new Error(message)
  }
  return response.blob()
}

async function writeBlob(blob, filename) {
  if (state.saveDir) {
    const handle = await state.saveDir.getFileHandle(filename, { create: true })
    const writable = await handle.createWritable()
    await writable.write(blob)
    await writable.close()
    return `${state.saveDir.name}\\${filename}`
  }

  if (typeof window.showSaveFilePicker === 'function') {
    const handle = await window.showSaveFilePicker({
      suggestedName: filename,
      types: [
        {
          description: 'Excel 工作簿',
          accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] },
        },
      ],
    })
    const writable = await handle.createWritable()
    await writable.write(blob)
    await writable.close()
    return handle.name
  }

  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
  return filename
}

const PLATFORM_LABELS = { h3c_comware: '华三', huawei_vrp: '华为', cisco_ios: '思科' }
function platformLabel(id) { return PLATFORM_LABELS[id] ?? id ?? '-' }
