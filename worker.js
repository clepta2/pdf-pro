const VERSION = '2.0.1';
const H = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Expose-Headers': 'ETag, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Scope',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-PDF-Pro-Version': VERSION
};
const MAX_BODY = 2097152;
const MAX_IMAGE = 786432;
const MAX_IMAGES_TOTAL = 1572864;
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60000;
const MAX_BUCKETS = 10000;
const buckets = new Map();

class InputError extends Error {
  constructor(message, field) {
    super(message);
    this.field = field;
  }
}

function rateHeaders(rate) {
  if (!rate) return {};
  return {
    'X-RateLimit-Limit': String(RATE_LIMIT),
    'X-RateLimit-Remaining': String(rate.remaining),
    'X-RateLimit-Reset': String(Math.ceil(rate.reset / 1000)),
    'X-RateLimit-Scope': 'isolate'
  };
}

function json(data, status = 200, extra = {}, rate = null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...H,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status >= 400 ? 'no-store' : 'private, no-store',
      ...rateHeaders(rate),
      ...extra
    }
  });
}

function limit(req, cost = 1) {
  const ip = req.headers.get('cf-connecting-ip') || 'anon';
  const now = Date.now();
  let bucket = buckets.get(ip);
  if (!bucket || now >= bucket.reset) {
    bucket = { count: 0, reset: now + RATE_WINDOW_MS };
    buckets.delete(ip);
    buckets.set(ip, bucket);
  }
  bucket.count += Math.max(1, cost);
  if (buckets.size > MAX_BUCKETS) {
    for (const [key, value] of buckets) {
      if (now >= value.reset) buckets.delete(key);
      if (buckets.size <= MAX_BUCKETS) break;
    }
    while (buckets.size > MAX_BUCKETS) buckets.delete(buckets.keys().next().value);
  }
  return {
    allowed: bucket.count <= RATE_LIMIT,
    remaining: Math.max(0, RATE_LIMIT - bucket.count),
    reset: bucket.reset,
    retryAfter: Math.max(1, Math.ceil((bucket.reset - now) / 1000))
  };
}

async function readBodyCapped(req) {
  if (!req.body) return { raw: '', bytes: 0, tooLarge: false };
  const reader = req.body.getReader();
  const chunks = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BODY) {
      try { await reader.cancel(); } catch {}
      return { raw: '', bytes, tooLarge: true };
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { raw: new TextDecoder().decode(merged), bytes, tooLarge: false };
}

// WinAnsi: preserva acentos latinos como escape octal no stream.
function esc(value) {
  let out = '';
  for (const ch of String(value ?? '')) {
    const c = ch.codePointAt(0);
    if (ch === '\\') out += '\\\\';
    else if (ch === '(') out += '\\(';
    else if (ch === ')') out += '\\)';
    else if (c >= 0x20 && c <= 0x7e) out += ch;
    else if (c >= 0xa0 && c <= 0xff) out += '\\' + c.toString(8).padStart(3, '0');
    else if ('–—'.includes(ch)) out += '-';
    else if ('“”'.includes(ch)) out += '"';
    else if ('‘’'.includes(ch)) out += "'";
    else if (ch === '•') out += '-';
    else if (ch === '\t') out += '  ';
  }
  return out;
}

function text(value, max = 4000) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') throw new InputError('valor de texto invalido');
  return String(value).slice(0, max);
}

function object(value, field) {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new InputError('objeto invalido', field);
  return value;
}

function array(value, field, max) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new InputError('lista invalida', field);
  if (value.length > max) throw new InputError(`limite de ${max} itens excedido`, field);
  return value;
}

