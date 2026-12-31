import {unifiedOrderCodePattern,unifiedOrderCodeGroups} from '../public/js/shared/order-code-format.js'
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
  return matrixRuns(QRCode.create(String(text), { errorCorrectionLevel }).modules)
}
function matrixRuns(modules) {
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

// Reserved QR cells include all finder, alignment, timing and format/version patterns.
// Their exact squares are never styled. Data cells only round true convex outside corners;
// the center and every shared edge remain dark. A single combined path avoids seams.
function roundedMatrixPath(modules,quiet) {
  const n=modules.size, radius=.18
  const dark=(r,c)=>r>=0&&c>=0&&r<n&&c<n&&modules.get(r,c)
  const fixed=(v)=>String(Math.round(v*100)/100)
  const square=Array.from({length:n},()=>new Uint8Array(n))
  const curves=[]
  for(let r=0;r<n;r++)for(let c=0;c<n;c++){
   if(!dark(r,c))continue
   if(modules.isReserved(r,c)){square[r][c]=1;continue}
   const convex=(dr,dc)=>!dark(r+dr,c)&&!dark(r,c+dc)&&!dark(r+dr,c+dc)?radius:0
   const a=convex(-1,-1),b=convex(-1,1),d=convex(1,-1),e=convex(1,1)
   if(!(a||b||d||e)){square[r][c]=1;continue}
   const m=c+quiet,y=r+quiet
   // clockwise path, rounding only the corners whose three outward neighbors are white.
   curves.push(`M${fixed(m+a)} ${y}h${fixed(1-a-b)}${b?`q${b} 0 ${b} ${b}`:''}v${fixed(1-b-e)}${e?`q0 ${e} -${e} ${e}`:''}h-${fixed(1-e-d)}${d?`q-${d} 0 -${d} -${d}`:''}v-${fixed(1-d-a)}${a?`q0 -${a} ${a} -${a}`:''}z`)
  }
  const exact=[]
  for(let r=0;r<n;r++)for(let c=0;c<n;){
   if(!square[r][c]){c++;continue}
   const first=c;while(c<n&&square[r][c])c++
   exact.push(`M${first+quiet} ${r+quiet}h${c-first}v1h-${c-first}z`)
  }
  return exact.join('')+curves.join('')
}

/** A shareable label: stable QR matrix, a real white four-module quiet zone,
 * and the exact durable number printed inside the SVG underneath it. */
export function qrLabelSvg(payload,number,{publicStatus=false}={}) {
  // For short internal order numbers Q often has the very same minimum 21x21 matrix;
  // take the extra correction only when it costs no additional QR modules. Public QR
  // uses M (as before), with fewer modules because the actual encoded URL is shorter.
  // QR alphanumeric mode compresses uppercase URLs. URI schemes and DNS
  // hostnames are case-insensitive; preserve the path's exact bearer and leave
  // the copied/displayed canonical URL unchanged. Never transform legacy URLs.
  let encoded=String(payload)
  if(publicStatus)try{const u=new URL(encoded);if(/^https?:$/.test(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash&&unifiedOrderCodePattern.test(u.pathname.slice(1)))encoded=u.origin.toUpperCase()+u.pathname}catch{}
  const medium=QRCode.create(encoded,{errorCorrectionLevel:'M'}).modules
  const candidate=publicStatus?medium:QRCode.create(encoded,{errorCorrectionLevel:'Q'}).modules
  const matrix=candidate.size===medium.size?candidate:medium
  const {size:n,runs}=matrixRuns(matrix)
  const quiet=4,total=n+quiet*2,module=Math.max(4,Math.floor((publicStatus?288:320)/total)),qrSize=total*module
  const width=Math.max(publicStatus?290:300,qrSize+24),x=(width-qrSize)/2,y=30
  // The number is the second important identifier. Give ordinary job numbers almost
  // twice the old font size; retain even long legacy identifiers by wrapping, never clipping.
  const clean=String(number).replace(/[\x00-\x1f\x7f]/g,'�'),chars=Array.from(clean),lines=[]
  const grouped=unifiedOrderCodePattern.test(clean)
  const font=grouped?30:chars.length<=14?40:32,lineH=font+10,maxChars=Math.max(8,Math.floor((width-26)/(font*.65)))
  if(grouped){const groups=unifiedOrderCodeGroups(clean);for(let i=0;i<groups.length;i+=3)lines.push(groups.slice(i,i+3).join(' '))}
  else for(let i=0;i<chars.length;i+=maxChars)lines.push(chars.slice(i,i+maxChars).join(''))
  const base=y+qrSize+font,height=base+(lines.length-1)*lineH+(grouped?31:17)
  const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c])
  const precise=runs.map(({row,col,len})=>`M${col+quiet} ${row+quiet}h${len}v1h-${len}z`).join('')
  // Very dense legacy URLs remain square. Limit SVG size (including base64 wrappers)
  // and do not soften cells when they are already small in the manager's preview.
  const rounded=n<=53?roundedMatrixPath(matrix,quiet):''
  const styled=rounded.length>0&&rounded.length<58000
  const path=styled?rounded:precise
  const textLines=lines.map((l,i)=>grouped&&i===lines.length-1?`<tspan x="${width/2}" dy="${i?lineH:0}" xml:space="preserve">${esc(l.slice(0,-4))}<tspan font-weight="900" font-size="36" fill="#111" data-order-suffix="1">${esc(l.slice(-4))}</tspan></tspan>`:`<tspan x="${width/2}" dy="${i?lineH:0}">${esc(l)}</tspan>`).join('')
  const suffixHint=grouped?`<text x="${width/2}" y="${height-10}" text-anchor="middle" fill="#374151" font-family="Arial,sans-serif" font-size="11" font-weight="700">Для поиска назовите последние 4 символа</text>`:''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="QR · ${esc(clean)}"><rect x=".75" y=".75" width="${width-1.5}" height="${height-1.5}" rx="18" fill="#fff" stroke="#dce1e8" stroke-width="1.5"/><circle cx="18" cy="16" r="4" fill="#e2b51c"/><text x="29" y="21" font-family="Arial,sans-serif" font-size="13" font-weight="800" letter-spacing=".5" fill="#000">ЭСКИЗ</text><text x="${width-12}" y="21" text-anchor="end" font-family="Arial,sans-serif" font-size="10" font-weight="700" fill="#000">${publicStatus?'СТАТУС ЗАКАЗА':'СЛУЖЕБНЫЙ · НЕ ДЛЯ КЛИЕНТА'}</text><g transform="translate(${x} ${y}) scale(${module})" shape-rendering="${styled?'geometricPrecision':'crispEdges'}"><rect width="${total}" height="${total}" fill="#fff"/><path fill="#000" data-qr-style="${styled?'rounded':'square'}" d="${path}"/></g><text x="${width/2}" y="${base}" fill="#000" font-family="${grouped?'monospace':'Arial,sans-serif'}" font-size="${font}" font-weight="${grouped?600:900}" text-anchor="middle">${textLines}</text>${suffixHint}</svg>`
}
