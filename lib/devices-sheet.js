import { buildSheet, readSheet } from './xlsx.js'

export const TEMPLATE_HEADERS = ['IP地址', '端口', '用户名', '密码', '登录方式', '厂商']

export const PLATFORM_LABELS = {
  h3c_comware: '华三',
  huawei_vrp: '华为',
  cisco_ios: '思科',
}

const PLATFORM_ALIASES = {
  h3c_comware: ['h3c', 'h3c_comware', 'comware', '华三', '新华三', 'h3c comware'],
  huawei_vrp: ['huawei', 'huawei_vrp', 'vrp', '华为'],
  cisco_ios: ['cisco', 'cisco_ios', 'ios', '思科', 'ios-xe', 'iosxe'],
}

const NOTES = [
  '说明：一行一台设备；端口可留空（SSH 默认 22，Telnet 默认 23）；登录方式填 ssh 或 telnet。',
  '说明：厂商填 华三 / 华为 / 思科（也可以写 h3c / huawei / cisco），留空按华三处理。',
  '说明：以 # 或「说明」开头的行会被忽略，可以当备注用。',
]

export function buildTemplate() {
  const rows = [
    TEMPLATE_HEADERS,
    ['192.168.0.1', '22', 'admin', '你的密码', 'ssh', '华三'],
    ['192.168.1.2', '23', 'admin', '你的密码', 'telnet', '华三'],
    ['10.0.0.1', '22', 'admin', '你的密码', 'ssh', '华为'],
    ['10.0.1.1', '22', 'admin', '你的密码', 'ssh', '思科'],
    [],
    ...NOTES.map((note) => [note]),
  ]
  return buildSheet(rows, { sheetName: '巡检设备', widths: [20, 8, 18, 18, 12, 10] })
}

const HEADER_ALIASES = {
  host: ['ip', 'ip地址', '地址', '管理地址', '设备地址', 'host', 'hostname', 'ipaddress'],
  port: ['端口', 'port'],
  username: ['用户名', '用户', '账号', 'user', 'username'],
  password: ['密码', '口令', 'password', 'pass', 'pwd'],
  protocol: ['登录方式', '协议', '连接方式', '方式', 'protocol', 'login', 'type'],
  platform: ['厂商', '厂家', '品牌', 'platform', 'vendor', '厂商型号'],
}

/**
 * 把 Excel 行变成设备记录。表头按中英文别名匹配，认不出表头就按列序
 * （A=IP, B=用户名, C=密码, D=登录方式, E=厂商）。
 */
export function parseDeviceSheet(buffer) {
  const rows = readSheet(buffer)
  if (rows.length === 0) throw new Error('表格是空的')

  const headerIndex = rows.findIndex((row) => {
    const cells = row.map((cell) => normalizeHeader(cell))
    return cells.some((cell) => HEADER_ALIASES.host.includes(cell)) && cells.length >= 2
  })

  const columns =
    headerIndex >= 0
      ? mapColumns(rows[headerIndex])
      : { host: 0, username: 1, password: 2, protocol: 3, platform: 4 }
  const startRow = headerIndex >= 0 ? headerIndex + 1 : 0

  const devices = []
  const errors = []

  for (let index = startRow; index < rows.length; index += 1) {
    const row = rows[index]
    const rowNumber = index + 1
    const first = String(row[columns.host] ?? '').trim()
    if (!first || first.startsWith('#') || first.startsWith('说明')) continue

    const record = {
      host: first,
      port: cell(row, columns.port) || undefined,
      username: cell(row, columns.username) || 'admin',
      password: cell(row, columns.password),
      protocol: normalizeProtocol(cell(row, columns.protocol)),
      platform: cell(row, columns.platform) || 'h3c_comware',
      row: rowNumber,
    }

    const problem = validate(record)
    if (problem) {
      errors.push({ row: rowNumber, host: record.host, message: problem })
      continue
    }

    devices.push(record)
  }

  if (devices.length === 0 && errors.length === 0) {
    throw new Error('表格里没有识别到设备，检查一下表头是否为 IP地址 / 用户名 / 密码 / 登录方式 / 厂商')
  }

  return { devices, errors }
}

export function normalizePlatform(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (!text) return 'h3c_comware'
  for (const [platform, aliases] of Object.entries(PLATFORM_ALIASES)) {
    if (platform === text || aliases.includes(text)) return platform
  }
  return null
}

export function platformLabel(platform) {
  return PLATFORM_LABELS[platform] ?? platform ?? '华三'
}

function mapColumns(headerRow) {
  const columns = {}
  headerRow.forEach((cellValue, index) => {
    const header = normalizeHeader(cellValue)
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (columns[field] === undefined && aliases.includes(header)) columns[field] = index
    }
  })
  if (columns.host === undefined) columns.host = 0
  if (columns.username === undefined) columns.username = 1
  if (columns.password === undefined) columns.password = 2
  if (columns.protocol === undefined) columns.protocol = 3
  if (columns.platform === undefined) columns.platform = 4
  return columns
}

function normalizeHeader(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s:：()（）]/g, '')
}

function cell(row, index) {
  if (index === undefined) return ''
  return String(row[index] ?? '').trim()
}

function normalizeProtocol(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (text === '' || text === 'ssh') return 'ssh'
  if (text === 'telnet') return 'telnet'
  return text
}

function validate(record) {
  if (!/^[A-Za-z0-9._:-]+$/.test(record.host)) return `IP 地址格式看起来不对：${record.host}`
  if (record.port !== undefined && !/^\d+$/.test(String(record.port))) return `端口不是数字：${record.port}`
  if (record.port !== undefined && (Number(record.port) < 1 || Number(record.port) > 65535)) return `端口超出范围：${record.port}`
  if (record.protocol !== 'ssh' && record.protocol !== 'telnet') return `登录方式只能是 ssh 或 telnet：${record.protocol}`
  if (!record.username) return '用户名为空'
  const platform = normalizePlatform(record.platform)
  if (platform === null) return `厂商只能是 华三 / 华为 / 思科：${record.platform}`
  record.platform = platform
  return null
}
