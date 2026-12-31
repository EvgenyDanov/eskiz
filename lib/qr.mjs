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
  // For short internal order numbers Q often has the very same minimum 21x21 matrix;
  // take the extra correction only when it costs no additional QR modules. Public QR
  // uses M (as before), with fewer modules because the actual encoded URL is shorter.
  const medium=qrRuns(payload),candidate=publicStatus?medium:qrRuns(payload,{errorCorrectionLevel:'Q'})
  const {size:n,runs}=candidate.size===medium.size?candidate:medium
  const quiet=4,total=n+quiet*2,module=Math.max(4,Math.floor(320/total)),qrSize=total*module
  const width=Math.max(300,qrSize+24),x=(width-qrSize)/2,y=30
  // The number is the second important identifier. Give ordinary job numbers almost
  // twice the old font size; retain even long legacy identifiers by wrapping, never clipping.
  const clean=String(number).replace(/[\x00-\x1f\x7f]/g,'�'),chars=Array.from(clean),lines=[]
  const font=chars.length<=14?40:32,lineH=font+8,maxChars=Math.max(8,Math.floor((width-26)/(font*.65)))
  for(let i=0;i<chars.length;i+=maxChars)lines.push(chars.slice(i,i+maxChars).join(''))
  const base=y+qrSize+font,height=base+(lines.length-1)*lineH+17
  const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c])
  const path=runs.map(({row,col,len})=>`M${col+quiet} ${row+quiet}h${len}v1h-${len}z`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="QR · ${esc(clean)}"><rect width="${width}" height="${height}" fill="#fff"/><circle cx="18" cy="16" r="4" fill="#e2b51c"/><text x="29" y="21" font-family="Arial,sans-serif" font-size="13" font-weight="800" letter-spacing=".5" fill="#000">ЭСКИЗ</text><text x="${width-12}" y="21" text-anchor="end" font-family="Arial,sans-serif" font-size="10" font-weight="700" fill="#000">${publicStatus?'СТАТУС ЗАКАЗА':'ВНУТРЕННИЙ'}</text><g transform="translate(${x} ${y}) scale(${module})" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path fill="#000" d="${path}"/></g><text x="${width/2}" y="${base}" fill="#000" font-family="Arial,sans-serif" font-size="${font}" font-weight="900" text-anchor="middle">${lines.map((l,i)=>`<tspan x="${width/2}" dy="${i?lineH:0}">${esc(l)}</tspan>`).join('')}</text></svg>`
}
