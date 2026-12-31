/**
 * QR codes drawn from the `qrcode` module's matrix, synchronously, as vector shapes — no image
 * embedding (the PDF writer has no image support) and no async encode on the request path.
 */
import QRCode from 'qrcode'

/**
 * Dark-module runs of a QR matrix: [{ row, col, len }]. Adjacent dark modules in a row merge into
 * one rectangle, which keeps a typical pay-link code to a few hundred drawing ops.
 */
export function qrRuns(text, { errorCorrectionLevel = 'M' } = {}) {
  const { modules } = QRCode.create(String(text), { errorCorrectionLevel })
  const n = modules.size, runs = []
  for (let r = 0; r < n; r++) {
    let c = 0
    while (c < n) {
      if (!modules.get(r, c)) { c++; continue }
      const start = c
      while (c < n && modules.get(r, c)) c++
      runs.push({ row: r, col: start, len: c - start })
    }
  }
  return { size: n, runs }
}

/**
 * PDF content-stream operations drawing the code as filled rectangles. (x, top) is the top-left
 * corner in top-down page coordinates; `pageH` flips it to PDF space. The caller keeps a quiet zone
 * of at least four modules clear around it (the page background is white).
 */
export function qrPdfOps(text, x, top, width, pageH) {
  const { size, runs } = qrRuns(text)
  const m = width / size
  const ops = ['% qr-to-pay', '0 0 0 rg']
  for (const { row, col, len } of runs) {
    const px = x + col * m, py = pageH - (top + (row + 1) * m)
    ops.push(`${px.toFixed(3)} ${py.toFixed(3)} ${(len * m).toFixed(3)} ${m.toFixed(3)} re`)
  }
  ops.push('f')
  return ops
}

/** A self-contained inline SVG of the code (one path), with a four-module quiet zone. */
export function qrSvg(text, { size = 96, label = 'QR code' } = {}) {
  const { size: n, runs } = qrRuns(text)
  const q = 4, total = n + q * 2
  const d = runs.map(({ row, col, len }) => `M${col + q} ${row + q}h${len}v1h-${len}z`).join('')
  const safe = String(label).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" role="img" aria-label="${safe}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`
}

/** A shareable label: untouched QR geometry, a real white four-module quiet zone,
 * and the exact durable number printed inside the SVG underneath it. */
export function qrLabelSvg(payload,number,{publicStatus=false}={}) {
  const {size:n,runs}=qrRuns(payload)
  const quiet=4,module=Math.max(6,Math.floor(248/(n+quiet*2))),qrSize=(n+quiet*2)*module,width=Math.max(300,qrSize+32),x=(width-qrSize)/2,y=39
  // Keep the text outside the quiet zone; wrap rather than drop a long legacy number.
  const clean=String(number).replace(/[\x00-\x1f\x7f]/g,'�'),chars=Array.from(clean),lines=[]
  const maxChars=Math.max(18,Math.floor((width-44)/13))
  for(let i=0;i<chars.length;i+=maxChars)lines.push(chars.slice(i,i+maxChars).join(''))
  const base=y+qrSize+27,height=base+lines.length*25+12
  const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c])
  const path=runs.map(({row,col,len})=>`M${col+quiet} ${row+quiet}h${len}v1h-${len}z`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="QR · ${esc(clean)}"><rect width="${width}" height="${height}" fill="#fff"/><rect x="1" y="1" width="${width-2}" height="${height-2}" rx="17" fill="none" stroke="#dce1ea" stroke-width="2"/><circle cx="25" cy="22" r="5" fill="#f4c82a"/><text x="38" y="27" font-family="Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="1" fill="#192231">ЭСКИЗ</text><text x="${width-18}" y="27" text-anchor="end" font-family="Arial,sans-serif" font-size="10" font-weight="700" letter-spacing=".7" fill="#627086">${publicStatus?'СТАТУС ЗАКАЗА':'ВНУТРЕННИЙ'}</text><g transform="translate(${x} ${y}) scale(${module})" shape-rendering="crispEdges"><rect width="${n+quiet*2}" height="${n+quiet*2}" fill="#fff"/><path fill="#101318" d="${path}"/></g><path d="M22 ${base-14}H${width-22}" stroke="#eef0f4" stroke-width="1"/><text x="${width/2}" y="${base+8}" fill="#192231" font-family="monospace" font-size="21" font-weight="700" text-anchor="middle">${lines.map((l,i)=>`<tspan x="${width/2}" dy="${i?25:0}">${esc(l)}</tspan>`).join('')}</text></svg>`
}
