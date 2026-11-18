import zlib from 'node:zlib'

/**
 * 极简 XLSX 读写：只做「一张表 + 纯文本单元格」，不引入任何依赖。
 * - buildSheet(rows) 生成带列宽、表头样式的单表工作簿
 * - readSheet(buffer) 读取第一张表，支持共享字符串 / 内联字符串 / 数字
 * 目标场景是自己给的模板和用户填完的模板，不处理合并单元格、公式、加密等。
 */

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let c = index
    for (let bit = 0; bit < 8; bit += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[index] = c
  }
  return table
})()

function crc32(buffer) {
  let crc = -1
  for (let index = 0; index < buffer.length; index += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[index]) & 0xff]
  }
  return (crc ^ -1) >>> 0
}

export function buildSheet(rows, { sheetName = 'Sheet1', widths = [] } = {}) {
  const sheetRows = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((value, columnIndex) => {
          if (value === null || value === undefined || value === '') return ''
          const ref = `${columnName(columnIndex)}${rowIndex + 1}`
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(value))}</t></is></c>`
        })
        .join('')
      return `<row r="${rowIndex + 1}">${cells}</row>`
    })
    .join('')

  const cols = widths.length
    ? `<cols>${widths
        .map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
        .join('')}</cols>`
    : ''

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData>${cols}</worksheet>`

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`

  return zipStore([
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', rootRels],
    ['xl/workbook.xml', workbook],
    ['xl/_rels/workbook.xml.rels', workbookRels],
    ['xl/worksheets/sheet1.xml', sheet],
  ])
}

export function readSheet(buffer) {
  const entries = unzip(buffer)
  const shared = entries.get('xl/sharedStrings.xml')
  const sharedStrings = shared ? parseSharedStrings(shared.toString('utf8')) : []

  const sheetName = [...entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))[0]

  if (!sheetName) throw new Error('不是有效的 xlsx：找不到工作表')
  return parseSheet(entries.get(sheetName).toString('utf8'), sharedStrings)
}

// ---------------------------------------------------------------- ZIP

function zipStore(files) {
  const chunks = []
  const central = []
  let offset = 0

  for (const [name, content] of files) {
    const nameBytes = Buffer.from(name, 'utf8')
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const crc = crc32(data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)

    chunks.push(local, nameBytes, data)

    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(0x0800, 8)
    header.writeUInt16LE(0, 10)
    header.writeUInt16LE(0, 12)
    header.writeUInt16LE(0, 14)
    header.writeUInt32LE(crc, 16)
    header.writeUInt32LE(data.length, 20)
    header.writeUInt32LE(data.length, 24)
    header.writeUInt16LE(nameBytes.length, 28)
    header.writeUInt16LE(0, 30)
    header.writeUInt16LE(0, 32)
    header.writeUInt16LE(0, 34)
    header.writeUInt16LE(0, 36)
    header.writeUInt32LE(0, 38)
    header.writeUInt32LE(offset, 42)
    central.push(header, nameBytes)

    offset += local.length + nameBytes.length + data.length
  }

  const centralBuffer = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBuffer.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([...chunks, centralBuffer, end])
}

function unzip(buffer) {
  const endIndex = findEndOfCentralDirectory(buffer)
  const total = buffer.readUInt16LE(endIndex + 10)
  const centralOffset = buffer.readUInt32LE(endIndex + 16)

  const entries = new Map()
  let pointer = centralOffset

  for (let index = 0; index < total; index += 1) {
    if (buffer.readUInt32LE(pointer) !== 0x02014b50) break
    const method = buffer.readUInt16LE(pointer + 10)
    const compressedSize = buffer.readUInt32LE(pointer + 20)
    const nameLength = buffer.readUInt16LE(pointer + 28)
    const extraLength = buffer.readUInt16LE(pointer + 30)
    const commentLength = buffer.readUInt16LE(pointer + 32)
    const localOffset = buffer.readUInt32LE(pointer + 42)
    const name = buffer.toString('utf8', pointer + 46, pointer + 46 + nameLength)

    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const raw = buffer.subarray(dataStart, dataStart + compressedSize)

    entries.set(name, method === 0 ? raw : zlib.inflateRawSync(raw))
    pointer += 46 + nameLength + extraLength + commentLength
  }

  return entries
}

function findEndOfCentralDirectory(buffer) {
  const minimum = Math.max(0, buffer.length - 66_000)
  for (let index = buffer.length - 22; index >= minimum; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) return index
  }
  throw new Error('不是有效的 xlsx：找不到 ZIP 目录')
}

// ---------------------------------------------------------------- XML

function parseSharedStrings(xml) {
  const values = []
  const items = xml.match(/<si>[\s\S]*?<\/si>/g) ?? []
  for (const item of items) {
    const texts = item.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? []
    values.push(texts.map((text) => unescapeXml(text.replace(/<[^>]+>/g, ''))).join(''))
  }
  return values
}

function parseSheet(xml, sharedStrings) {
  const rows = []
  const rowMatches = xml.match(/<row[^>]*>[\s\S]*?<\/row>/g) ?? []

  for (const rowXml of rowMatches) {
    const rowNumber = Number(/<row[^>]*\br="(\d+)"/.exec(rowXml)?.[1] ?? rows.length + 1)
    const cells = []
    const cellMatches = rowXml.match(/<c[^>]*>[\s\S]*?<\/c>|<c[^>]*\/>/g) ?? []

    for (const cellXml of cellMatches) {
      const ref = /\br="([A-Z]+)\d+"/.exec(cellXml)?.[1]
      if (!ref) continue
      const column = columnIndex(ref)
      const type = /\bt="([^"]+)"/.exec(cellXml)?.[1]
      cells[column] = cellValue(cellXml, type, sharedStrings)
    }

    rows[rowNumber - 1] = Array.from({ length: cells.length }, (_, index) => cells[index] ?? '')
  }

  return Array.from(rows, (row) => row ?? []).filter((row) => row.some((cell) => String(cell).trim() !== ''))
}

function cellValue(cellXml, type, sharedStrings) {
  if (type === 'inlineStr') {
    const texts = cellXml.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? []
    return texts.map((text) => unescapeXml(text.replace(/<[^>]+>/g, ''))).join('')
  }

  const raw = /<v[^>]*>([\s\S]*?)<\/v>/.exec(cellXml)?.[1]
  if (raw === undefined) return ''
  if (type === 's') {
    const index = Number(raw)
    return sharedStrings[index] ?? ''
  }
  if (type === 'b') return raw === '1' ? 'TRUE' : 'FALSE'
  return unescapeXml(raw)
}

function columnName(index) {
  let value = index + 1
  let name = ''
  while (value > 0) {
    const remainder = (value - 1) % 26
    name = String.fromCharCode(65 + remainder) + name
    value = Math.floor((value - 1) / 26)
  }
  return name
}

function columnIndex(name) {
  let value = 0
  for (const char of name) value = value * 26 + (char.charCodeAt(0) - 64)
  return value - 1
}

function escapeXml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function unescapeXml(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, '&')
}