function color(value, fallback) {
  const raw = String(value || '').trim();
  const match = raw.match(/^#?([0-9a-f]{6})$/i);
  const hex = match ? match[1] : fallback.replace('#', '');
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
}

function rgb(value, fallback = '#111827') {
  return color(value, fallback).map(n => n.toFixed(3)).join(' ');
}

function charWidth(ch, size, bold = false) {
  let factor = 0.52;
  if (ch === ' ') factor = 0.28;
  else if ("ilIjtfr.,:;|'!".includes(ch)) factor = 0.30;
  else if ('mwMW@%'.includes(ch)) factor = 0.86;
  else if (/[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(ch)) factor = 0.68;
  else if (/[0-9]/.test(ch)) factor = 0.556;
  else if ('-–—/\\()[]{}'.includes(ch)) factor = 0.36;
  return factor * size * (bold ? 1.04 : 1);
}

function textWidth(value, size, bold = false) {
  return [...String(value)].reduce((sum, ch) => sum + charWidth(ch, size, bold), 0);
}

function wrapWidth(value, maxWidth, size, bold = false) {
  const source = String(value ?? '').replace(/\r/g, '');
  const result = [];
  for (const paragraph of source.split('\n')) {
    const clean = paragraph.replace(/[ \t]+/g, ' ').trim();
    if (!clean) {
      result.push('');
      continue;
    }
    let current = '';
    for (const word of clean.split(' ')) {
      if (textWidth(word, size, bold) > maxWidth) {
        if (current) result.push(current);
        current = '';
        let chunk = '';
        for (const ch of word) {
          if (chunk && textWidth(chunk + ch, size, bold) > maxWidth) {
            result.push(chunk);
            chunk = ch;
          } else chunk += ch;
        }
        current = chunk;
        continue;
      }
      const candidate = current ? `${current} ${word}` : word;
      if (current && textWidth(candidate, size, bold) > maxWidth) {
        result.push(current);
        current = word;
      } else current = candidate;
    }
    if (current) result.push(current);
  }
  return result.length ? result : [''];
}

function wrapChars(value, max) {
  const clean = String(value).replace(/\s+/g, ' ').trim();
  if (!clean) return [''];
  const lines = [];
  let current = '';
  for (const word of clean.split(' ')) {
    if (word.length > max) {
      if (current) lines.push(current);
      current = '';
      for (let i = 0; i < word.length; i += max) lines.push(word.slice(i, i + max));
      continue;
    }
    if (current && current.length + 1 + word.length > max) {
      lines.push(current);
      current = word;
    } else current = current ? `${current} ${word}` : word;
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function ascii(value) {
  return new TextEncoder().encode(value);
}

function buildPdf(objects, infoObject) {
  const parts = [ascii('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')];
  const offsets = [];
  let length = parts[0].length;
  objects.forEach((object, index) => {
    offsets[index] = length;
    const head = ascii(`${index + 1} 0 obj\n${object.dict}\n`);
    parts.push(head);
    length += head.length;
    if (object.stream) {
      const streamHead = ascii('stream\n');
      const streamTail = ascii('\nendstream\n');
      parts.push(streamHead, object.stream, streamTail);
      length += streamHead.length + object.stream.length + streamTail.length;
    }
    const tail = ascii('endobj\n');
    parts.push(tail);
    length += tail.length;
  });
  const xref = length;
  const trailer = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${infoObject ? ` /Info ${infoObject} 0 R` : ''} >>\nstartxref\n${xref}\n%%EOF`;
  parts.push(ascii(trailer));
  return concatBytes(parts);
}

// Formato antigo, mantido para nao quebrar quem ja usa titulo + linhas.
function legacyPdf(title, lines) {
  const titleLines = wrapChars(title, 52).slice(0, 3);
  const body = [];
  for (const line of lines.slice(0, 2000)) body.push(...wrapChars(line, 92));
  const pages = [];
  let index = 0;
  let first = true;
  while (index < body.length || first) {
    const capacity = first ? 38 : 42;
    pages.push(body.slice(index, index + capacity));
    index += capacity;
    first = false;
    if (pages.length >= 60) break;
  }
  const objects = [
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: `<< /Type /Pages /Kids [${pages.map((_, p) => `${4 + p * 2} 0 R`).join(' ')}] /Count ${pages.length} >>` },
    { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' }
  ];
  pages.forEach((pageLines, page) => {
    let content = 'BT 50 800 Td ';
    if (page === 0) {
      content += '/F1 16 Tf ' + titleLines.map((line, j) => `${j ? '0 -20 Td ' : ''}(${esc(line)}) Tj`).join(' ') + ' /F1 11 Tf 0 -26 Td ';
    } else content += '/F1 11 Tf ';
    content += pageLines.map((line, j) => `${j ? '0 -19 Td ' : ''}(${esc(line)}) Tj`).join(' ') + ' ET';
    objects.push({ dict: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + page * 2} 0 R >>` });
    objects.push({ dict: `<< /Length ${content.length} >>`, stream: ascii(content) });
  });
  return buildPdf(objects);
}

function decodeBase64(value, field) {
  let raw = text(value, MAX_BODY).trim();
  const dataUrl = raw.match(/^data:image\/(png|jpeg|jpg);base64,([\s\S]+)$/i);
  if (dataUrl) raw = dataUrl[2];
  else if (/^https?:\/\//i.test(raw)) throw new InputError('imagem por URL nao e aceita; envie base64 ou data URL', field);
  raw = raw.replace(/\s/g, '');
  if (!raw || raw.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw new InputError('imagem base64 invalida', field);
  }
  let binary;
  try {
    binary = atob(raw);
  } catch {
    throw new InputError('imagem base64 invalida', field);
  }
  if (binary.length > MAX_IMAGE) throw new InputError('imagem acima de 768 KB', field);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function streamBytes(stream) {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(bytes) {
  return streamBytes(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')));
}

async function deflate(bytes) {
  return streamBytes(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate')));
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

async function parsePng(bytes, field) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || signature.some((value, i) => bytes[i] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let ihdr = null;
  let palette = null;
  const idat = [];
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.slice(offset + 4, offset + 8));
    const start = offset + 8;
    const end = start + length;
    if (end + 4 > bytes.length) throw new InputError('PNG truncado', field);
    if (type === 'IHDR') {
      ihdr = {
        width: view.getUint32(start),
        height: view.getUint32(start + 4),
        bits: bytes[start + 8],
        colorType: bytes[start + 9],
        interlace: bytes[start + 12]
      };
    } else if (type === 'PLTE') palette = bytes.slice(start, end);
    else if (type === 'IDAT') idat.push(bytes.slice(start, end));
    else if (type === 'IEND') break;
    offset = end + 4;
  }
  if (!ihdr || !idat.length) throw new InputError('PNG sem dados de imagem', field);
  const { width, height, bits, colorType, interlace } = ihdr;
  if (!width || !height || width > 6000 || height > 6000 || width * height > 8000000) {
    throw new InputError('dimensoes da imagem fora do limite', field);
  }
  if (interlace) throw new InputError('PNG entrelacado nao suportado; exporte sem entrelace', field);
  const data = concatBytes(idat);
  const base = { width, height, filter: 'FlateDecode' };

  if ([0, 2, 3].includes(colorType)) {
    let colorSpace;
    let colors;
    if (colorType === 0) {
      colorSpace = '/DeviceGray';
      colors = 1;
    } else if (colorType === 2) {
      if (![8, 16].includes(bits)) throw new InputError('profundidade PNG nao suportada', field);
      colorSpace = '/DeviceRGB';
      colors = 3;
    } else {
      if (!palette || palette.length % 3) throw new InputError('PNG indexado sem paleta valida', field);
      const maxIndex = palette.length / 3 - 1;
      const lookup = [...palette].map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase();
      colorSpace = `[/Indexed /DeviceRGB ${maxIndex} <${lookup}>]`;
      colors = 1;
    }
    return {
      ...base,
      stream: data,
      dict: `/ColorSpace ${colorSpace} /BitsPerComponent ${bits} /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent ${bits} /Columns ${width} >>`
    };
  }

  if (![4, 6].includes(colorType) || ![8, 16].includes(bits)) {
    throw new InputError('tipo de PNG nao suportado', field);
  }
  const channels = colorType === 6 ? 4 : 2;
  const bytesPerSample = bits / 8;
  const pixelBytes = channels * bytesPerSample;
  const rowBytes = width * pixelBytes;
  const expected = height * (rowBytes + 1);
  if (expected > 20000000) throw new InputError('imagem descomprimida acima do limite', field);
  let inflated;
  try { inflated = await inflate(data); } catch { throw new InputError('PNG corrompido', field); }
  if (inflated.length < expected) throw new InputError('PNG truncado', field);
  const rows = new Uint8Array(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (rowBytes + 1)];
    const source = y * (rowBytes + 1) + 1;
    const target = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const left = x >= pixelBytes ? rows[target + x - pixelBytes] : 0;
      const up = y ? rows[target - rowBytes + x] : 0;
      const upperLeft = y && x >= pixelBytes ? rows[target - rowBytes + x - pixelBytes] : 0;
      let value = inflated[source + x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += Math.floor((left + up) / 2);
      else if (filter === 4) value += paeth(left, up, upperLeft);
      else if (filter !== 0) throw new InputError('filtro PNG invalido', field);
      rows[target + x] = value & 255;
    }
  }
  const colorChannels = channels - 1;
  const colorData = new Uint8Array(width * height * colorChannels);
  const alphaData = new Uint8Array(width * height);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const source = pixel * pixelBytes;
    for (let channel = 0; channel < colorChannels; channel++) {
      colorData[pixel * colorChannels + channel] = rows[source + channel * bytesPerSample];
    }
    alphaData[pixel] = rows[source + colorChannels * bytesPerSample];
  }
  return {
    ...base,
    stream: await deflate(colorData),
    alphaStream: await deflate(alphaData),
    dict: `/ColorSpace ${colorType === 6 ? '/DeviceRGB' : '/DeviceGray'} /BitsPerComponent 8 /Filter /FlateDecode`
  };
}

function parseJpeg(bytes, field) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker >= 0xd0 && marker <= 0xd7) {
      offset += 2;
      continue;
    }
    const length = (bytes[offset + 2] << 8) + bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) throw new InputError('JPEG truncado', field);
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      const bits = bytes[offset + 4];
      const height = (bytes[offset + 5] << 8) + bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) + bytes[offset + 8];
      const components = bytes[offset + 9];
      if (!width || !height || width > 6000 || height > 6000 || width * height > 8000000) {
        throw new InputError('dimensoes da imagem fora do limite', field);
      }
      if (bits !== 8 || ![1, 3].includes(components)) throw new InputError('JPEG nao suportado; use 8 bits em cinza ou RGB', field);
      return {
        width,
        height,
        stream: bytes,
        dict: `/ColorSpace ${components === 1 ? '/DeviceGray' : '/DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode`
      };
    }
    offset += 2 + length;
  }
  throw new InputError('JPEG sem quadro de imagem', field);
}

