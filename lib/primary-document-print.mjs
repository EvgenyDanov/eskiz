// Immutable paper UPD form. The route must authorize and verify the saved
// factual snapshot before calling this renderer. No database or live settings
// are consulted; it cannot assign a number, sign, post or send a document.
const E=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[x])
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('.'):''
const money=v=>Number.isSafeInteger(v)&&v>=0?new Intl.NumberFormat('ru-RU',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:2}).format(v/100):'—'
const quantity=v=>typeof v==='number'&&Number.isFinite(v)&&v>0?new Intl.NumberFormat('ru-RU',{useGrouping:false,maximumFractionDigits:6}).format(v):'—'
const units={piece:'шт.',meter:'м',square_meter:'м²',kg:'кг',hour:'ч',set:'компл.',service:'усл.'}
const none=v=>E(v||'—')
const ref=v=>v==='-'?'—':none(v)
const cssLiteral=v=>String.fromCharCode(34)+Array.from(String(v??''),c=>String.fromCharCode(92)+c.codePointAt(0).toString(16)+' ').join('')+String.fromCharCode(34)
const field=(label,value,n)=>`<div class="field"><span class="f-name">${E(label)}</span><strong>${value}</strong><span class="f-no">(${E(n)})</span></div>`
const partyNumber=p=>E(p.inn)+(p.kpp?' / '+E(p.kpp):'')
const person=(p,label,row,blank=false)=>`<section class="sign-row"><div class="sign-title">${E(label)} <b>[${E(row)}]</b></div><div class="sign-grid"><div><span class="write">${blank?'':E(p?.position||'')}</span><small>(должность)</small></div><div><span class="write signature-line"></span><small>(подпись)</small></div><div><span class="write">${blank?'':E(p?.name||'')}</span><small>(ф.и.о.)</small></div></div></section>`
const textRow=(label,value,row)=>`<section class="text-row"><div class="sign-title">${E(label)} <b>[${E(row)}]</b></div><span class="write">${value}</span></section>`
const sfSignature=(person,label)=>`<section class="sf-sig"><strong>${E(label)}</strong><div><span class="write signature-line"></span><small>(подпись)</small></div><div><span class="write">${E(person?.name||'')}</span><small>(ф.и.о.)</small></div></section>`
const headerCells=[
 ['А','Код товара / работ, услуг',4],['1','№ п/п',3],['1а','Наименование товара (описание работ, услуг), имущественного права',20.5],['1б','Код вида товара',4],
 ['2','код',3.3],['2а','условное обозначение (национальное)',4.7],['3','Количество (объём)',5],['4','Цена (тариф) за единицу измерения',7.4],
 ['5','Стоимость товаров (работ, услуг), имущественных прав без налога — всего',8.4],['6','В том числе сумма акциза',5.7],['7','Налоговая ставка',3.9],['8','Сумма налога, предъявляемая покупателю',7],
 ['9','Стоимость товаров (работ, услуг), имущественных прав с налогом — всего',8.6],['10','цифровой код',3.2],['10а','краткое наименование',4.8],['11','Регистрационный номер декларации на товары или партии товара, подлежащего прослеживаемости',6.5]
]
export function renderIssuedUpd(s){
 const sf=s.kind==='upd1',status=sf?'1':'2',docDate=date(s.document_date),transferDate=date(s.transfer_date),acceptDate=date(s.buyer_acceptance_date)
 const seller=s.seller,buyer=s.buyer,docNo=E(s.number),code='УПД № '+docNo+' от '+E(docDate)
 const title=sf?'Счёт-фактура №':'УПД №'
 const typeLabel=sf?'Счёт-фактура и передаточный документ':'Передаточный документ (без функции счёта-фактуры)'
 const taxRate=s.tax_mode==='none'?'без НДС':E(s.tax_rate)+'%'
 const taxSum=v=>s.tax_mode==='none'?'без НДС':money(v)
 const amount=money
 const goods=s.rows.some(r=>r.classification==='goods')
 const body=s.rows.map((r,i)=>{
   const v=['—',String(r.position??i+1),E(r.description),'—',none(r.okei),none(units[r.unit]||r.unit),quantity(r.qty),amount(r.price_minor),amount(r.net_minor),sf?'без акциза':'—',sf?taxRate:s.tax_mode==='none'?'—':taxRate,sf?taxSum(r.tax_minor):s.tax_mode==='none'?'—':amount(r.tax_minor),amount(r.total_minor),'—','—','—']
   return '<tr>'+v.map((x,n)=>'<td class="'+([6,7,8,11,12].includes(n)?'numeric ':n===2?'description ':'')+'">'+x+'</td>').join('')+'</tr>'
 }).join('')
 const line5=sf?ref(s.payment_reference):'—',line5b=sf?ref(s.advance_invoice_reference):'—'
 const ip=String(s.ip_registration||'').match(/^(\d{15}) (\d{4}-\d{2}-\d{2})$/)
 // The paper is intended to be signed by hand. A name/position entered by a
 // manager is never a signature, and no unsigned marker is baked into the
 // document itself (the same paper may subsequently be signed).
 return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>УПД № ${docNo} от ${E(docDate)}</title><style>
 :root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#e9edf2;color:#111;font:9pt/1.26 Arial,"Liberation Sans",sans-serif}p{margin:0}b,strong{font-weight:700}
 @page{size:A4 landscape;margin:7mm 8mm 9mm;@bottom-left{content:${cssLiteral('УПД № '+s.number+' от '+docDate+' · Статус '+status)};font:7.5pt Arial;color:#333}@bottom-right{content:"Стр. " counter(page) " / " counter(pages);font:8pt Arial;color:#333}}
 .toolbar{max-width:297mm;margin:12px auto;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:0 12px;color:#465367;font:12px/1.4 Arial,sans-serif}.toolbar strong{color:#182332;font-size:13px}.toolbar-note{max-width:700px}.print-action{font:600 13px Arial;color:white;background:#344ca2;border:1px solid #344ca2;border-radius:8px;padding:10px 15px;cursor:pointer;white-space:nowrap}.print-action:focus-visible{outline:2px solid #344ca2;outline-offset:3px}
 .sheet-scroll{width:100%;overflow:auto}.sheet{width:297mm;min-height:210mm;margin:0 auto 20px;background:#fff;padding:8mm;box-shadow:0 12px 30px #18283a22;overflow-wrap:anywhere}
 .doc-head{display:grid;grid-template-columns:23mm minmax(0,1fr);gap:4mm;align-items:start;break-inside:avoid}.status{border:1px solid #333;padding:1.4mm;text-align:center;font-size:7.2pt;line-height:1.23}.status h1{font-size:11pt;margin:0 0 .5mm}.status-box{font-size:17pt;font-weight:bold;border:1px solid #333;display:inline-block;padding:0 2.5mm;margin:.5mm 0;line-height:1.15}
 .doc-title{display:flex;align-items:start;justify-content:space-between;gap:4mm;margin-bottom:1mm}.doc-title h2{margin:0;font-size:11pt}.doc-title .law{max-width:84mm;text-align:right;font-size:6.7pt;line-height:1.2}.fields{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:3mm;align-items:start}.field{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:1mm;align-items:start;margin:.6mm 0;min-width:0}.f-name{white-space:normal;max-width:55mm}.field strong{border-bottom:1px solid #999;min-width:0;min-height:3.3mm;word-break:normal;overflow-wrap:anywhere}.f-no{font-size:7pt}.fields .field strong{font-weight:600}.fields .field{font-size:8pt}.invoice-field strong{font-size:10pt}.fields .long-label{grid-template-columns:minmax(0,1fr) auto}
 .items{width:100%;border-collapse:collapse;table-layout:fixed;margin:2.5mm 0 1.5mm;font-size:8pt;line-height:1.19}.items th,.items td{border:1px solid #333;padding:.9mm .7mm;vertical-align:top;overflow-wrap:anywhere}.items th{text-align:center;font-weight:600;font-size:6.7pt;line-height:1.12;vertical-align:middle}.items th.table-document{font-size:8pt;text-align:left;background:#f3f3f3;padding:1.1mm}.items tbody td{text-align:center}.items tbody td.description{text-align:left}.items td.numeric{text-align:right;font-variant-numeric:tabular-nums}.items tr{break-inside:avoid;page-break-inside:avoid}.items thead{display:table-header-group}.items .column-ids th{padding:.65mm;font-size:7pt;font-weight:700}.items .total td{background:#f2f2f2;font-weight:700;padding:1mm .85mm}.items .total td:first-child{text-align:left}
 .sat-block{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4mm;border-bottom:1px solid #333;padding-bottom:1.4mm;margin:1mm 0 2mm;break-inside:avoid}.sf-sig{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,.7fr) minmax(0,1.15fr);gap:2mm;align-items:end;min-width:0;font-size:8pt}.sf-sig strong{font-size:8pt;overflow-wrap:anywhere}.signatures{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4mm}.signatures>div{min-width:0}.sign-row,.text-row{margin-bottom:1mm;break-inside:avoid}.sign-title{font-size:7.7pt;line-height:1.18;margin-bottom:.35mm;display:flex;justify-content:space-between;gap:1mm;align-items:start}.sign-title b{font-size:7.5pt;white-space:nowrap}.sign-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,.7fr) minmax(0,1.2fr);gap:2mm}.write{min-height:3.3mm;display:block;border-bottom:1px solid #333;overflow-wrap:anywhere;font-weight:600;font-size:8.5pt;padding-bottom:.5mm;line-height:1.2}.signature-line{min-height:4.4mm}.sign-grid small,.sf-sig small{display:block;text-align:center;font-size:6.7pt;color:#333;padding-top:.45mm}.text-row{display:grid;grid-template-columns:minmax(0,.95fr) minmax(0,1.05fr);gap:1.5mm;align-items:end}.text-row .sign-title{margin:0}.text-row .write{min-height:3.3mm}.basis .text-row{grid-template-columns:minmax(0,.45fr) minmax(0,1fr)}.basis{break-after:avoid}.seal{color:#222;font-size:8pt;margin:1.5mm 0 0;padding-top:.5mm}.source-ref{font-size:7.6pt;color:#333;margin:.5mm 0 1mm}.foot-area{margin-top:1.2mm}.section-title{font-size:8.5pt;font-weight:bold;margin:0 0 1mm}.signature-box{break-inside:avoid}.print-note{font-size:7pt;color:#333}
 @media screen and (max-width:1100px){.sheet{margin:0 0 12px}.toolbar{align-items:flex-start;flex-wrap:wrap;margin:8px auto}}
 @media print{body{background:#fff;font-size:9pt}.toolbar{display:none!important}.sheet-scroll{overflow:visible}.sheet{width:auto;min-height:0;margin:0;padding:0;box-shadow:none}.items th.table-document{background:white}.items .total td{background:white}.fields .field{margin:.35mm 0}.field strong{min-height:3mm}.items tbody td{padding:.75mm .7mm}.sign-row,.text-row{margin-bottom:.75mm}.section-title{margin-bottom:.75mm}.items .column-ids th,.items td,.items th{print-color-adjust:exact;-webkit-print-color-adjust:exact}.signature-box{break-inside:avoid}}
 </style></head><body><aside class="toolbar"><div class="toolbar-note"><strong>УПД подготовлен для подписания</strong><p>Печатный экземпляр для ручных подписей сторон. Не подписан в ЭСКИЗ, не проведён в учёте и не отправлен в ЭДО. A4, альбомная ориентация. На мобильном лист можно прокрутить.</p></div><button type="button" class="print-action" data-invoice-print>Печать / PDF</button></aside>
 <div class="sheet-scroll"><main class="sheet" data-upd-form data-upd-status="${status}">
 <header class="doc-head"><aside class="status"><h1>УПД</h1><p>Статус</p><div class="status-box">${status}</div><p>${E(typeLabel)}</p></aside><div>
 <div class="doc-title"><h2>${title} ${docNo} от ${E(docDate)} (1)</h2>${sf?'<p class="law">Универсальный передаточный документ<br>Приложение № 1 к постановлению Правительства РФ от 26.12.2011 № 1137 (в редакции постановления от 23.01.2026 № 26)</p>':'<p class="law">Универсальный передаточный документ<br>Первичный передаточный документ · статус 2</p>'}</div>
 ${field('Исправление №',sf?'— от —':'—','1а')}
 <div class="fields"><div>
 ${field('Продавец',E(seller.name),'2')}${field('Адрес',E(seller.address),'2а')}${field('ИНН/КПП продавца',partyNumber(seller),'2б')}
 ${field('Грузоотправитель и его адрес',goods&&s.shipper==='seller'?'он же':'—','3')}${field('Грузополучатель и его адрес',goods&&s.consignee==='buyer'?E(buyer.name)+', '+E(buyer.address):'—','4')}
 ${field('К платёжно-расчётному документу № / от',line5,'5')}${field('Документ об отгрузке','№ п/п '+(s.rows.length===1?'1':'1–'+s.rows.length)+' · '+code,'5а')}${field('Счёт-фактура, выставленный при получении оплаты, частичной оплаты',line5b,'5б')}
 </div><div>
 ${field('Покупатель',E(buyer.name),'6')}${field('Адрес',E(buyer.address),'6а')}${field('ИНН/КПП покупателя',partyNumber(buyer),'6б')}${field('Валюта: наименование, код','Российский рубль, 643','7')}${field('Идентификатор государственного контракта, договора (соглашения) (при наличии)',ref(s.state_contract),'8')}
 </div></div></div></header>
 <table class="items"><colgroup>${headerCells.map(([, , width])=>'<col style="width:'+width+'%">').join('')}</colgroup><thead>
 <tr><th colspan="16" class="table-document">${code} · Статус ${status}</th></tr>
 <tr>${headerCells.map(([id,label],i)=>i===4?'<th colspan="2">Единица измерения</th>':i===5?'':i===13?'<th colspan="2">Страна происхождения товара</th>':i===14?'':'<th rowspan="2">'+E(label)+'</th>').join('')}</tr>
 <tr><th>${E(headerCells[4][1])}</th><th>${E(headerCells[5][1])}</th><th>${E(headerCells[13][1])}</th><th>${E(headerCells[14][1])}</th></tr>
 <tr class="column-ids">${headerCells.map(([id])=>'<th>'+E(id)+'</th>').join('')}</tr></thead>
 <tbody>${body}<tr class="total"><td colspan="8">Всего к оплате</td><td class="numeric">${amount(s.subtotal_minor)}</td><td>×</td><td>×</td><td class="numeric">${sf?taxSum(s.tax_minor):s.tax_mode==='none'?'—':amount(s.tax_minor)}</td><td class="numeric">${amount(s.total_minor)}</td><td colspan="3">×</td></tr></tbody></table>
 ${sf?seller.type==='entrepreneur'?'<div class="sat-block"><div>'+sfSignature(s.seller_signer,'Индивидуальный предприниматель или иное уполномоченное лицо')+'</div><div><strong>ОГРНИП и дата его присвоения</strong><span class="write">'+(ip?E(ip[1])+' от '+E(date(ip[2])):'')+'</span></div></div>':'<div class="sat-block">'+sfSignature(s.seller_signer,'Руководитель организации или иное уполномоченное лицо')+sfSignature(s.accountant_signer,'Главный бухгалтер или иное уполномоченное лицо')+'</div>':''}
 <div class="basis">${textRow('Основание передачи (сдачи) / получения (приёмки)',E(s.basis),'8')}<p class="source-ref">Счёт на оплату № ${E(s.source_invoice_number)} от ${E(date(s.source_invoice_date))} · Заказ ${E(s.order_number)}</p>${textRow('Данные о транспортировке и грузе',ref(s.transport_reference),'9')}</div>
 <div class="signatures"><div class="signature-box"><h3 class="section-title">Сторона продавца / исполнителя</h3>${person(s.transfer_responsible,goods?'Товар (груз) передал / услуги, работы, права сдал':'Услуги, работы, права сдал','10')}${textRow('Дата отгрузки, передачи (сдачи)',E(transferDate),'11')}${textRow('Иные сведения об отгрузке, передаче','—','12')}${person(s.seller_document_responsible,'Ответственный за правильность оформления факта хозяйственной жизни','13')}${textRow('Наименование экономического субъекта — составителя документа (в т.ч. комиссионера / агента)',E(seller.name),'14')}
 ${!sf?person(s.seller_signer,'Уполномоченный подписант продавца','14а'):''}<div class="seal">М.П. (при наличии)</div></div>
 <div class="signature-box"><h3 class="section-title">Сторона покупателя / заказчика</h3>${person(s.receipt_responsible,goods?'Товар (груз) получил / услуги, работы, права принял':'Услуги, работы, права принял','15')}${textRow('Дата получения (приёмки)',E(acceptDate),'16')}${textRow('Иные сведения о получении, приёмке','—','17')}${person(s.buyer_document_responsible,'Ответственный за правильность оформления факта хозяйственной жизни','18')}${textRow('Наименование экономического субъекта — составителя документа',E(buyer.name),'19')}
 <div class="seal">М.П. (при наличии)</div></div></div>
 </main></div><script src="/js/document-print.js" defer></script></body></html>`
}