async function parseImage(input, field) {
  const source = typeof input === 'string' ? { dados: input } : object(input, field);
  const raw = source.dados ?? source.base64 ?? source.dataUrl ?? source.data_url ?? source.imagem;
  if (!raw) throw new InputError('imagem sem dados base64', field);
  const bytes = decodeBase64(raw, field);
  const image = await parsePng(bytes, field) || parseJpeg(bytes, field);
  if (!image) throw new InputError('formato de imagem nao suportado; use PNG ou JPEG', field);
  return {
    ...image,
    bytes: bytes.length,
    caption: text(source.legenda ?? source.caption ?? '', 300),
    requestedWidth: Number(source.largura ?? source.width) || 0,
    requestedHeight: Number(source.altura ?? source.height) || 0
  };
}

function normalizeFields(value, field = 'campos') {
  if (!value) return [];
  if (Array.isArray(value)) {
    return array(value, field, 60).map((item, index) => {
      if (Array.isArray(item)) return { label: text(item[0], 120), value: text(item[1], 1000) };
      const entry = object(item, `${field}[${index}]`);
      return {
        label: text(entry.rotulo ?? entry.label ?? entry.nome ?? '', 120),
        value: text(entry.valor ?? entry.value ?? '', 1000)
      };
    }).filter(entry => entry.label || entry.value);
  }
  const entries = Object.entries(object(value, field));
  if (entries.length > 60) throw new InputError('limite de 60 campos excedido', field);
  return entries.map(([label, value]) => ({ label: text(label, 120), value: text(value, 1000) }));
}

function normalizeTable(value, field = 'tabela') {
  const table = object(value, field);
  const rawColumns = array(table.colunas ?? table.columns ?? table.cabecalhos ?? table.headers, `${field}.colunas`, 12);
  const rawRows = array(table.linhas ?? table.rows ?? table.itens ?? table.items, `${field}.linhas`, 2000);
  if (!rawColumns.length && rawRows.length && Array.isArray(rawRows[0])) {
    rawColumns.push(...rawRows[0].map((_, index) => `Coluna ${index + 1}`));
  }
  if (!rawColumns.length) throw new InputError('tabela sem colunas', field);
  const columns = rawColumns.map((column, index) => {
    if (typeof column === 'string') return { title: text(column, 120), weight: 1, align: 'left' };
    const entry = object(column, `${field}.colunas[${index}]`);
    const alignRaw = String(entry.alinhamento ?? entry.align ?? '').toLowerCase();
    return {
      title: text(entry.titulo ?? entry.title ?? entry.nome ?? entry.rotulo ?? `Coluna ${index + 1}`, 120),
      weight: Math.min(10, Math.max(0.2, Number(entry.largura ?? entry.width ?? entry.peso ?? 1) || 1)),
      align: ['right', 'direita'].includes(alignRaw) ? 'right' : ['center', 'centro'].includes(alignRaw) ? 'center' : 'left'
    };
  });
  const rows = rawRows.map((row, rowIndex) => {
    let cells;
    if (Array.isArray(row)) cells = row;
    else {
      const entry = object(row, `${field}.linhas[${rowIndex}]`);
      cells = columns.map(column => entry[column.title] ?? entry[column.title.toLowerCase()] ?? '');
      if (cells.every(cell => cell === '')) cells = Object.values(entry);
    }
    return columns.map((_, index) => text(cells[index] ?? '', 1000));
  });
  let totals = table.totais ?? table.totals ?? table.rodape;
  if (totals && !Array.isArray(totals)) totals = Object.values(object(totals, `${field}.totais`));
  return {
    title: text(table.titulo ?? table.title ?? '', 160),
    columns,
    rows,
    totals: totals ? array(totals, `${field}.totais`, 12).map(cell => text(cell, 300)) : null,
    zebra: table.zebra !== false,
    repeatHeader: table.repetirCabecalho !== false && table.repeatHeader !== false
  };
}

const PAGE_SIZES = {
  a4: [595.28, 841.89],
  a5: [419.53, 595.28],
  carta: [612, 792],
  letter: [612, 792]
};

class Layout {
  constructor(input, images) {
    const page = object(input.pagina ?? input.page, 'pagina');
    const sizeName = String(page.tamanho ?? page.size ?? 'A4').toLowerCase();
    const size = PAGE_SIZES[sizeName];
    if (!size) throw new InputError('tamanho de pagina nao suportado; use A4, A5 ou Carta', 'pagina.tamanho');
    const landscape = ['paisagem', 'landscape', 'horizontal'].includes(String(page.orientacao ?? page.orientation ?? '').toLowerCase());
    [this.width, this.height] = landscape ? [size[1], size[0]] : size;
    this.margin = Math.min(90, Math.max(24, Number(page.margem ?? page.margin) || 42));
    this.contentWidth = this.width - this.margin * 2;
    const theme = object(input.tema ?? input.theme, 'tema');
    this.primary = theme.primaria ?? theme.primary ?? '#2563eb';
    this.textColor = theme.texto ?? theme.text ?? '#111827';
    this.muted = theme.suave ?? theme.muted ?? '#64748b';
    this.header = object(input.cabecalho ?? input.header, 'cabecalho');
    this.footer = object(input.rodape ?? input.footer, 'rodape');
    this.images = images;
    this.pages = [];
    this.ops = [];
    this.hasHeader = Boolean(
      this.header.empresa || this.header.nome || this.header.titulo || this.header.subtitulo ||
      this.header.texto || this.header.logoImage
    );
    this.top = this.height - this.margin - (this.hasHeader ? 58 : 0);
    this.bottom = this.margin + 28;
    this.y = this.top;
  }

  newPage() {
    if (this.pages.length >= 60) throw new InputError('documento acima de 60 paginas');
    this.pages.push(this.ops);
    this.ops = [];
    this.y = this.top;
  }

  ensure(height) {
    if (height > this.top - this.bottom) return;
    if (this.y - height < this.bottom) this.newPage();
  }

  rect(x, y, width, height, fill, stroke) {
    const ops = [];
    if (fill) ops.push(`${rgb(fill)} rg`);
    if (stroke) ops.push(`${rgb(stroke)} RG 0.7 w`);
    ops.push(`${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
    this.ops.push(ops.join(' '));
  }

  line(x1, y1, x2, y2, stroke = '#cbd5e1', width = 0.7) {
    this.ops.push(`${rgb(stroke)} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  }

  drawText(value, x, y, options = {}) {
    const size = options.size || 10;
    const font = options.bold ? 'F2' : options.italic ? 'F3' : 'F1';
    const width = textWidth(value, size, options.bold);
    let drawX = x;
    if (options.align === 'center') drawX = x + ((options.width || 0) - width) / 2;
    if (options.align === 'right') drawX = x + (options.width || 0) - width;
    this.ops.push(`BT /${font} ${size} Tf ${rgb(options.color || this.textColor)} rg ${drawX.toFixed(2)} ${y.toFixed(2)} Td (${esc(value)}) Tj ET`);
  }

  paragraph(value, options = {}) {
    const size = options.size || 10.5;
    const leading = options.leading || size * 1.45;
    const lines = wrapWidth(value, options.width || this.contentWidth, size, options.bold);
    for (const line of lines) {
      this.ensure(leading);
      this.y -= leading;
      this.drawText(line, options.x ?? this.margin, this.y, { ...options, size });
    }
    this.y -= options.after ?? 6;
  }

  heading(value, level = 1) {
    const size = level === 1 ? 20 : level === 2 ? 14 : 11.5;
    const lines = wrapWidth(value, this.contentWidth, size, true);
    this.ensure(lines.length * size * 1.3 + 10);
    for (const line of lines) {
      this.y -= size * 1.3;
      this.drawText(line, this.margin, this.y, { size, bold: true, color: level === 1 ? this.primary : this.textColor });
    }
    this.y -= level === 1 ? 8 : 5;
  }

  fields(fields, columns = 2) {
    if (!fields.length) return;
    const gap = 14;
    const columnWidth = (this.contentWidth - gap * (columns - 1)) / columns;
    for (let i = 0; i < fields.length; i += columns) {
      const group = fields.slice(i, i + columns);
      const prepared = group.map(field => ({
        ...field,
        labelLines: wrapWidth(field.label.toUpperCase(), columnWidth - 16, 7.5, true),
        valueLines: wrapWidth(field.value || '-', columnWidth - 16, 10)
      }));
      const height = Math.max(...prepared.map(field => 18 + field.labelLines.length * 10 + field.valueLines.length * 13)) + 8;
      this.ensure(height);
      const top = this.y;
      prepared.forEach((field, index) => {
        const x = this.margin + index * (columnWidth + gap);
        this.rect(x, top - height, columnWidth, height, '#f8fafc', '#e2e8f0');
        let cursor = top - 16;
        for (const line of field.labelLines) {
          this.drawText(line, x + 8, cursor, { size: 7.5, bold: true, color: this.muted });
          cursor -= 10;
        }
        cursor -= 2;
        for (const line of field.valueLines) {
          this.drawText(line, x + 8, cursor, { size: 10 });
          cursor -= 13;
        }
      });
      this.y -= height + 8;
    }
  }

  table(table) {
    if (table.title) this.heading(table.title, 3);
    const totalWeight = table.columns.reduce((sum, column) => sum + column.weight, 0);
    const widths = table.columns.map(column => this.contentWidth * column.weight / totalWeight);
    const drawRow = (cells, options = {}) => {
      const size = options.header ? 8.5 : 9;
      const wrapped = cells.map((cell, index) => wrapWidth(cell, widths[index] - 12, size, options.header || options.total));
      const height = Math.max(24, Math.max(...wrapped.map(lines => lines.length)) * 12 + 12);
      if (this.y - height < this.bottom) {
        this.newPage();
        if (!options.header && table.repeatHeader) drawRow(table.columns.map(column => column.title), { header: true });
      }
      const top = this.y;
      let x = this.margin;
      cells.forEach((_, index) => {
        const fill = options.header ? this.primary : options.total ? '#e0e7ff' : options.zebra ? '#f8fafc' : '#ffffff';
        this.rect(x, top - height, widths[index], height, fill, '#dbe3ee');
        let cursor = top - 16;
        for (const line of wrapped[index]) {
          this.drawText(line, x + 6, cursor, {
            size,
            bold: options.header || options.total,
            color: options.header ? '#ffffff' : this.textColor,
            align: table.columns[index].align,
            width: widths[index] - 12
          });
          cursor -= 12;
        }
        x += widths[index];
      });
      this.y -= height;
    };
    drawRow(table.columns.map(column => column.title), { header: true });
    table.rows.forEach((row, index) => drawRow(row, { zebra: table.zebra && index % 2 === 1 }));
    if (table.totals) {
      const totals = table.columns.map((_, index) => table.totals[index] ?? '');
      drawRow(totals, { total: true });
    }
    this.y -= 12;
  }

  image(image) {
    const maxWidth = this.contentWidth;
    const maxHeight = Math.min(360, this.top - this.bottom - 24);
    let width = image.requestedWidth || Math.min(maxWidth, image.width * 0.75);
    width = Math.min(maxWidth, Math.max(40, width));
    let height = image.requestedHeight || width * image.height / image.width;
    if (height > maxHeight) {
      const scale = maxHeight / height;
      height *= scale;
      width *= scale;
    }
    const captionLines = image.caption ? wrapWidth(image.caption, this.contentWidth, 8.5) : [];
    this.ensure(height + captionLines.length * 11 + 12);
    const x = this.margin + (this.contentWidth - width) / 2;
    this.y -= height;
    this.ops.push(`q ${width.toFixed(2)} 0 0 ${height.toFixed(2)} ${x.toFixed(2)} ${this.y.toFixed(2)} cm /${image.name} Do Q`);
    this.y -= 6;
    for (const line of captionLines) {
      this.y -= 11;
      this.drawText(line, this.margin, this.y, { size: 8.5, italic: true, color: this.muted, align: 'center', width: this.contentWidth });
    }
    this.y -= 8;
  }

  signature(label) {
    this.ensure(58);
    this.y -= 42;
    const width = Math.min(260, this.contentWidth * 0.55);
    const x = this.margin + (this.contentWidth - width) / 2;
    this.line(x, this.y, x + width, this.y, '#475569', 0.8);
    this.y -= 14;
    this.drawText(label || 'Assinatura', x, this.y, { size: 9, color: this.muted, align: 'center', width });
    this.y -= 8;
  }

  headerOps() {
    if (!this.hasHeader) return [];
    const previous = this.ops;
    this.ops = [];
    const top = this.height - this.margin;
    let textX = this.margin;
    const logo = this.header.logoImage;
    if (logo) {
      const maxWidth = 112;
      const maxHeight = 42;
      const scale = Math.min(maxWidth / logo.width, maxHeight / logo.height);
      const width = logo.width * scale;
      const height = logo.height * scale;
      this.ops.push(`q ${width.toFixed(2)} 0 0 ${height.toFixed(2)} ${this.margin} ${(top - height).toFixed(2)} cm /${logo.name} Do Q`);
      textX += width + 14;
    }
    const title = text(this.header.empresa ?? this.header.nome ?? this.header.titulo ?? '', 140);
    const subtitle = text(this.header.subtitulo ?? this.header.texto ?? '', 220);
    if (title) this.drawText(title, textX, top - 16, { size: 14, bold: true, color: this.header.cor || this.primary });
    if (subtitle) {
      const lines = wrapWidth(subtitle, this.width - this.margin - textX, 8.5).slice(0, 2);
      lines.forEach((line, index) => this.drawText(line, textX, top - 31 - index * 11, { size: 8.5, color: this.muted }));
    }
    this.line(this.margin, top - 50, this.width - this.margin, top - 50, this.header.cor || this.primary, 1.4);
    const ops = this.ops;
    this.ops = previous;
    return ops;
  }

  footerOps(page, total) {
    const previous = this.ops;
    this.ops = [];
    const y = this.margin - 4;
    this.line(this.margin, y + 16, this.width - this.margin, y + 16, '#cbd5e1', 0.7);
    const footerText = text(this.footer.texto ?? this.footer.text ?? '', 220);
    if (footerText) {
      const line = wrapWidth(footerText, this.contentWidth - 90, 8)[0];
      this.drawText(line, this.margin, y, { size: 8, color: this.muted });
    }
    if (this.footer.paginas !== false && this.footer.pages !== false) {
      this.drawText(`Página ${page} de ${total}`, this.margin, y, {
        size: 8,
        color: this.muted,
        align: 'right',
        width: this.contentWidth
      });
    }
    const ops = this.ops;
    this.ops = previous;
    return ops;
  }

  finish() {
    this.pages.push(this.ops);
    const header = this.headerOps();
    return this.pages.map((ops, index) => [...header, ...ops, ...this.footerOps(index + 1, this.pages.length)].join('\n'));
  }
}

async function collectImages(input) {
  const images = [];
  let total = 0;
  const add = async (source, field) => {
    if (images.length >= 8) throw new InputError('limite de 8 imagens excedido', field);
    const image = await parseImage(source, field);
    total += image.bytes;
    if (total > MAX_IMAGES_TOTAL) throw new InputError('imagens acima de 1,5 MB no total', field);
    image.name = `Im${images.length + 1}`;
    images.push(image);
    return image;
  };
  const header = object(input.cabecalho ?? input.header, 'cabecalho');
  const logo = header.logo ?? header.imagem;
  if (logo) header.logoImage = await add(logo, 'cabecalho.logo');
  if (input.cabecalho) input.cabecalho = header;
  else if (input.header) input.header = header;
  else if (logo) input.cabecalho = header;

  const topImages = array(input.imagens ?? input.images, 'imagens', 8);
  const parsedTop = [];
  for (let i = 0; i < topImages.length; i++) parsedTop.push(await add(topImages[i], `imagens[${i}]`));
  input.__images = parsedTop;

  const blocks = array(input.blocos ?? input.blocks, 'blocos', 100);
  for (let i = 0; i < blocks.length; i++) {
    const block = object(blocks[i], `blocos[${i}]`);
    const type = String(block.tipo ?? block.type ?? '').toLowerCase();
    if (['imagem', 'image', 'foto'].includes(type)) {
      block.__image = await add(block.imagem ?? block.image ?? block, `blocos[${i}].imagem`);
    }
    blocks[i] = block;
  }
  if (input.blocos) input.blocos = blocks;
  else if (input.blocks) input.blocks = blocks;
  return images;
}

function renderBlock(layout, block, index) {
  const type = String(block.tipo ?? block.type ?? 'texto').toLowerCase();
  if (['titulo', 'title', 'cabecalho'].includes(type)) {
    layout.heading(text(block.texto ?? block.titulo ?? block.title ?? '', 240), Number(block.nivel ?? block.level) || 2);
  } else if (['texto', 'text', 'paragrafo', 'paragraph'].includes(type)) {
    layout.paragraph(text(block.texto ?? block.text ?? '', 12000), { size: Number(block.tamanho ?? block.size) || 10.5 });
  } else if (['lista', 'list'].includes(type)) {
    const items = array(block.itens ?? block.items, `blocos[${index}].itens`, 200);
    for (const item of items) layout.paragraph(`- ${text(item, 2000)}`, { after: 2 });
    layout.y -= 6;
  } else if (['campos', 'fields'].includes(type)) {
    layout.fields(normalizeFields(block.campos ?? block.fields ?? block.itens, `blocos[${index}].campos`), Number(block.colunas) || 2);
  } else if (['tabela', 'table'].includes(type)) {
    layout.table(normalizeTable(block.tabela ?? block.table ?? block, `blocos[${index}].tabela`));
  } else if (['imagem', 'image', 'foto'].includes(type)) {
    layout.image(block.__image);
  } else if (['espaco', 'space'].includes(type)) {
    layout.y -= Math.min(120, Math.max(0, Number(block.altura ?? block.height) || 16));
  } else if (['linha', 'line', 'separador'].includes(type)) {
    layout.ensure(14);
    layout.y -= 8;
    layout.line(layout.margin, layout.y, layout.width - layout.margin, layout.y);
    layout.y -= 8;
  } else if (['assinatura', 'signature'].includes(type)) {
    layout.signature(text(block.rotulo ?? block.label ?? 'Assinatura', 120));
  } else if (['quebra', 'pagina', 'pagebreak'].includes(type)) {
    layout.newPage();
  } else {
    throw new InputError(`tipo de bloco nao suportado: ${type}`, `blocos[${index}].tipo`);
  }
}

async function structuredPdf(input) {
  const model = String(input.modelo ?? input.template ?? 'documento').toLowerCase();
  const allowed = ['documento', 'relatorio', 'recibo', 'orcamento', 'simples'];
  if (!allowed.includes(model)) throw new InputError(`modelo nao suportado; use ${allowed.join(', ')}`, 'modelo');
  const images = await collectImages(input);
  const layout = new Layout(input, images);
  const title = text(input.titulo ?? input.title ?? {
    documento: 'Documento',
    relatorio: 'Relatório',
    recibo: 'Recibo',
    orcamento: 'Orçamento',
    simples: 'Documento'
  }[model], 200);
  const subtitle = text(input.subtitulo ?? input.subtitle ?? '', 300);
  const fields = normalizeFields(input.campos ?? input.fields);
  const blocks = array(input.blocos ?? input.blocks, 'blocos', 100);
  const tables = [];
  if (input.tabela || input.table) tables.push(normalizeTable(input.tabela ?? input.table));
  for (const [index, table] of array(input.tabelas ?? input.tables, 'tabelas', 10).entries()) {
    tables.push(normalizeTable(table, `tabelas[${index}]`));
  }

  if (model === 'recibo') {
    layout.heading(title, 1);
    if (subtitle) layout.paragraph(subtitle, { color: layout.muted, after: 10 });
    layout.fields(fields, 2);
    const amount = text(input.valor_total ?? input.total ?? input.valor ?? '', 80);
    if (amount) {
      layout.ensure(58);
      layout.rect(layout.margin, layout.y - 48, layout.contentWidth, 48, '#eff6ff', '#bfdbfe');
      layout.drawText('VALOR TOTAL', layout.margin + 14, layout.y - 20, { size: 8, bold: true, color: layout.muted });
      layout.drawText(amount, layout.margin + 14, layout.y - 40, { size: 18, bold: true, color: layout.primary });
      layout.y -= 62;
    }
  } else {
    layout.heading(title, 1);
    if (subtitle) layout.paragraph(subtitle, { color: layout.muted, after: 10 });
    if (fields.length) layout.fields(fields, model === 'relatorio' ? 3 : 2);
  }

  const paragraphs = [];
  if (input.texto || input.text) paragraphs.push(text(input.texto ?? input.text, 20000));
  if (Array.isArray(input.paragrafos)) paragraphs.push(...array(input.paragrafos, 'paragrafos', 100).map(item => text(item, 12000)));
  if (model === 'simples' && Array.isArray(input.linhas)) {
    paragraphs.push(...array(input.linhas, 'linhas', 2000).map(item => text(item, 4000)));
  }
  for (const paragraph of paragraphs) layout.paragraph(paragraph);

  for (const table of tables) layout.table(table);
  for (const image of input.__images || []) layout.image(image);
  blocks.forEach((block, index) => renderBlock(layout, block, index));

  const observations = text(input.observacoes ?? input.observacao ?? input.notes ?? '', 8000);
  if (observations) {
    layout.heading('Observações', 3);
    layout.paragraph(observations);
  }
  if (model !== 'recibo' && (input.valor_total !== undefined || input.total !== undefined)) {
    const total = text(input.valor_total ?? input.total, 80);
    layout.ensure(34);
    layout.rect(layout.margin, layout.y - 30, layout.contentWidth, 30, '#eff6ff', '#bfdbfe');
    layout.drawText('TOTAL', layout.margin + 12, layout.y - 20, { size: 9, bold: true, color: layout.muted });
    layout.drawText(total, layout.margin, layout.y - 21, {
      size: 14,
      bold: true,
      color: layout.primary,
      align: 'right',
      width: layout.contentWidth - 12
    });
    layout.y -= 42;
  }
  if (input.assinatura || model === 'recibo') {
    const signature = typeof input.assinatura === 'string' ? input.assinatura : 'Assinatura';
    layout.signature(signature);
  }

  const pageContents = layout.finish();
  const objects = [];
  objects.push({ dict: '<< /Type /Catalog /Pages 2 0 R >>' });
  const firstPageObject = 6 + images.length + images.filter(image => image.alphaStream).length;
  objects.push({
    dict: `<< /Type /Pages /Kids [${pageContents.map((_, index) => `${firstPageObject + index * 2} 0 R`).join(' ')}] /Count ${pageContents.length} >>`
  });
  objects.push({ dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' });
  objects.push({ dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>' });
  objects.push({ dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>' });

  const imageObjects = new Map();
  let nextObject = 6;
  for (const image of images) {
    let alphaRef = '';
    if (image.alphaStream) {
      const alphaObject = nextObject++;
      objects.push({
        dict: `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.alphaStream.length} >>`,
        stream: image.alphaStream
      });
      alphaRef = ` /SMask ${alphaObject} 0 R`;
    }
    const imageObject = nextObject++;
    imageObjects.set(image.name, imageObject);
    objects.push({
      dict: `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ${image.dict}${alphaRef} /Length ${image.stream.length} >>`,
      stream: image.stream
    });
  }

  const xobjects = images.length
    ? ` /XObject << ${images.map(image => `/${image.name} ${imageObjects.get(image.name)} 0 R`).join(' ')} >>`
    : '';
  pageContents.forEach((content, index) => {
    const contentObject = firstPageObject + index * 2 + 1;
    objects.push({
      dict: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${layout.width.toFixed(2)} ${layout.height.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >>${xobjects} >> /Contents ${contentObject} 0 R >>`
    });
    objects.push({ dict: `<< /Length ${content.length} >>`, stream: ascii(content) });
  });

  const metadata = object(input.metadados ?? input.metadata, 'metadados');
  const info = [
    `/Title (${esc(title)})`,
    `/Author (${esc(text(metadata.autor ?? metadata.author ?? '', 160))})`,
    `/Subject (${esc(text(metadata.assunto ?? metadata.subject ?? subtitle, 240))})`,
    `/Creator (PDF Pro API ${VERSION})`,
    `/Producer (PDF Pro API ${VERSION})`
  ].join(' ');
  objects.push({ dict: `<< ${info} >>` });
  return buildPdf(objects, objects.length);
}

function hasStructuredInput(input) {
  return Boolean(
    input.modelo || input.template || input.cabecalho || input.header || input.rodape || input.footer ||
    input.tabela || input.table || input.tabelas || input.tables || input.imagens || input.images ||
    input.blocos || input.blocks || input.campos || input.fields || input.pagina || input.page || input.tema || input.theme
  );
}

const MODELS = {
  simples: 'Título, linhas, cabecalho e rodape opcionais',
  documento: 'Título, campos, paragrafos, blocos, imagens, cabecalho e rodape',
  relatorio: 'Resumo em campos, tabelas com cabeçalho repetido, totais e páginas',
  recibo: 'Campos, valor total em destaque e assinatura',
  orcamento: 'Campos, tabela de itens, total, observações e assinatura opcional'
};

function validateKey(value) {
  const key = String(value || '').replace(/\D/g, '');
  if (key.length !== 44) return { valida: false, motivo: 'chave deve ter 44 digitos' };
  let sum = 0;
  let weight = 2;
  for (let i = 42; i >= 0; i--) {
    sum += Number(key[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const digit = (sum * 10) % 11 % 10;
  return {
    valida: digit === Number(key[43]),
    chave: key,
    uf: key.slice(0, 2),
    modelo: key.slice(20, 22),
    numero: key.slice(25, 34)
  };
}

export default {
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/$/, '') || '/';
    const declaredBytes = Number(req.headers.get('content-length') || 0);
    const initialCost = req.method === 'POST'
      ? Math.max(1, Math.ceil((Number.isFinite(declaredBytes) ? declaredBytes : 0) / 262144))
      : 1;
    let rate = limit(req, initialCost);
    if (!rate.allowed) {
      return json({ ok: false, erro: 'muitas_requisicoes' }, 429, { 'Retry-After': String(rate.retryAfter) }, rate);
    }
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...H, 'Cache-Control': 'no-store', ...rateHeaders(rate) } });
    }
    if (!['GET', 'POST'].includes(req.method)) {
      return json({ ok: false, erro: 'metodo_nao_permitido' }, 405, { Allow: 'GET, POST, OPTIONS' }, rate);
    }

    // Rotas de leitura nao aceitam escrita: POST so gera PDF.
    if (req.method !== 'GET' && ['/', '/health', '/api/pdf/modelos', '/api/pdf/nfe/validar'].includes(path)) {
      return json({ ok: false, erro: 'metodo_nao_permitido' }, 405, { Allow: 'GET, OPTIONS' }, rate);
    }
    let body = {};
    if (req.method === 'POST') {
      if (declaredBytes > MAX_BODY) {
        return json({ ok: false, erro: 'corpo_grande', limiteBytes: MAX_BODY }, 413, {}, rate);
      }
      const read = await readBodyCapped(req);
      if (read.tooLarge) {
        return json({ ok: false, erro: 'corpo_grande', limiteBytes: MAX_BODY }, 413, {}, rate);
      }
      const actualCost = Math.max(1, Math.ceil(read.bytes / 262144));
      if (actualCost > initialCost) {
        rate = limit(req, actualCost - initialCost);
        if (!rate.allowed) {
          return json({ ok: false, erro: 'muitas_requisicoes' }, 429, { 'Retry-After': String(rate.retryAfter) }, rate);
        }
      }
      try {
        body = read.raw ? JSON.parse(read.raw) : {};
      } catch {
        return json({ ok: false, erro: 'json_invalido' }, 400, {}, rate);
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json({ ok: false, erro: 'json_deve_ser_objeto' }, 400, {}, rate);
      }
    }
    const query = { ...Object.fromEntries(url.searchParams), ...body };

    try {
      if (path === '/' || path === '/health') {
        const etag = `"pdf-pro-health-${VERSION}"`;
        const cacheHeaders = {
          'Cache-Control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=30',
          ETag: etag
        };
        if (req.headers.get('if-none-match') === etag) {
          return new Response(null, { status: 304, headers: { ...H, ...cacheHeaders, ...rateHeaders(rate) } });
        }
        return json({
          ok: true,
          servico: 'PDF Pro API',
          versao: VERSION,
          semChave: true,
          sem_chave: true,
          fonte: { nome: 'geracao local no Worker, sem fonte externa', tipo: 'regra' },
          frescor: { base_atualizada_em: null, motivo_se_null: 'sem base externa; modelos versionados com a API' },
          limite: {
            requisicoesPorMinutoPorIp: RATE_LIMIT,
            escopo: 'isolate (aproximado, nao global)',
            custo: '1 ponto por requisicao; POST soma 1 ponto a cada 256 KiB de corpo',
            respostaExcedida: '429 com Retry-After'
          },
          modelos: Object.keys(MODELS),
          recursos: ['tabelas', 'imagens PNG/JPEG', 'cabecalho', 'rodape', 'numeracao de paginas', 'A4/A5/Carta', 'retrato/paisagem'],
          limites: { corpoBytes: MAX_BODY, imagens: 8, imagemBytes: MAX_IMAGE, paginas: 60 },
          rotas: [
            'GET /health',
            'GET /api/pdf/modelos',
            'GET /api/pdf/gerar.pdf?titulo=&linha=',
            'POST /api/pdf/gerar',
            'GET /api/pdf/nfe/validar?chave='
          ]
        }, 200, cacheHeaders, rate);
      }
      if (path === '/api/pdf/modelos') {
        const etag = `"pdf-pro-modelos-${VERSION}"`;
        const cacheHeaders = {
          'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=300',
          ETag: etag
        };
        if (req.headers.get('if-none-match') === etag) {
          return new Response(null, { status: 304, headers: { ...H, ...cacheHeaders, ...rateHeaders(rate) } });
        }
        return json({
          ok: true,
          versao: VERSION,
          modelos: MODELS,
          exemplo: {
            modelo: 'relatorio',
            titulo: 'Relatório de vendas',
            cabecalho: { empresa: 'Minha Empresa', subtitulo: 'Rua Exemplo, 123', logo: { dados: 'data:image/png;base64,...' } },
            rodape: { texto: 'Documento gerado pelo sistema', paginas: true },
            campos: [{ rotulo: 'Periodo', valor: '01/12/2026 a 15/12/2026' }],
            tabela: {
              colunas: [
                { titulo: 'Produto', largura: 3 },
                { titulo: 'Qtd', largura: 1, alinhamento: 'centro' },
                { titulo: 'Total', largura: 1.4, alinhamento: 'direita' }
              ],
              linhas: [['Tela', '2', 'R$ 700,00']],
              totais: ['Total', '2', 'R$ 700,00']
            },
            imagens: [{ dados: 'data:image/jpeg;base64,...', legenda: 'Foto do aparelho' }]
          }
        }, 200, cacheHeaders, rate);
      }
      if (path === '/api/pdf/nfe/validar') return json({ ok: true, ...validateKey(query.chave) }, 200, {}, rate);
      if (path === '/api/pdf/gerar' || path === '/api/pdf/gerar.pdf') {
        const title = text(query.titulo ?? query.title ?? 'Documento', 200) || 'Documento';
        const filename = String(query.arquivo || 'documento.pdf')
          .replace(/[^a-zA-Z0-9._-]/g, '-')
          .replace(/\.pdf$/i, '')
          .slice(0, 80) || 'documento';
        let pdf;
        if (hasStructuredInput(query)) {
          pdf = await structuredPdf(query);
        } else {
          const lines = Array.isArray(query.linhas)
            ? array(query.linhas, 'linhas', 2000).map(line => text(line, 4000))
            : [text(query.linha ?? query.texto ?? 'Documento gerado', 4000)];
          pdf = legacyPdf(title, lines);
        }
        return new Response(pdf, {
          headers: {
            ...H,
            'Content-Type': 'application/pdf',
            'Content-Disposition': `inline; filename="${filename}.pdf"`,
            'Cache-Control': 'private, no-store',
            ...rateHeaders(rate)
          }
        });
      }
      return json({ ok: false, erro: 'rota_nao_encontrada' }, 404, {}, rate);
    } catch (error) {
      if (error instanceof InputError) {
        return json({ ok: false, erro: 'entrada_invalida', mensagem: error.message, campo: error.field || null }, 400, {}, rate);
      }
      return json({ ok: false, erro: 'erro_interno' }, 500, {}, rate);
    }
  }
};
