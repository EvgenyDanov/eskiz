import {coreOnly,requireOptionalModule} from './optional-modules.mjs'
import { parsePromoXml } from './promo-xml.mjs'
/**
 * Каталог изделий-заготовок и интеграция с оптовыми поставщиками (S&S Activewear, SanMar, AlphaBroder).
 *
 * Для реального ROI нужна фактическая стоимость заготовок; каталог служит источником этой стоимости.
 * Изначально в нём представлены модели, реально используемые при нанесении, и их примерные рыночные
 * цены на 2026 г. При подключении аккаунта поставщика те же запросы возвращают АКТУАЛЬНУЮ цену,
 * остатки и возможность отправки PO. Интеграция требует учётных данных (переменные среды или настройки),
 * а без подключения возвращается локальный каталог, не пустой экран, аналогично слою ИИ.
 *
 *   S&S Activewear   REST  https://api.ssactivewear.com  (номер аккаунта + API key, Basic auth)
 *   SanMar           PromoStandards SOAP + SanMar Web Services (номер клиента + имя/пароль)
 *   AlphaBroder      PromoStandards / канал данных как SanMar (аккаунт + пароль)
 *
 * Все трое используют стандарт PromoStandards Inventory + Product Pricing, поэтому структура
 * ответа едина при любом подключённом поставщике.
 */
import { all, get, run, now, tx, shopFormat } from './db.mjs'
import { countableText } from './text.mjs'
import { createHash } from 'node:crypto'

/** Заготовки, используемые на практике, с примерными оптовыми/рыночными ценами 2026 г. — базой для ROI. */
const SEED = [
  // Gildan
  { sku: 'G500', brand: 'Gildan', style: '5000', name: 'Heavy Cotton Tee', cost: 3.20, type: 'tee', supplier: 'catalog' },
  { sku: 'G640', brand: 'Gildan', style: '64000', name: 'Softstyle Tee', cost: 3.60, type: 'tee', supplier: 'catalog' },
  { sku: 'G185', brand: 'Gildan', style: '18500', name: 'Heavy Blend Hoodie', cost: 16.50, type: 'hoodie', supplier: 'catalog' },
  { sku: 'G180', brand: 'Gildan', style: '18000', name: 'Heavy Blend Crew', cost: 13.00, type: 'crew', supplier: 'catalog' },
  { sku: 'G200', brand: 'Gildan', style: '2000', name: 'Ultra Cotton Tee', cost: 3.85, type: 'tee', supplier: 'catalog' },
  { sku: 'G420', brand: 'Gildan', style: '42000', name: 'Performance Tee', cost: 4.50, type: 'tee', supplier: 'catalog' },
  { sku: 'G185F', brand: 'Gildan', style: '18600', name: 'Heavy Blend Full-Zip Hoodie', cost: 18.00, type: 'hoodie', supplier: 'catalog' },
  // Bella+Canvas
  { sku: 'BC3001', brand: 'Bella+Canvas', style: '3001', name: 'Jersey Tee', cost: 4.10, type: 'tee', supplier: 'catalog' },
  { sku: 'BC3001CVC', brand: 'Bella+Canvas', style: '3001CVC', name: 'CVC Jersey Tee', cost: 5.20, type: 'tee', supplier: 'catalog' },
  { sku: 'BC3413', brand: 'Bella+Canvas', style: '3413', name: 'Tri-Blend Tee', cost: 6.40, type: 'tee', supplier: 'catalog' },
  { sku: 'BC8800', brand: 'Bella+Canvas', style: '8800', name: 'Flowy Tank', cost: 5.60, type: 'tank', supplier: 'catalog' },
  { sku: 'BC3945', brand: 'Bella+Canvas', style: '3945', name: 'Drop Shoulder Fleece', cost: 17.50, type: 'crew', supplier: 'catalog' },
  { sku: 'BC3719', brand: 'Bella+Canvas', style: '3719', name: 'Sponge Fleece Hoodie', cost: 21.00, type: 'hoodie', supplier: 'catalog' },
  { sku: 'BC6400', brand: 'Bella+Canvas', style: '6400', name: 'Womens Relaxed Tee', cost: 4.60, type: 'tee', supplier: 'catalog' },
  // Next Level
  { sku: 'NL3600', brand: 'Next Level', style: '3600', name: 'Cotton Tee', cost: 4.00, type: 'tee', supplier: 'catalog' },
  { sku: 'NL6210', brand: 'Next Level', style: '6210', name: 'CVC Tee', cost: 5.25, type: 'tee', supplier: 'catalog' },
  { sku: 'NL6010', brand: 'Next Level', style: '6010', name: 'Tri-Blend Tee', cost: 6.10, type: 'tee', supplier: 'catalog' },
  // Comfort Colors
  { sku: 'CC1717', brand: 'Comfort Colors', style: '1717', name: 'Garment-Dyed Tee', cost: 6.50, type: 'tee', supplier: 'catalog' },
  { sku: 'CC1580', brand: 'Comfort Colors', style: '1580', name: 'Garment-Dyed Crew', cost: 22.00, type: 'crew', supplier: 'catalog' },
  { sku: 'CC1567', brand: 'Comfort Colors', style: '1567', name: 'Garment-Dyed Hoodie', cost: 26.00, type: 'hoodie', supplier: 'catalog' },
  // Independent Trading
  { sku: 'SS4500', brand: 'Independent', style: 'SS4500', name: 'Midweight Hoodie', cost: 18.50, type: 'hoodie', supplier: 'catalog' },
  { sku: 'IND4000', brand: 'Independent', style: 'IND4000', name: 'Heavyweight Hoodie', cost: 24.00, type: 'hoodie', supplier: 'catalog' },
  { sku: 'PRM1500', brand: 'Independent', style: 'PRM1500', name: 'Womens Cropped Hoodie', cost: 22.00, type: 'hoodie', supplier: 'catalog' },
  // Port & Co / Port Authority / Sport-Tek (собственные марки SanMar)
  { sku: 'PC61', brand: 'Port & Company', style: 'PC61', name: 'Essential Tee', cost: 2.75, type: 'tee', supplier: 'catalog' },
  { sku: 'PC54', brand: 'Port & Company', style: 'PC54', name: 'Core Cotton Tee', cost: 2.95, type: 'tee', supplier: 'catalog' },
  { sku: 'PC78H', brand: 'Port & Company', style: 'PC78H', name: 'Core Fleece Hoodie', cost: 13.50, type: 'hoodie', supplier: 'catalog' },
  { sku: 'PA700', brand: 'Port Authority', style: 'A700', name: 'Full-Length Apron', cost: 11.00, type: 'apron', supplier: 'catalog' },
  { sku: 'PAK500', brand: 'Port Authority', style: 'K500', name: 'Silk Touch Polo', cost: 14.00, type: 'polo', supplier: 'catalog' },
  { sku: 'ST350', brand: 'Sport-Tek', style: 'ST350', name: 'PosiCharge Tee', cost: 5.75, type: 'tee', supplier: 'catalog' },
  { sku: 'ST650', brand: 'Sport-Tek', style: 'ST650', name: 'Micropique Polo', cost: 12.00, type: 'polo', supplier: 'catalog' },
  // District
  { sku: 'DT6000', brand: 'District', style: 'DT6000', name: 'Very Important Tee', cost: 3.40, type: 'tee', supplier: 'catalog' },
  { sku: 'DT8100', brand: 'District', style: 'DT6100', name: 'V.I.T. Fleece Hoodie', cost: 15.00, type: 'hoodie', supplier: 'catalog' },
  // Champion
  { sku: 'CS700', brand: 'Champion', style: 'S700', name: 'Powerblend Hoodie', cost: 18.00, type: 'hoodie', supplier: 'catalog' },
  { sku: 'CT105', brand: 'Champion', style: 'T105', name: 'Heritage Tee', cost: 7.00, type: 'tee', supplier: 'catalog' },
  // Головные уборы
  { sku: 'R112', brand: 'Richardson', style: '112', name: 'Trucker Cap', cost: 7.50, type: 'hat', supplier: 'catalog' },
  { sku: 'R115', brand: 'Richardson', style: '115', name: 'Low Pro Trucker', cost: 7.75, type: 'hat', supplier: 'catalog' },
  { sku: 'YP6006', brand: 'Yupoong', style: '6006', name: 'Five-Panel Trucker', cost: 6.25, type: 'hat', supplier: 'catalog' },
  { sku: 'FF6511', brand: 'Flexfit', style: '6511', name: 'Twill Trucker', cost: 6.90, type: 'hat', supplier: 'catalog' },
  { sku: 'CP90', brand: 'Port & Company', style: 'CP90', name: 'Knit Beanie', cost: 3.50, type: 'hat', supplier: 'catalog' },
  // Сумки
  { sku: 'LB85R', brand: 'Liberty Bags', style: '8502', name: 'Cotton Canvas Tote', cost: 3.25, type: 'bag', supplier: 'catalog' },
  { sku: 'BE003', brand: 'BAGedge', style: 'BE003', name: 'Cotton Canvas Tote', cost: 2.80, type: 'bag', supplier: 'catalog' },
  // Детские / спортивные изделия
  { sku: 'G500B', brand: 'Gildan', style: '5000B', name: 'Youth Heavy Cotton Tee', cost: 3.00, type: 'tee', supplier: 'catalog' },
  { sku: 'BC3001Y', brand: 'Bella+Canvas', style: '3001Y', name: 'Youth Jersey Tee', cost: 3.90, type: 'tee', supplier: 'catalog' },
  // Добавлено в 1.39: модели с длинным рукавом, детские и женские фасоны, куртки и кепки dad hat,
  // которые цех использует при составлении смет уже в первую неделю. Цены оценочные из каталога, как выше;
  // подключите S&S или SanMar для получения актуальных цен.
  { sku: 'G540', brand: 'Gildan', style: '5400', name: "Heavy Cotton Long Sleeve Tee", cost: 5.60, type: 'tee', supplier: 'catalog' },
  { sku: 'G240', brand: 'Gildan', style: '2400', name: "Ultra Cotton Long Sleeve Tee", cost: 6.40, type: 'tee', supplier: 'catalog' },
  { sku: 'G800', brand: 'Gildan', style: '8000', name: "DryBlend Tee", cost: 3.60, type: 'tee', supplier: 'catalog' },
  { sku: 'G500L', brand: 'Gildan', style: '5000L', name: "Ladies Heavy Cotton Tee", cost: 3.60, type: 'tee', supplier: 'catalog' },
  { sku: 'G640L', brand: 'Gildan', style: '64000L', name: "Ladies Softstyle Tee", cost: 3.90, type: 'tee', supplier: 'catalog' },
  { sku: 'G185B', brand: 'Gildan', style: '18500B', name: "Youth Heavy Blend Hoodie", cost: 13.00, type: 'hoodie', supplier: 'catalog' },
  { sku: 'G180B', brand: 'Gildan', style: '18000B', name: "Youth Heavy Blend Crew", cost: 9.50, type: 'crew', supplier: 'catalog' },
  { sku: 'G125', brand: 'Gildan', style: '12500', name: "DryBlend Hoodie", cost: 21.00, type: 'hoodie', supplier: 'catalog' },
  { sku: 'BC3501', brand: 'Bella+Canvas', style: '3501', name: "Jersey Long Sleeve Tee", cost: 7.20, type: 'tee', supplier: 'catalog' },
  { sku: 'BC3480', brand: 'Bella+Canvas', style: '3480', name: "Jersey Tank", cost: 5.40, type: 'tank', supplier: 'catalog' },
  { sku: 'BC6004', brand: 'Bella+Canvas', style: '6004', name: "Women's Slim Fit Tee", cost: 4.60, type: 'tee', supplier: 'catalog' },
  { sku: 'NL6410', brand: 'Next Level', style: '6410', name: "Sueded Tee", cost: 6.30, type: 'tee', supplier: 'catalog' },
  { sku: 'NL1533', brand: 'Next Level', style: '1533', name: "Women's Ideal Racerback Tank", cost: 5.20, type: 'tank', supplier: 'catalog' },
  { sku: 'CC6030', brand: 'Comfort Colors', style: '6030', name: "Pocket Tee", cost: 8.20, type: 'tee', supplier: 'catalog' },
  { sku: 'CC6014', brand: 'Comfort Colors', style: '6014', name: "Long Sleeve Tee", cost: 10.50, type: 'tee', supplier: 'catalog' },
  { sku: 'CC9360', brand: 'Comfort Colors', style: '9360', name: "Tank Top", cost: 6.80, type: 'tank', supplier: 'catalog' },
  { sku: 'PC55', brand: 'Port & Company', style: 'PC55', name: "Core Blend Tee", cost: 3.60, type: 'tee', supplier: 'catalog' },
  { sku: 'PC90H', brand: 'Port & Company', style: 'PC90H', name: "Essential Fleece Hoodie", cost: 14.50, type: 'hoodie', supplier: 'catalog' },
  { sku: 'PC55P', brand: 'Port & Company', style: 'PC55P', name: "Core Blend Pocket Tee", cost: 5.40, type: 'tee', supplier: 'catalog' },
  { sku: 'PAC112', brand: 'Port Authority', style: 'C112', name: "Snapback Trucker Cap", cost: 5.20, type: 'hat', supplier: 'catalog' },
  { sku: 'PAJ317', brand: 'Port Authority', style: 'J317', name: "Core Soft Shell Jacket", cost: 28.00, type: 'jacket', supplier: 'catalog' },
  { sku: 'PAK110', brand: 'Port Authority', style: 'K110', name: "Dry Zone UV Polo", cost: 13.00, type: 'polo', supplier: 'catalog' },
  { sku: 'PAL500', brand: 'Port Authority', style: 'L500', name: "Ladies Silk Touch Polo", cost: 14.00, type: 'polo', supplier: 'catalog' },
  { sku: 'JZ29M', brand: 'Jerzees', style: '29M', name: "Dri-Power Tee", cost: 3.40, type: 'tee', supplier: 'catalog' },
  { sku: 'JZ996M', brand: 'Jerzees', style: '996M', name: "NuBlend Hoodie", cost: 15.00, type: 'hoodie', supplier: 'catalog' },
  { sku: 'HN5250', brand: 'Hanes', style: '5250', name: "Authentic Tee", cost: 3.30, type: 'tee', supplier: 'catalog' },
  { sku: 'YP6089M', brand: 'Yupoong', style: '6089M', name: "Classic Snapback", cost: 6.40, type: 'hat', supplier: 'catalog' },
  { sku: 'YP6245CM', brand: 'Yupoong', style: '6245CM', name: "Dad Hat", cost: 5.60, type: 'hat', supplier: 'catalog' },
  { sku: 'R110', brand: 'Richardson', style: '110', name: "R-Flex Trucker", cost: 9.00, type: 'hat', supplier: 'catalog' },
  { sku: 'ST850', brand: 'Sport-Tek', style: 'ST850', name: "Sport-Wick Stretch 1/4 Zip", cost: 16.00, type: 'crew', supplier: 'catalog' },
  { sku: 'RS3321', brand: 'Rabbit Skins', style: '3321', name: "Toddler Fine Jersey Tee", cost: 3.40, type: 'tee', supplier: 'catalog' },
  { sku: 'CTK121', brand: 'Carhartt', style: 'CTK121', name: "Midweight Hoodie", cost: 62.00, type: 'hoodie', supplier: 'catalog' },
  { sku: 'SP12', brand: 'Sportsman', style: 'SP12', name: "12-inch Knit Beanie", cost: 3.20, type: 'hat', supplier: 'catalog' },
]

export function initSuppliers(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS garments (
    id INTEGER PRIMARY KEY, sku TEXT UNIQUE, brand TEXT, style TEXT, name TEXT,
    cost REAL DEFAULT 0, type TEXT, supplier TEXT DEFAULT 'catalog',
    stock INTEGER, updated_at DATETIME );`)
  // Кэш результатов запросов к поставщикам на 12 часов: смета на 200 изделий требует один API-запрос, не 200.
  db.exec(`CREATE TABLE IF NOT EXISTS blank_cache (
    key TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at DATETIME );`)
  // Теперь закупочные заказы СОХРАНЯЮТСЯ. Раньше PO строился в памяти и удалялся сразу после
  // возврата ответа; не оставалось записи закупки для заказа и возможности оформить приёмку по ней. Пять
  // из шести конкурентов поддерживают приёмку; именно эта запись делает её возможной.
  db.exec(`CREATE TABLE IF NOT EXISTS purchase_orders (
    id INTEGER PRIMARY KEY, job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
    po_number TEXT, supplier TEXT, status TEXT DEFAULT 'draft',
    total_units INTEGER DEFAULT 0, est_cost REAL DEFAULT 0,
    order_id TEXT, submitted_at DATETIME, expected_at DATETIME,
    notes TEXT DEFAULT '', created_at DATETIME, updated_at DATETIME );`)
  db.exec(`CREATE TABLE IF NOT EXISTS po_lines (
    id INTEGER PRIMARY KEY, po_id INTEGER REFERENCES purchase_orders(id) ON DELETE CASCADE,
    sku TEXT, style TEXT, color TEXT, size TEXT,
    qty_ordered INTEGER DEFAULT 0, qty_received INTEGER DEFAULT 0, unit_cost REAL );`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_po_job ON purchase_orders(job_id);`)
  db.exec(`CREATE INDEX IF NOT EXISTS idx_poline_po ON po_lines(po_id);`)
  // Только дополнительное свидетельство. Старый статус никогда не преобразуется в подтверждение сотрудника.
  db.exec(`CREATE TABLE IF NOT EXISTS po_manual_confirmations (
    po_id INTEGER PRIMARY KEY REFERENCES purchase_orders(id) ON DELETE CASCADE,
    supplier TEXT NOT NULL, reference TEXT NOT NULL, manifest TEXT NOT NULL,
    recorded_by TEXT NOT NULL, confirmed_at TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS po_manual_confirmation_immutable BEFORE UPDATE ON po_manual_confirmations
    BEGIN SELECT RAISE(ABORT,'Manual purchase acknowledgement is immutable'); END;`)
  // Две позиции каталога имели неверные названия: 18600 — худи на полной молнии, V.I.T. Fleece — DT6100.
  // Проверяем старый текст, чтобы не изменять запись, которую уже обновила синхронизация цеха.
  run("UPDATE garments SET name='Heavy Blend Full-Zip Hoodie', type='hoodie' WHERE sku='G185F' AND name='Heavy Blend 1/4 Zip' AND supplier='catalog'")
  run("UPDATE garments SET style='DT6100' WHERE sku='DT8100' AND style='DT8100' AND name='V.I.T. Fleece Hoodie' AND supplier='catalog'")
  // Заполнить новые базовые модели в существующих организациях (идемпотентность по SKU).
  for (const g of SEED) {
    run(`INSERT INTO garments (sku, brand, style, name, cost, type, supplier, updated_at) VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(sku) DO NOTHING`,
      g.sku, g.brand, g.style, g.name, g.cost, g.type, g.supplier, now())
  }
}

export const listGarments = () => all('SELECT * FROM garments ORDER BY brand, style')
/** Является ли SKU одной из встроенных позиций каталога, добавляемых при каждом запуске? */
const STOCK_SKUS = new Set(SEED.map((g) => g.sku))
export const isStockCatalogSku = (sku) => STOCK_SKUS.has(String(sku || ''))

/**
 * Наиболее подходящая стоимость заготовки по произвольному названию изделия ("Gildan 5000 — Athletic Gold").
 * Основа расчёта ROI: превращает введённый в смету текст в стоимость.
 */
export function costFor(garmentText, preloadedRows = null) {
  const t = String(garmentText || '').toLowerCase()
  if (!t) return null
  // При массовом запросе (ROI по тысячам заказов всего цеха) каталог передаётся один раз вместо
  // повторного сканирования garments для каждой строки: проблема N+1 давала оценку ~11 с для крупного цеха.
  const rows = preloadedRows || all('SELECT * FROM garments')
  // Сначала совпадение по номеру модели (наиболее точное), затем по бренду и типу, затем только по типу.
  //
  // Раньше модель проверялась простым `t.includes(style)`, бралась ПЕРВАЯ подходящая строка по
  // rowid. Номер модели может быть началом других номеров, поэтому детская или премиальная модель
  // оценивалась и ЗАКАЗЫВАЛАСЬ как взрослая базовая модель, расположенная раньше в таблице:
  //
  //   "Gildan 5000B youth tee"  -> G500     (5000B есть в каталоге как G500B)
  //   "Bella+Canvas 3001CVC"    -> BC3001   (3001CVC есть в каталоге)
  //   "Bella 3001Y"             -> BC3001
  //   "Gildan 42000"            -> G200     ("42000" содержит "2000")
  //
  // Предупреждения не было: `matched` был true. Этот вызов расходует реальные деньги у
  // поставщика: PO уходил на неверную заготовку по неверной цене. Поэтому теперь номер модели должен
  // совпадать самостоятельно, не внутри более длинной буквенно-цифровой последовательности, и побеждает
  // наиболее точная позиция каталога, а не самая ранняя.
  // Заготовка, добавленная или исправленная ЦЕХОМ, имеет приоритет над встроенной строкой той же модели:
  // это цена, которую он действительно платит. Внутри каждой группы всё так же побеждает наиболее точная модель.
  const styled = rows.filter((g) => g.style).sort((a, b) =>
    (String(b.style).length - String(a.style).length) || ((b.supplier === 'shop') - (a.supplier === 'shop')))
  const hit = styled.find((g) => styleMatches(t, g.style))
  // Совпадение модели обозначает ИМЕННО ЭТО изделие, поэтому можно вернуть SKU.
  // `basis` указывает происхождение цены для каждого отображающего её экрана: собственная цена цеха,
  // оценка из встроенного каталога или, ниже, предположение на основе другого изделия.
  if (hit) return { cost: hit.cost, sku: hit.sku, name: `${hit.brand} ${hit.style}`, matched: true, basis: hit.supplier === 'shop' ? 'yours' : 'catalog' }
  // Резервный поиск по бренду и типу или только по типу ниже НЕ идентифицирует это изделие,
  // а подбирает что-то похожее. Он возвращал реальный SKU с `matched: true`, поэтому каждый бренд вне
  // поставляемого каталога из 43 строк незаметно заказывался как базовый Gildan или Bella по их цене:
  // "Nike DV7299 Dri-FIT Tee" заказывался как 300 × G500 по $3.20 с warnings: [], а ROI
  // показывал маржу 84.9%. То же было с "Carhartt K87", "Adidas A430", "Under Armour 1376843"
  // и "Custom cut-and-sew heavyweight hoodie".
  //
  // Они остаются полезны для ПРИБЛИЗИТЕЛЬНОЙ оценки заготовки, которой нет в каталоге, только для этого
  // они всегда и предназначались. Стоимость остаётся, SKU исключается, результат помечается приблизительным.
  // buildPurchaseOrder уже предупреждает о null SKU, а /po/submit его отклоняет.
  const approx = rows.find((g) => t.includes(g.brand.toLowerCase()) && t.includes(g.type))
    || rows.find((g) => t.includes(g.type))
  return approx
    ? { cost: approx.cost, sku: null, name: `${approx.brand} ${approx.style}`, matched: false, approximate: true, basis: 'approximate' }
    : null
}

/**
 * Обозначает ли `text` именно эту модель, а не просто содержит её символы?
 *
 * "5000" входит в "5000B", "2000" в "42000", но это разные изделия. Номер модели должен быть
 * самостоятельным: любой буквенно-цифровой символ с одной из сторон исключает совпадение.
 * Экспортировано, чтобы тесты могли зафиксировать четыре реально происходивших несовпадения.
 */
export function styleMatches(text, style) {
  const st = String(style || '').toLowerCase()
  if (!st) return false
  const i = String(text || '').toLowerCase().indexOf(st)
  if (i < 0) return false
  const t = String(text || '').toLowerCase()
  const before = i > 0 ? t[i - 1] : ''
  const after = i + st.length < t.length ? t[i + st.length] : ''
  return !/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)
}

/* ---------- подключения поставщиков (требуют учётных данных) ---------- */

/**
 * ⚠️ Учётные данные самого ЦЕХА всегда имеют приоритет; env — резерв только для локального/однопользовательского размещения.
 * При приоритете env один SS_ACCOUNT на сервере заставлял бы все организации рассчитывать сметы по ОДНОМУ аккаунту,
 * игнорируя их сохранённые ключи и рассчитывая заказы по чужим договорным тарифам.
 * `customerPrice` конфиденциальна для каждого аккаунта, поэтому это утечка данных, а не штатное значение.
 */
function creds(settings) {
  const pick = (own, envVar) => coreOnly?'':(String(own || '').trim() || process.env[envVar] || '')
  return {
    ss: { account: pick(settings?.ss_account, 'SS_ACCOUNT'), key: pick(settings?.ss_api_key, 'SS_API_KEY') },
    sanmar: { user: pick(settings?.sanmar_user, 'SANMAR_USER'), pass: pick(settings?.sanmar_pass, 'SANMAR_PASS'), cust: pick(settings?.sanmar_cust, 'SANMAR_CUST') },
    alpha: { account: pick(settings?.alpha_account, 'ALPHA_ACCOUNT'), pass: pick(settings?.alpha_pass, 'ALPHA_PASS') },
  }
}

export function supplierStatus(settings) {
  const c = creds(settings)
  const ss = !!(c.ss.account && c.ss.key)
  const sanmar = !!(c.sanmar.user && c.sanmar.pass)
  const alpha = !!(c.alpha.account && c.alpha.pass)
  return { ss, sanmar, alpha, connected: ss || sanmar || alpha, count: [ss, sanmar, alpha].filter(Boolean).length }
}

/* ==========================================================================================
 * АКТУАЛЬНАЯ СТОИМОСТЬ ЗАГОТОВОК — фактический запрос поставщику.
 *
 * Два протокола, одна структура ответа:
 *   S&S Activewear  REST v2, Basic auth. ПРОВЕРЕНО на api.ssactivewear.com.
 *   SanMar / Alpha  PromoStandards Pricing-and-Configuration v1.0.0 SOAP.
 *
 * ⚠️ Запрос к S&S не может быть `/products/?style=5000`: этот маршрут принимает собственные внутренние
 * идентификаторы S&S и на реальный номер модели отвечает `404 "Requested item(s) were not found"`.
 * Рабочий путь (так же устроен действующий портал Merch Troop) состоит из двух шагов:
 *   GET /v2/styles/?search=<text>   → выбрать лучший styleID
 *   GET /v2/products/?styleid=<id>  → все SKU цветов и размеров, у каждого своя цена
 * Цена каждого размера важна не только для точности: надбавка за 2XL перестаёт быть предполагаемой
 * настройкой и берётся фактической у поставщика.
 * ========================================================================================== */

const SS_BASE = process.env.SSACTIVEWEAR_API_BASE || 'https://api.ssactivewear.com/v2'

function ssAuthHeader(c) { return `Basic ${Buffer.from(`${c.account}:${c.key}`).toString('base64')}` }

async function ssJson(pathAndQuery, c, { timeoutMs = 8000 } = {}) {
  requireOptionalModule()
  const res = await fetch(`${SS_BASE}${pathAndQuery}`, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Authorization: ssAuthHeader(c), Accept: 'application/json' },
  })
  const text = await res.text()
  let json; try { json = JSON.parse(text) } catch { json = null }
  if (!res.ok) {
    const msg = json?.errors?.[0]?.message || `${res.status}`
    throw new Error(`S&S ${res.status}: ${String(msg).slice(0, 160)}`)
  }
  return Array.isArray(json) ? json : []
}

const normCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const normNum = (v) => { const c = normCode(v); return /^\d+$/.test(c) ? (c.replace(/^0+/, '') || '0') : c }
const normText = (v) => String(v || '').toLowerCase().replace(/\bgrey\b/g, 'gray').replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * Оценить результат поиска модели. Одного номера недостаточно для идентификации изделия:
 * поиск "5000" в S&S выдаёт Bayside 5000 раньше Gildan 5000, поэтому расчёт заказа Gildan по
 * одному номеру незаметно подставляет другую заготовку. Бренд — существенный фактор оценки,
 * а не только средство разрешения равенства.
 */
export function ssStyleHitScore(hit = {}, wantStyle = '', wantBrand = '') {
  const wanted = normCode(wantStyle)
  if (!wanted) return 0
  const style = normCode(hit.styleName), part = normCode(hit.partNumber)
  let score = 0
  if (style && style === wanted) score = 300
  else if (/^\d+$/.test(wanted) && normNum(hit.styleName) === normNum(wantStyle)) score = 260
  else if (part && part === wanted) score = 220
  else if (/^\d+$/.test(wanted) && normNum(hit.partNumber) === normNum(wantStyle)) score = 180
  else if (style.startsWith(wanted) || wanted.startsWith(style)) score = 90
  if (!score) return 0
  const brand = normText(hit.brandName)
  if (wantBrand) {
    const wb = normText(wantBrand)
    if (brand === wb) score += 120
    else if (brand.includes(wb) || wb.includes(brand)) score += 80
    else score -= 90            // Номер верен, бренд нет: помещаем ниже любого совпадения бренда.
  }
  return score
}

/** Разбить "Gildan 5000 Heavy Cotton — Black" на бренд и номер модели для поиска. */
export function parseGarmentText(text) {
  // Телефон и дата представляют собой последовательности цифр с разделителями; оба раньше читались
  // как код модели: "call us at 714-555-1234 about 48 tees" давал модель 714, и этот номер затем
  // уходил в запрос поставщику. Ни телефон, ни дата никогда не являются моделью. countableText
  // исключает их, оставляя остальной текст без изменений, поэтому "Gildan 5000" сохраняется.
  const raw = countableText(String(text || '')).trim()
  const BRANDS = ['bella+canvas', 'bella canvas', 'bella', 'gildan', 'next level', 'comfort colors', 'independent trading',
    'district', 'port & company', 'port authority', 'sport-tek', 'american apparel', 'champion', 'richardson',
    'yupoong', 'flexfit', 'liberty bags', 'bagedge', 'jerzees', 'hanes', 'alstyle', 'anvil', 'bayside', 'los angeles apparel']
  const lower = raw.toLowerCase()
  const brand = BRANDS.find((b) => lower.includes(b)) || ''
  // Коды моделей выглядят как 5000 / 3001CVC / PC61 / 18500 — цифры с возможными буквами.
  // ⚠️ Первое число в реальном запросе — КОЛИЧЕСТВО, а не модель: "200 Gildan 5000 in
  // Black" разбиралось как модель 200, и цена бралась бы из любого ответа S&S на "200". Поэтому ищем
  // ПОСЛЕ бренда, если он имеется, иначе исключаем начальный шаблон "<n> <garment-word>".
  const brandAt = brand ? lower.indexOf(brand) : -1
  const scanFrom = brandAt >= 0 ? raw.slice(brandAt + brand.length)
    : raw.replace(/^\s*\d[\d,]*\s*(?:x\s*)?(?=[a-z])/i, '')
  const QTY_WORD = /^(?:tee|tees|t-?shirt|t-?shirts|shirt|shirts|hoodie|hoodies|crew|crews|hat|hats|cap|caps|bag|bags|tank|tanks|piece|pieces|pcs|units?|of)\b/i
  // После названия бренда число ЯВЛЯЕТСЯ номером модели, даже если дальше указано изделие
  // ("Gildan 18500 hoodies"): защита от количества применима только к тексту без опорного бренда.
  const pick = (text, guardQty = true) => {
    for (const m of text.matchAll(/\b([A-Za-z]{0,3}\d{2,6}[A-Za-z]{0,4})\b/g)) {
      const code = m[1]
      if (/^(19|20)\d{2}$/.test(code)) continue                       // Год, не модель.
      const after = text.slice(m.index + code.length).trimStart()
      if (guardQty && /^\d+$/.test(code) && QTY_WORD.test(after)) continue  // "150 tees" — это количество.
      return code
    }
    return ''
  }
  const style = pick(scanFrom, brandAt < 0) || (brandAt >= 0 ? pick(raw.replace(/^\s*\d[\d,]*\s*(?:x\s*)?(?=[a-z])/i, '')) : '')
  return { brand, style, raw }
}

/** Определить одну модель S&S по произвольному тексту. При отсутствии подходящей оценки возвращаем null вместо догадки. */
export async function ssResolveStyle(text, c, { timeoutMs = 8000 } = {}) {
  const { brand, style } = parseGarmentText(text)
  const query = style || String(text || '').trim()
  if (!query) return null
  const hits = await ssJson(`/styles/?search=${encodeURIComponent(query)}&pageSize=25`, c, { timeoutMs })
  let best = null, bestScore = 0
  for (const h of hits) {
    const s = ssStyleHitScore(h, style || query, brand)
    if (s > bestScore) { best = h; bestScore = s }
  }
  return best ? { ...best, _score: bestScore } : null
}

/**
 * Актуальный запрос S&S. Возвращает одну строку на SKU цвета/размера с его собственной ценой и остатком.
 * `customerPrice` — ДОГОВОРНАЯ цена цеха, поэтому учётные данные принадлежат конкретному цеху,
 * а не всей платформе: один цех не должен рассчитывать сметы по чужим тарифам.
 */
export async function lookupSS(styleText, settings, { timeoutMs = 8000 } = {}) {
  const c = creds(settings).ss
  if (!(c.account && c.key)) return null
  const style = await ssResolveStyle(styleText, c, { timeoutMs })
  if (!style) return []
  const rows = await ssJson(`/products/?styleid=${encodeURIComponent(style.styleID)}&pageSize=500`, c, { timeoutMs })
  return rows.map((r) => ({
    source: 'S&S Activewear', sku: r.sku, brand: r.brandName || style.brandName,
    style: style.styleName, name: style.title || r.styleName || style.styleName,
    color: r.colorName, size: r.sizeName,
    cost: Number(r.customerPrice ?? r.piecePrice) || null,
    casePrice: Number(r.casePrice) || null,
    msrp: Number(r.retailPrice) || null,
    stock: Number(r.qty) || 0,
    image: r.colorFrontImage ? `https://cdn.ssactivewear.com/${r.colorFrontImage}` : null,
  }))
}

/* ---------- PromoStandards (SanMar, AlphaBroder) ---------- */

// По умолчанию используются опубликованные SanMar маршруты PromoStandards; цех может переопределить
// любой из них в настройках, если его аккаунт предоставлен на другом хосте.
const SANMAR_PPC = process.env.SANMAR_PPC_URL || 'https://ws.sanmar.com:8080/promostandards/PricingAndConfigurationServiceBinding'
const SANMAR_INV = process.env.SANMAR_INV_URL || 'https://ws.sanmar.com:8080/promostandards/InventoryServiceBindingV2final'

const xmlEsc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Один SOAP-запрос PromoStandards. Структура Envelope, SOAPAction и контракт ErrorMessage
 * проверены вживую на хосте PromoStandards S&S (тот же стандарт 1.0.0):
 * неверное поле возвращает <ErrorMessage><code>125</code>… с HTTP 200, поэтому 200 НЕ означает
 * успех и содержимое ответа нужно проверять.
 */
// ⚠️ Защита SSRF. `endpoint` может задаваться цехом (sanmar_ppc_url / alpha_ppc_url), иначе пробный
// аккаунт мог бы направить запрос на 127.0.0.1 или IP метаданных облака, а затем прочитать ответ
// через возвращаемую ошибку/данные позиций. Требуем https, запрещаем учётные данные в URL и
// отклоняем хосты в виде IP или имена, которые не принадлежат известному домену поставщика. Все
// хосты, нужные реальной интеграции, находятся под доменами этих поставщиков; остальные отклоняются.
const PROMO_HOST_RE = /(^|\.)(sanmar\.com|sanmarcanada\.com|ssactivewear\.com|alphabroder\.com|appareldownload\.com|promostandards\.org)$/i
function assertSafePromoEndpoint(endpoint) {
  let u
  try { u = new URL(String(endpoint)) } catch { throw new Error('Invalid supplier endpoint URL') }
  if (u.protocol !== 'https:') throw new Error('Supplier endpoint must be https')
  if (u.username || u.password) throw new Error('Supplier endpoint must not embed credentials')
  const host = u.hostname.toLowerCase()
  // Полностью запрещаем IP-адреса в качестве хоста (loopback, частные, link-local и адрес метаданных 169.254.169.254).
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host === 'localhost') {
    throw new Error('Supplier endpoint host is not allowed')
  }
  if (!PROMO_HOST_RE.test(host)) throw new Error('Supplier endpoint host is not an approved distributor')
  return u.toString()
}

export async function psSoap({ endpoint, action, xml, timeoutMs = 10000 }) {
  requireOptionalModule()
  const safe = assertSafePromoEndpoint(endpoint)
  const res = await fetch(safe, {
    method: 'POST',
    redirect: 'manual',                 // Никогда не следуем перенаправлению на внутренний хост.
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: action },
    body: xml,
  })
  if (!res.ok) throw new Error(`PromoStandards HTTP ${res.status}`)
  // Ограничиваем потоковое тело ответа, а не только Content-Length (удалённый сервис может не передать заголовок).
  const chunks=[];let bytes=0
  for await (const chunk of res.body) {bytes+=chunk.length;if(bytes>4e6)throw new Error('Supplier response exceeds the supported size');chunks.push(chunk)}
  const text=Buffer.concat(chunks).toString('utf8')
  parsePromoXml(text)
  return text
}

function ppcEnvelope({ user, pass, productId }) {
  return `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns="http://www.promostandards.org/WSDL/PricingAndConfiguration/1.0.0/" xmlns:shar="http://www.promostandards.org/WSDL/PricingAndConfiguration/1.0.0/SharedObjects/"><soapenv:Header/><soapenv:Body><ns:GetConfigurationAndPricingRequest><shar:wsVersion>1.0.0</shar:wsVersion><shar:id>${xmlEsc(user)}</shar:id><shar:password>${xmlEsc(pass)}</shar:password><shar:productId>${xmlEsc(productId)}</shar:productId><shar:currency>USD</shar:currency><shar:fobId>1</shar:fobId><shar:priceType>Net</shar:priceType><shar:localizationCountry>US</shar:localizationCountry><shar:localizationLanguage>en</shar:localizationLanguage><shar:configurationType>Blank</shar:configurationType></ns:GetConfigurationAndPricingRequest></soapenv:Body></soapenv:Envelope>`
}

/** Извлечь все <PartPrice> из ответа PPC и свести к одной строке на позицию. */
export function parsePpcParts(xmlText) {
  const out = []
  const parts = String(xmlText || '').match(/<(?:\w+:)?Part>[\s\S]*?<\/(?:\w+:)?Part>/gi) || []
  for (const p of parts) {
    const one = (tag) => { const m = p.match(new RegExp(`<(?:\\w+:)?${tag}>([^<]*)</(?:\\w+:)?${tag}>`, 'i')); return m ? m[1].trim() : null }
    const prices = [...p.matchAll(/<(?:\w+:)?PartPrice>[\s\S]*?<\/(?:\w+:)?PartPrice>/gi)].map((m) => {
      const b = m[0]
      const g = (tag) => { const mm = b.match(new RegExp(`<(?:\\w+:)?${tag}>([^<]*)</(?:\\w+:)?${tag}>`, 'i')); return mm ? mm[1].trim() : null }
      return { minQty: Number(g('minQuantity')) || 1, price: Number(g('price')) || null }
    }).filter((x) => x.price != null).sort((a, b) => a.minQty - b.minQty)
    out.push({
      partId: one('partId'), description: one('partDescription'),
      color: one('ColorName') || one('colorName'), size: one('LabelSize') || one('labelSize'),
      breaks: prices, cost: prices.length ? prices[0].price : null,
    })
  }
  return out
}

/**
 * SanMar через PromoStandards. productId SanMar — номер модели ("PC61"), в отличие от S&S,
 * который использует собственное пространство SKU; в этом причина разделения функций.
 */
export async function lookupSanMar(styleText, settings, { timeoutMs = 10000 } = {}) {
  const c = creds(settings).sanmar
  if (!(c.user && c.pass)) return null
  const { style } = parseGarmentText(styleText)
  const productId = style || String(styleText || '').trim()
  if (!productId) return []
  const endpoint = settings?.sanmar_ppc_url || SANMAR_PPC
  const xml = await psSoap({ endpoint, action: 'getConfigurationAndPricing', xml: ppcEnvelope({ user: c.user, pass: c.pass, productId }), timeoutMs })
  return parsePpcParts(xml).map((p) => ({
    source: 'SanMar', sku: p.partId, brand: 'SanMar', style: productId,
    name: p.description || productId, color: p.color, size: p.size,
    cost: p.cost, breaks: p.breaks, stock: null, image: null,
  }))
}

/** AlphaBroder использует тот же стандарт PPC на собственном хосте. */
export async function lookupAlpha(styleText, settings, { timeoutMs = 10000 } = {}) {
  const c = creds(settings).alpha
  if (!(c.account && c.pass)) return null
  const endpoint = settings?.alpha_ppc_url || process.env.ALPHA_PPC_URL
  if (!endpoint) return null   // Не предполагаем имя хоста: неизвестный маршрут не означает подключение.
  const { style } = parseGarmentText(styleText)
  const productId = style || String(styleText || '').trim()
  const xml = await psSoap({ endpoint, action: 'getConfigurationAndPricing', xml: ppcEnvelope({ user: c.account, pass: c.pass, productId }), timeoutMs })
  return parsePpcParts(xml).map((p) => ({
    source: 'AlphaBroder', sku: p.partId, brand: 'AlphaBroder', style: productId,
    name: p.description || productId, color: p.color, size: p.size, cost: p.cost, breaks: p.breaks, stock: null, image: null,
  }))
}

/* ---------- PromoStandards Inventory Service v2.0.0 (актуальные остатки) ---------- */

/**
 * Envelope GetInventoryLevelsRequest для PromoStandards Inventory Service v2.0.0.
 *
 * ⚠️ НЕ ПРОВЕРЕНО. Pricing-and-Configuration выше проверен на хосте PromoStandards S&S;
 * этот Envelope Inventory-v2 соответствует опубликованной спецификации PromoStandards 2.0.0
 * (пространства имён, wsVersion 2.0.0, id/password/productId), но НЕ проверен на реальном
 * аккаунте SanMar: учётных данных SanMar пока нет. После подключения аккаунта он должен
 * работать как есть, а до тех пор все вызывающие участки переходят к null либо пустому ответу
 * (см. sanmarInventory / liveInventory), не вызывая исключения в расчёте сметы.
 */
function invEnvelope({ user, pass, productId }) {
  return `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns="http://www.promostandards.org/WSDL/Inventory/2.0.0/" xmlns:shar="http://www.promostandards.org/WSDL/Inventory/2.0.0/SharedObjects/"><soapenv:Header/><soapenv:Body><ns:GetInventoryLevelsRequest><shar:wsVersion>2.0.0</shar:wsVersion><shar:id>${xmlEsc(user)}</shar:id><shar:password>${xmlEsc(pass)}</shar:password><shar:productId>${xmlEsc(productId)}</shar:productId></ns:GetInventoryLevelsRequest></soapenv:Body></soapenv:Envelope>`
}

/**
 * Преобразуем GetInventoryLevelsResponse в одну строку на <PartInventory>, независимо от пространства имён
 * (по аналогии с parsePpcParts). Каждая позиция содержит общее количество и, при наличии,
 * разбивку по складам <InventoryLocation>. quantityAvailable позиции считывается из раздела
 * ВНЕ InventoryLocationArray, поэтому число одного склада не принимается за общее;
 * если общий остаток в ответе отсутствует, суммируем склады.
 */
export function parseInventoryLevels(xmlText) {
  const out = []
  const parts = String(xmlText || '').match(/<(?:\w+:)?PartInventory>[\s\S]*?<\/(?:\w+:)?PartInventory>/gi) || []
  for (const p of parts) {
    const one = (tag) => { const m = p.match(new RegExp(`<(?:\\w+:)?${tag}>([^<]*)</(?:\\w+:)?${tag}>`, 'i')); return m ? m[1].trim() : null }
    // Разбивка по складам (необязательно).
    const warehouses = [...p.matchAll(/<(?:\w+:)?InventoryLocation>[\s\S]*?<\/(?:\w+:)?InventoryLocation>/gi)].map((m) => {
      const b = m[0]
      const g = (tag) => { const mm = b.match(new RegExp(`<(?:\\w+:)?${tag}>([^<]*)</(?:\\w+:)?${tag}>`, 'i')); return mm ? mm[1].trim() : null }
      const val = b.match(/<(?:\w+:)?value>([^<]*)<\/(?:\w+:)?value>/i)
      return { id: g('inventoryLocationId'), name: g('inventoryLocationName'), quantity: val ? Number(val[1]) : null }
    })
    // Общий остаток позиции = quantityAvailable вне любого InventoryLocationArray.
    const partOnly = p.replace(/<(?:\w+:)?InventoryLocationArray>[\s\S]*?<\/(?:\w+:)?InventoryLocationArray>/gi, '')
    const totalM = partOnly.match(/<(?:\w+:)?quantityAvailable>[\s\S]*?<(?:\w+:)?value>([^<]*)<\/(?:\w+:)?value>[\s\S]*?<\/(?:\w+:)?quantityAvailable>/i)
    let quantity = totalM ? Number(totalM[1]) : null
    if (!Number.isFinite(quantity) && warehouses.length) quantity = warehouses.reduce((s, w) => s + (Number(w.quantity) || 0), 0)
    out.push({
      partId: one('partId'), sku: one('partId'),
      color: one('partColor') || one('ColorName') || one('colorName'),
      size: one('labelSize') || one('LabelSize'),
      quantity: Number.isFinite(quantity) ? quantity : null,
      warehouses: warehouses.length ? warehouses : undefined,
    })
  }
  return out
}

/** Общий запрос PromoStandards Inventory-v2. SanMar и AlphaBroder используют один стандарт. */
async function psInventoryLevels({ endpoint, user, pass, productId, source, timeoutMs = 10000 }) {
  const xml = await psSoap({ endpoint, action: 'getInventoryLevels', xml: invEnvelope({ user, pass, productId }), timeoutMs })
  return parseInventoryLevels(xml).map((r) => ({
    source, sku: r.sku || r.partId, partId: r.partId, style: productId,
    color: r.color, size: r.size, quantity: r.quantity, warehouses: r.warehouses,
  }))
}

/**
 * Актуальные остатки SanMar через PromoStandards Inventory Service v2.0.0 getInventoryLevels.
 * Возвращает null при отсутствии учётных данных SanMar, [] при отсутствии запроса и, поскольку
 * SanMar НЕ ПРОВЕРЕН (реальных учётных данных нет), null при ЛЮБОЙ ошибке, чтобы сбой поставщика
 * не вызывал исключения в смете. productId — номер модели, точно как в lookupSanMar.
 */
export async function sanmarInventory(styleText, settings, { timeoutMs = 10000 } = {}) {
  try {
    const c = creds(settings).sanmar
    if (!(c.user && c.pass)) return null
    const { style } = parseGarmentText(styleText)
    const productId = style || String(styleText || '').trim()
    if (!productId) return []
    const endpoint = settings?.sanmar_inv_url || SANMAR_INV
    return await psInventoryLevels({ endpoint, user: c.user, pass: c.pass, productId, source: 'SanMar', timeoutMs })
  } catch { return null }   // Непроверенный маршрут — при сбое возвращаем пустой результат, не исключение.
}

/** AlphaBroder использует тот же стандарт Inventory-v2 на своём хосте. Не угадываем хост, см. lookupAlpha. */
export async function alphaInventory(styleText, settings, { timeoutMs = 10000 } = {}) {
  try {
    const c = creds(settings).alpha
    if (!(c.account && c.pass)) return null
    const endpoint = settings?.alpha_inv_url || process.env.ALPHA_INV_URL
    if (!endpoint) return null   // Неизвестный маршрут не означает подключение.
    const { style } = parseGarmentText(styleText)
    const productId = style || String(styleText || '').trim()
    if (!productId) return []
    return await psInventoryLevels({ endpoint, user: c.account, pass: c.pass, productId, source: 'AlphaBroder', timeoutMs })
  } catch { return null }
}

/**
 * Единый поиск актуальных остатков: опрашиваем всех подключённых поставщиков в том же порядке и
 * формате, что lookupLive. S&S уже возвращает остатки в lookupSS (REST); его поведение не меняем,
 * только преобразуем в структуру остатков { source, sku, color, size, quantity }.
 * SanMar / AlphaBroder отвечают через PromoStandards Inventory v2. Промис всегда разрешается:
 * неподключённый поставщик или сбой дают пустые строки, а не блокируют смету из-за остатков.
 */
export async function liveInventory(style, settings, { timeoutMs = 8000, limit = 40 } = {}) {
  const st = supplierStatus(settings)
  const errors = []
  if (st.ss) {
    try {
      const r = await lookupSS(style, settings, { timeoutMs })
      if (r?.length) {
        const rows = r.map((x) => ({ source: 'S&S Activewear', sku: x.sku, color: x.color, size: x.size, quantity: Number(x.stock) || 0 }))
        return { source: 'S&S Activewear', live: true, rows: limit > 0 ? rows.slice(0, limit) : rows }
      }
    } catch (e) { errors.push(`S&S: ${e.message}`) }
  }
  if (st.sanmar) {
    try { const r = await sanmarInventory(style, settings, { timeoutMs }); if (r?.length) return { source: 'SanMar', live: true, rows: limit > 0 ? r.slice(0, limit) : r } }
    catch (e) { errors.push(`SanMar: ${e.message}`) }
  }
  if (st.alpha) {
    try { const r = await alphaInventory(style, settings, { timeoutMs }); if (r?.length) return { source: 'AlphaBroder', live: true, rows: limit > 0 ? r.slice(0, limit) : r } }
    catch (e) { errors.push(`AlphaBroder: ${e.message}`) }
  }
  return { source: null, live: false, rows: [], errors: errors.length ? errors : undefined }
}

/**
 * Единый поиск: опрашиваем всех подключённых поставщиков, резервный источник — локальный каталог.
 * Всегда возвращаем { source, products[] }, чтобы UI никогда не был пустым.
 */
export async function lookupLive(style, settings, { timeoutMs = 8000, limit = 40 } = {}) {
  const st = supplierStatus(settings)
  const errors = []
  if (st.ss) {
    try { const r = await lookupSS(style, settings, { timeoutMs }); if (r?.length) return { source: 'S&S Activewear', live: true, products: limit > 0 ? r.slice(0, limit) : r } }
    catch (e) { errors.push(`S&S: ${e.message}`) }
  }
  if (st.sanmar) {
    try { const r = await lookupSanMar(style, settings, { timeoutMs }); if (r?.length) return { source: 'SanMar', live: true, products: limit > 0 ? r.slice(0, limit) : r } }
    catch (e) { errors.push(`SanMar: ${e.message}`) }
  }
  if (st.alpha) {
    try { const r = await lookupAlpha(style, settings, { timeoutMs }); if (r?.length) return { source: 'AlphaBroder', live: true, products: limit > 0 ? r.slice(0, limit) : r } }
    catch (e) { errors.push(`AlphaBroder: ${e.message}`) }
  }
  const q = String(style || '').toLowerCase()
  const rows = all('SELECT * FROM garments WHERE lower(style) LIKE ? OR lower(name) LIKE ? OR lower(brand) LIKE ? OR lower(sku) LIKE ?',
    `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`)
  return { source: 'catalog', live: false, products: rows, errors: errors.length ? errors : undefined }
}

const PO_COLORS = ['black', 'white', 'navy', 'heather', 'charcoal', 'red', 'royal', 'forest', 'maroon', 'sand', 'gold', 'orange', 'green', 'blue', 'purple', 'pink', 'gray', 'grey', 'ash', 'natural', 'kelly', 'cardinal', 'brown', 'teal']
/**
 * Цвет ЗАГОТОВКИ, а не цвет краски.
 *
 * Раньше использовалось `PO_COLORS.find(c => text.includes(c))`, возвращающее первый цвет
 * в МАССИВЕ, а не первый в ТЕКСТЕ. Смета пишет заготовку и нанесение в одной строке,
 * поэтому описание красок имело приоритет, а весь тираж без предупреждения заказывался в неверном цвете:
 * цвет был найден, значит `if (!color)` не срабатывал:
 *
 *   "Gildan 5000 Tee — White — 3/0 Front (black, red, navy ink)" заказывался в чёрном
 *   "Gildan 5000 Tee — Navy (white ink)"                         заказывался в белом
 *   "Comfort Colors 1717 — Sand — 1/0 left chest (black ink)"    заказывался в чёрном
 *
 * Два правила о МЕСТЕ нахождения цвета, а не о перечне цветов:
 *  1. Скобки содержат описание краски. Не подбираем цвет заготовки по их содержимому.
 *  2. Цвет изделия следует за моделью, в формате "Style — Colour", который формирует смета
 *     и по которому `buildPurchaseOrder` уже разделяет строку. Сначала ищем в этом фрагменте;
 *     при отсутствии цвета используем всю строку, чтобы "Black Gildan 5000 — 3/0 front" всё же
 *     распознавалось, а неверный заказ не сменился пропущенным.
 * В пределах области побеждает САМЫЙ РАННИЙ цвет в тексте: "Charcoal Heather" — charcoal.
 */
const scanColor = (scope) => {
  let best = null
  for (const c of PO_COLORS) {
    const m = new RegExp(`\\b${c}\\b`).exec(scope)
    if (m && (best === null || m.index < best.at)) best = { color: c, at: m.index }
  }
  return best?.color || ''
}
const colorFrom = (text) => {
  const raw = String(text || '').toLowerCase().replace(/\([^)]*\)/g, ' ') // Правило 1: цвет краски не является цветом заготовки.
  const dash = raw.indexOf('—')
  return (dash >= 0 && scanColor(raw.slice(dash + 1))) || scanColor(raw) // Правило 2: сначала фрагмент цвета.
    || bareColor(text) // Правило 3: "Gildan 5000 T-shirt (Black) — 1/0 Front"; в скобках только цвет.
}
/** В предложениях с пошаговым заполнением цвет изделия записывается в скобках после артикула.
 *  Скобки с одним лишь названием цвета описывают изделие; "(white ink)" и "(2 color front)"
 *  по-прежнему описывают нанесение. */
const bareColor = (text) => {
  const inside = /\(([^()]*)\)\s*(?:—|$)/.exec(String(text || ''))?.[1]?.trim().toLowerCase()
  const found = inside ? scanColor(inside) : ''
  return found && found.toLowerCase() === inside ? found : ''
}

/**
 * Защита от разделённой отгрузки. Дословно из спецификации SanMar: "Submitting multiple lines for the
 * same product can result in inventory being sourced from a warehouse with insufficient stock."
 * Поэтому перед отправкой любого PO объединяем строки ровно в одну на (sku|style, color, size),
 * суммируя количества. Эта функция — единственное место с данной гарантией; она чистая,
 * проверяется модульными тестами, поэтому регрессия не останется незамеченной.
 */
export function consolidatePoLines(lines) {
  const map = new Map()
  for (const l of lines || []) {
    const qty = Number(l.qty) || 0
    if (qty <= 0) continue
    const key = `${String(l.sku || l.style || '').toUpperCase()}|${String(l.color || '').toLowerCase()}|${String(l.size || '').toUpperCase()}`
    const cur = map.get(key)
    if (cur) cur.qty += qty
    else map.set(key, { sku: l.sku || null, style: l.style || '', color: l.color || '', size: l.size || '', qty, unit_cost: l.unit_cost ?? null })
  }
  return [...map.values()]
}

/**
 * Формируем PO поставщику для изделий в заказе, объединённый по (style,color,size), чтобы исключить
 * разделённые отгрузки. Если аккаунт не подключён, возвращаем документ PO для отправки цехом вручную.
 */
export function buildPurchaseOrder(job, sizes, garmentText, settings, exact = null) {
  const match = costFor(garmentText)
  // `exact` — данные, которые смета получила из актуального каталога поставщика: SKU каждого
  // размера и собственное название цвета поставщика. Если они есть для каждого заказанного размера, PO
  // указывает точные заготовки, а не код уровня модели.
  const skus = exact?.skus && typeof exact.skus === 'object' ? exact.skus : null
  const color = (skus && exact.color) || colorFrom(garmentText)
  const style = (String(garmentText || '').split('—')[0].trim()) || match?.name || ''
  const raw = Object.entries(sizes || {}).filter(([, q]) => Number(q) > 0)
    .map(([size, qty]) => ({ sku: skus?.[String(size).toUpperCase()] || match?.sku || null, style, color, size, qty: Number(qty), unit_cost: match?.cost ?? null }))
  const exactSkus = !!skus && raw.length > 0 && raw.every((l) => skus[String(l.size).toUpperCase()])
  const lines = consolidatePoLines(raw) // Одна строка на (sku,color,size), количества суммируются: без разделения отгрузки.
  const total = lines.reduce((s, l) => s + l.qty * (l.unit_cost || 0), 0)
  const st = supplierStatus(settings)
  const warnings = []
  // `!match` был слишком узкой проверкой: приблизительный результат не является совпадением, а раньше вместе с ним
  // поступали действительный SKU и matched:true, поэтому цех не видел предупреждения перед неверной закупкой.
  if (skus && !exactSkus) warnings.push('Some sizes on this line have no distributor SKU yet — open the quote, check stock, and save it again.')
  if (!exactSkus && (!match || !match.matched)) {
    warnings.push(match
      ? `No catalog SKU matched "${style}" — costed as ${match.name} for planning only. Set the exact style before submitting.`
      : 'No catalog SKU matched — set the exact style before submitting.')
  }
  if (!color) warnings.push('No garment color detected — confirm the color on the order.')
  return {
    job: job.job_number, garment: garmentText, color: color || null,
    lines,
    total_units: lines.reduce((s, l) => s + l.qty, 0),
    est_cost: Math.round(total * 100) / 100,
    supplier: st.ss ? 'S&S Activewear' : st.sanmar ? 'SanMar' : st.alpha ? 'AlphaBroder' : null,
    status: 'manual_required',
    // Конструктор определяет коды моделей каталога, а не размерно-цветовые идентификаторы поставщика.
    // Даже для одного размера нельзя отправлять непроверенный код модели как идентификатор заказа.
    submission_ready: false,
    // true, когда в каждой строке есть собственный SKU поставщика для соответствующих размера и цвета,
    // полученный из актуальных остатков при расчёте сметы. Размещение заказа всё равно выполняет цех, см. примечание.
    exact_skus: exactSkus,
    sku_source: exactSkus ? (exact.source || null) : null,
    submission_note: exactSkus
      ? `Each line carries the ${exact.source || 'distributor'} SKU for its size and color, taken from live stock on the quote. Download this PO and enter those SKUs in the supplier portal, then record the supplier confirmation here. This software does not place the order for you.`
      : st.ss
      ? 'Exact supplier SKUs for each size and color are not connected to this PO. Download it and place the order in the supplier portal, then record the supplier confirmation here.'
      : 'Download this PO and place the order with your supplier. Record it here only after the supplier has confirmed the order. This software does not submit SanMar or AlphaBroder orders.',
    warnings,
  }
}

/**
 * Закупочный заказ для ВСЕГО производственного заказа: всех изделий, а не только первого.
 *
 * buildPurchaseOrder выше принимает одну модель и одну сетку, как раньше и устроен был заказ:
 * шаг конвертации объединял размеры всех строк в плоскую сетку и оставлял описание первой
 * строки как `garment`. Поэтому для заказа футболок и худи закупалась модель футболки на
 * весь тираж, а худи не закупались вовсе; цех узнавал это в день печати.
 *
 * `lines` — это jobs.line_sizes: [{ description, garment, sizes }], одна запись на размерную строку сметы.
 * Каждая оценивается по СВОЕЙ модели, затем строки объединяются: две модели остаются двумя
 * группами (consolidatePoLines группирует по sku|style + цвет + размер), а гарантия против
 * разделения отгрузки остаётся. К предупреждениям добавляется название соответствующего изделия,
 * поскольку "No catalog SKU matched" бесполезно для PO из трёх моделей.
 */
const exactOf = (l) => (l?.skus ? { skus: l.skus, color: l.sku_color || '', source: l.sku_source || '' } : null)
export function buildJobPurchaseOrder(job, lines, settings) {
  const sized = (lines || []).filter((l) => l && l.sizes && Object.values(l.sizes).some((n) => Number(n) > 0))
  if(sized.some(l=>l.constructor_source_line_id&&!exactOf(l))){
    // Incoming product names and color articles are not vendor references.
    return {supplier:null,garment:'',color:null,lines:[],total_units:sized.reduce((n,l)=>n+Object.values(l.sizes).reduce((a,b)=>a+Number(b||0),0),0),est_cost:null,exact_skus:false,sku_source:null,submission_ready:false,requires_supplier_review:true,
      warnings:['Constructor items require explicit supplier identification; no SKU or cost has been inferred.'],submission_note:'Constructor items require explicit supplier identification before purchasing.'}
  }
  if (sized.length <= 1) {
    const one = sized[0]
    return buildPurchaseOrder(job, one?.sizes || {}, one?.description || one?.garment || '', settings, exactOf(one))
  }
  const parts = sized.map((l) => buildPurchaseOrder(job, l.sizes, l.description || l.garment, settings, exactOf(l)))
  const merged = consolidatePoLines(parts.flatMap((p) => p.lines))
  return {
    ...parts[0],
    garment: parts.map((p) => p.garment).filter(Boolean).join(' + '),
    color: null, // Несколько изделий, несколько цветов: истина — `color` каждой строки.
    lines: merged,
    exact_skus: parts.every((p) => p.exact_skus),
    sku_source: parts.every((p) => p.exact_skus) ? (parts[0].sku_source || null) : null,
    submission_note: parts.every((p) => p.exact_skus) ? parts[0].submission_note : parts.find((p) => !p.exact_skus).submission_note,
    total_units: merged.reduce((s, l) => s + l.qty, 0),
    est_cost: Math.round(merged.reduce((s, l) => s + l.qty * (l.unit_cost || 0), 0) * 100) / 100,
    warnings: parts.flatMap((p, i) => p.warnings.map((w) => `${parts[i].garment || `line ${i + 1}`}: ${w}`)),
  }
}

/**
 * Отправить PO подключённому поставщику. S&S Activewear поддерживает фактическую отправку через REST
 * (POST /v2/orders/); SanMar (SubmitPO) и AlphaBroder используют PromoStandards SOAP, реализация которого
 * отложена до подключения. `dryRun` проверяет и объединяет строки без отправки, чтобы UI
 * мог точно показать будущую закупку. Не отправляет необъединённые строки.
 */
/**
 * Был ли этот закупочный заказ уже отправлен поставщику?
 *
 * Отправка размещает РЕАЛЬНЫЙ платный заказ, поэтому защита от повторной отправки должна отвечать
 * на этот вопрос, а не только на "is the status exactly 'submitted'?". Более узкая проверка допускала двойные заказы:
 *
 *   · статус записывается только ПОСЛЕ awaited submit, поэтому два нажатия с секундным интервалом читали
 *     'draft' и оба отправляли заказ. Защита не предотвращала случай, ради которого написана.
 *   · receivePurchaseOrder заменяет статус на 'partial' или 'received', а именно тогда
 *     руководитель снова нажимает Submit при неполной поставке, незаметно повторно закупая весь тираж.
 *
 * Отсутствие подтверждения не доказывает сбой. Отправляемые и неопределённые записи остаются заблокированы
 * даже при гибели процесса; руководитель может зарегистрировать существующее подтверждение поставщика после проверки.
 */
export function poAlreadySent(po) {
  // Прерванный или просроченный запрос мог уже дойти до поставщика. Время не доказывает,
  // что безопасно отправить ещё один платный заказ. Это защита от повтора, не подтверждение успеха.
  return ['submitting', 'submission_uncertain', 'submitted', 'placed_manually', 'partial', 'received', 'closed'].includes(String(po?.status || ''))
}

export async function submitPurchaseOrder(po, settings, { dryRun = false, poNumber } = {}) {
  if(coreOnly)return {ok:false,pending:true,code:'optional_module_disabled'}
  const lines = consolidatePoLines(po.lines) // Повторно объединяем строки для защиты: гарантируем отсутствие дубликатов ещё раз.
  const st = supplierStatus(settings)
  const handoff = {
    ok: false, pending: true, code: 'po_manual_required', supplier: po.supplier || null, lines,
    note: po.submission_note || 'Place the order with the supplier, then record their confirmation here. Nothing was submitted.'
  }
  if (!dryRun && po.submission_ready === false) return handoff
  if (!lines.length) throw new Error('Nothing to order')
  if (lines.some((l) => !l.sku)) throw new Error('Every line needs a distributor SKU — match the exact style first')

  // Каждой строке нужен СВОЙ SKU. consolidatePoLines группирует по (sku|style, цвет, размер), поэтому
  // размерный ряд верно остаётся четырьмя строками, но встроенный каталог на уровне модели (G500 — "Gildan
  // 5000", а не "Gildan 5000 White M"), так что все четыре строки несут один код. Тело запроса S&S ниже —
  // `{identifier, qty}`, в нём вообще нет полей размера и цвета, поэтому заказ 226 изделий S/M/L/XL
  // уходил четырьмя одинаковыми строками "G500": 226 оплаченных изделий одного неизвестного размера, а
  // локальная запись PO всё ещё показывала правильную сетку, поэтому ошибка обнаруживалась только при получении коробок.
  //
  // SKU поставщика по каждому размеру появляется только в актуальном результате поиска, которого нет
  // у этого синхронного конструктора, поэтому следует отказаться от отправки. То же правило используется
  // резервным поиском бренда выше: видимая невозможность отправки поправима, а уверенный ошибочный заказ нет.
  // Сам документ PO не меняется: он всегда содержит размер и цвет каждой строки, поэтому
  // «скачайте его и разместите заказ вручную» — реальный вариант, который и предлагает сообщение.
  const cells = new Map()
  for (const l of lines) {
    const k = String(l.sku).toUpperCase()
    if (!cells.has(k)) cells.set(k, new Set())
    cells.get(k).add(`${String(l.color || '').toLowerCase()}|${String(l.size || '').toUpperCase()}`)
  }
  const collision = [...cells.entries()].find(([, set]) => set.size > 1)
  if (collision) {
    throw new Error(`SKU ${collision[0]} covers ${collision[1].size} different size/colour cells — the distributor needs one SKU per size and colour, and this order would arrive as ${collision[1].size} lots of the same item. Match the exact sizes against the distributor, or download the PO and place it by hand.`)
  }
  if (dryRun) return { ok: true, dry_run: true, supplier: po.supplier, lines, total_units: lines.reduce((s, l) => s + l.qty, 0) }
  if (!st.ss) return handoff

  if (st.ss) {
    const c = creds(settings).ss
    const auth = Buffer.from(`${c.account}:${c.key}`).toString('base64')
    const body = {
      // Формат заказа S&S: одна строка на SKU с общим qty; объединение уже гарантирует это.
      poNumber: poNumber || po.job || `PSC-${Date.now()}`,
      shippingAddress: { customerNumber: c.account },
      lines: lines.map((l) => ({ identifier: l.sku, qty: l.qty })),
    }
    // SS_BASE, а не жёстко заданный хост: каждый путь чтения в файле уже использует
    // SSACTIVEWEAR_API_BASE, поэтому при настройке тестовой среды для репетиции процесса администратор получал
    // тестовые данные при чтении, но реальный оплачиваемый заказ при отправке. Единственный запрос, расходующий
    // деньги, был единственным, игнорировавшим настройку.
    //
    // И тайм-аут, по той же причине, что у чтения. fetch в Node не имеет тайм-аута по умолчанию, поэтому
    // зависшее подключение оставляло POST /api/jobs/:id/po/submit в ожидании навсегда. Руководитель обновлял страницу,
    // снова нажимал Submit, и если первый запрос уже достиг S&S, это приводило к двум
    // оплачиваемым отгрузкам одинаковых заготовок.
    let res, data
    try {
      res = await fetch(`${SS_BASE}/orders/`, {
        method: 'POST',
        signal: AbortSignal.timeout(20000),
        redirect: 'error',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      // Текст ошибки может содержать переданные поставщику учётные данные. Не копируем его в
      // историю действий, закупочную запись или браузер и не называем неопределённую отправку неуспешной.
      if (!res.ok) { await res.body?.cancel(); throw new Error('Provider did not confirm') }
      const reader = res.body?.getReader()
      if (!reader) throw new Error('Missing response body')
      const bytes=Buffer.alloc(1024*1024); let length=0
      try {
        while (true) {
          const {done,value}=await reader.read(); if(done)break
          if(length+value.byteLength>bytes.length)throw new Error('Response too large')
          bytes.set(value,length);length+=value.byteLength
        }
        data=JSON.parse(bytes.subarray(0,length).toString('utf8'))
      } finally { await reader.cancel().catch(()=>{}); reader.releaseLock() }
    } catch {
      throw Object.assign(new Error('The supplier has not confirmed the outcome. Check your supplier order history before placing anything again.'), {code:'po_submission_uncertain',expose:true})
    }
    // Успешный статус без пригодного подтверждения поставщика всё ещё означает неизвестный исход.
    const orderId = data?.orderNumber || data?.orderId || data?.id || null
    if (!['string','number'].includes(typeof orderId) || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(String(orderId))) {
      throw Object.assign(new Error('S&S answered without an order number. The outcome is unknown; check your S&S order history before placing anything again.'), {code:'po_submission_uncertain',expose:true})
    }
    return { ok: true, supplier: 'S&S Activewear', order_id: orderId, lines }
  }

}

/* ==========================================================================================
 * blankCost — единственная функция, вызываемая при расчёте смет.
 *
 * Порядок: актуальный кэш → запрос поставщику → базовый каталог → настройка цеха. Каждый уровень
 * возвращает ОДИН формат с `source`, чтобы смета всегда показывала источник цены,
 * а не выдавала предположение за факт.
 *
 * Два ограничения архитектуры:
 *  1. Смета не должна зависеть от ответа поставщика. Запрос имеет жёсткий тайм-аут, и при любой
 *     ошибке или превышении времени переходит к каталогу, не прерывая расчёт сметы.
 *  2. Заказ на 200 изделий не должен вызывать 200 запросов API. Результаты по модели кэшируются
 *     на 12 часов, поэтому вторая смета за день для обычной заготовки рассчитывается мгновенно.
 * ========================================================================================== */

const BLANK_TTL_MS = 12 * 60 * 60 * 1000

function cacheKey(text) { return normText(text).slice(0, 120) }

function cacheRead(key) {
  if(coreOnly)return null
  const row = get('SELECT payload, updated_at FROM blank_cache WHERE key = ?', key)
  if (!row) return null
  const age = Date.now() - new Date(row.updated_at + 'Z').getTime()
  if (!(age >= 0) || age > BLANK_TTL_MS) return null
  try { return JSON.parse(row.payload) } catch { return null }
}

function cacheWrite(key, rows) {
  if(coreOnly)return
  run(`INSERT INTO blank_cache (key, payload, updated_at) VALUES (?,?,?)
       ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
    key, JSON.stringify(rows), now())
}

/** Выбрать SKU с нужным цветом и размером, иначе самую дешёвую строку базового размера. */
export function pickSku(rows, { color, size } = {}) {
  if (!rows?.length) return null
  const wantC = normText(color), wantS = normText(size)
  const priced = rows.filter((r) => Number(r.cost) > 0)
  if (!priced.length) return null
  let pool = priced
  if (wantC) { const m = pool.filter((r) => normText(r.color) === wantC); if (m.length) pool = m
    else { const p = pool.filter((r) => normText(r.color).includes(wantC)); if (p.length) pool = p } }
  if (wantS) { const m = pool.filter((r) => normText(r.size) === wantS); if (m.length) return m[0] }
  // Если размер не запрошен, рассчитываем базовый — самый дешёвый, а не случайный 4XL.
  return pool.slice().sort((a, b) => a.cost - b.cost)[0]
}

/** Стоимость каждого размера модели, чтобы надбавки брались у поставщика, а не из настроек. */
export function sizeCosts(rows, { color } = {}) {
  const out = {}
  const wantC = normText(color)
  for (const r of rows || []) {
    if (!(Number(r.cost) > 0) || !r.size) continue
    if (wantC && normText(r.color) !== wantC) continue
    const k = String(r.size).toUpperCase()
    if (out[k] == null || r.cost < out[k]) out[k] = r.cost
  }
  return out
}

/**
 * Найти стоимость заготовки из произвольного текста вроде "200 Gildan 5000 in Black".
 * Не выбрасывает исключений: при сбое поставщика меняется источник, а не прерывается смета.
 */
export async function blankCost(garmentText, settings, { color = '', size = '', timeoutMs = 6000, allowLive = true } = {}) {
  const fallback = Number(settings?.default_garment_cost) > 0 ? Number(settings.default_garment_cost) : 3.2
  const key = cacheKey(garmentText)
  const parsed = parseGarmentText(garmentText)
  let rows = null, source = null, live = false, error = null

  if (key) {
    const cached = cacheRead(key)
    if (cached?.rows?.length) { rows = cached.rows; source = cached.source; live = true }
  }

  if (!rows && allowLive && key && supplierStatus(settings).connected) {
    try {
      const r = await lookupLive(garmentText, settings, { timeoutMs, limit: 0 })
      if (r?.live && r.products?.length) {
        rows = r.products; source = r.source; live = true
        cacheWrite(key, { source: r.source, rows })
      }
    } catch (e) { error = e.message }
  }

  if (rows?.length) {
    const hit = pickSku(rows, { color, size })
    if (hit) {
      return { cost: Number(hit.cost), source, live: true, sku: hit.sku, stock: hit.stock,
        name: [hit.brand, hit.style].filter(Boolean).join(' ') || hit.name, color: hit.color, size: hit.size,
        image: hit.image || null, sizeCosts: sizeCosts(rows, { color }), matched: true, error }
    }
  }

  // `matched` был постоянно true, поэтому даже явно приблизительная оценка каталога поступала
  // в ROI и PO как подтверждённая заготовка. Передаём реальное решение costFor.
  const cat = costFor(garmentText)
  if (cat) return { cost: cat.cost, source: 'catalog', live: false, sku: cat.sku, name: cat.name, matched: cat.matched !== false, approximate: !!cat.approximate, basis: cat.basis || 'catalog', error }

  return { cost: fallback, source: 'default', live: false, sku: null,
    name: [parsed.brand, parsed.style].filter(Boolean).join(' ') || null, matched: false, error }
}

/** Человекочитаемая строка сметы: "Gildan 5000 · $3.42 live from S&S Activewear · 1,035 in stock". */
export function blankCostLabel(b) {
  if (!b) return ''
  const bits = [b.name || 'Blank', shopFormat().money(b.cost)]
  if (b.live) bits.push(`live from ${b.source}`)
  else if (b.source === 'catalog') bits.push(b.basis === 'yours' ? 'your price' : b.basis === 'approximate' ? 'approximate — not this exact blank' : 'catalog estimate')
  else bits.push('your default — connect a supplier for live cost')
  if (b.stock > 0) bits.push(`${b.stock.toLocaleString()} in stock`)
  return bits.join(' · ')
}


/* ==========================================================================================
 * Хранение закупочных заказов (PO) и приёмка. Сформированный PO (из buildPurchaseOrder) становится
 * реальной записью со строками; товар принимается по ячейкам размеров, недостача = заказано − принято.
 * ========================================================================================== */

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

const poError = (message, code, status=400) => Object.assign(new Error(message), {code,status,expose:true})
const poManifest = po => JSON.stringify({job:po.job,po_number:po.po_number,supplier:po.supplier||'',lines:consolidatePoLines(po.lines).map(l=>({sku:l.sku,style:l.style,color:l.color,size:l.size,qty:l.qty,unit_cost:l.unit_cost}))})
export function purchaseOrderPlacement(po) {
  if (po?.manual_confirmation) return 'confirmed_manual'
  if (po?.order_id && po?.submitted_at) return 'confirmed_supplier'
  if (po?.status === 'submitting') return 'submitting'
  if (po?.status === 'submission_uncertain' || po?.status === 'failed') return 'unknown'
  if (po && ['placed_manually','submitted','partial','received','closed'].includes(po.status)) return 'unverified_legacy'
  return 'manual_required'
}

/** Предварительный просмотр и подтверждение используют одни сохранённые количества заказа, а не
 * текущие изменения производственного заказа под видом старого PO. Хэш привязывает устаревшие данные
 * браузера к результату именно этой проверки. */
export function purchaseOrderReview(job, lines, settings) {
  const built=buildJobPurchaseOrder(job,lines,settings)
  built.po_number=`PSC-${job.job_number}`
  const prior=get('SELECT id FROM purchase_orders WHERE job_id=? AND po_number=? ORDER BY id DESC LIMIT 1',job.id,built.po_number)
  const stored=prior ? getPurchaseOrder(prior.id) : null
  const po=stored ? {...built,supplier:stored.supplier,lines:stored.lines.map(l=>({sku:l.sku,style:l.style,color:l.color,size:l.size,qty:l.qty_ordered,unit_cost:l.unit_cost})),total_units:stored.ordered,est_cost:stored.est_cost} : built
  return {...po,purchase_order:stored,placement_state:purchaseOrderPlacement(stored),review_key:createHash('sha256').update(poManifest(po)).digest('hex')}
}

/** Записать подтверждение поставщика, полученное руководителем; функция никогда не заказывает товары. */
export function confirmManualPurchaseOrder(job, review, body, actor='Manager') {
  return tx(()=>{
    if(review.requires_supplier_review)throw poError('Constructor items require explicit supplier identification before purchasing.','po_supplier_review',409)
    if(body?.confirmed!==true)throw poError('Confirm that you checked the supplier order and its quantities.','po_confirmation_required')
    const supplier=typeof body.supplier==='string'?body.supplier.trim():''
    const reference=typeof body.reference==='string'?body.reference.trim():''
    if(!supplier || supplier.length>100 || !reference || reference.length>120 || /[\u0000-\u001f\u007f]/.test(supplier+reference))throw poError('Enter the supplier and their order or confirmation reference.','po_confirmation_reference')
    if(body.review_key!==review.review_key)throw poError('This purchase order changed. Reopen it and review the quantities.','po_review_conflict',409)
    const found=get('SELECT id FROM purchase_orders WHERE job_id=? AND po_number=? ORDER BY id DESC LIMIT 1',job.id,review.po_number)
    const current=found ? getPurchaseOrder(found.id) : null
    if(current){
      const actual={...review,supplier:current.supplier,lines:current.lines.map(l=>({sku:l.sku,style:l.style,color:l.color,size:l.size,qty:l.qty_ordered,unit_cost:l.unit_cost}))}
      if(poManifest(actual)!==poManifest(review))throw poError('This purchase order changed. Reopen it and review the quantities.','po_review_conflict',409)
    }
    if(current?.manual_confirmation){
      if(current.manual_confirmation.supplier!==supplier || current.manual_confirmation.reference!==reference || current.manual_confirmation.manifest!==poManifest(review))throw poError('This PO already has a different recorded confirmation.','po_confirmation_conflict',409)
      return {ok:true,already:true,purchase_order:current}
    }
    if(current?.order_id && current?.submitted_at)throw poError('This PO already has a supplier submission receipt.','po_already_submitted',409)
    if(current?.status==='submitting'){
      const stamp=Date.parse(String(current.updated_at||'').replace(' ','T')+'Z')
      if(!Number.isFinite(stamp) || Date.now()-stamp<5*60*1000)throw poError('A supplier submission may still be running. Wait for it to finish, then check the supplier order history.','po_submitting',409)
    }
    if(!review.lines.length)throw poError('This job has no sized quantities to order.','po_empty')
    const po=current || insertPurchaseOrder(job,review,{status:'manual_required'})
    run('INSERT INTO po_manual_confirmations(po_id,supplier,reference,manifest,recorded_by,confirmed_at) VALUES(?,?,?,?,?,?)',po.id,supplier,reference,poManifest(review),String(actor||'Manager').slice(0,120),now())
    // История приёмки и закрытие с недостачей сохраняются. Запись размещения заказа не увеличивает остаток.
    run("UPDATE purchase_orders SET status=CASE WHEN status IN ('partial','received','closed') THEN status ELSE 'placed_manually' END,updated_at=? WHERE id=?",now(),po.id)
    return {ok:true,already:false,purchase_order:getPurchaseOrder(po.id)}
  })
}

/** Сохранить сформированный PO и его объединённые строки одной атомарной записью. Возвращает сохранённый PO. */
export function createPurchaseOrder(job, po, { status } = {}) {
  return tx(() => insertPurchaseOrder(job,po,{status}))
}
function insertPurchaseOrder(job, po, {status} = {}) {
    const poId = Number(run(
      `INSERT INTO purchase_orders (job_id, po_number, supplier, status, total_units, est_cost, notes, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      job?.id ?? null, po.po_number || `PO-${job?.job_number || 'X'}`, po.supplier || null,
      status || po.status || 'draft', po.total_units || 0, r2(po.est_cost), '', now(), now()).lastInsertRowid)
    for (const l of po.lines || []) {
      run(`INSERT INTO po_lines (po_id, sku, style, color, size, qty_ordered, qty_received, unit_cost)
           VALUES (?,?,?,?,?,?,?,?)`,
        poId, l.sku || null, l.style || null, l.color || null, l.size || null,
        Number(l.qty) || 0, 0, l.unit_cost ?? null)
    }
    return getPurchaseOrder(poId)
}

/** Один PO с его строками, недостачей по каждой строке и общей сводкой состояния приёмки. */
export function getPurchaseOrder(poId) {
  const po = get('SELECT * FROM purchase_orders WHERE id = ?', poId)
  if (!po) return null
  const lines = all('SELECT * FROM po_lines WHERE po_id = ? ORDER BY id', poId).map((l) => ({
    ...l, short: Math.max(0, (l.qty_ordered || 0) - (l.qty_received || 0)),
  }))
  const ordered = lines.reduce((a, l) => a + (l.qty_ordered || 0), 0)
  const received = lines.reduce((a, l) => a + (l.qty_received || 0), 0)
  const manual_confirmation=get('SELECT * FROM po_manual_confirmations WHERE po_id=?',poId)||null
  return { ...po, lines, ordered, received, short: Math.max(0, ordered - received),manual_confirmation,
    placement_state:purchaseOrderPlacement({...po,manual_confirmation}),fully_received: ordered > 0 && received >= ordered }
}

/** Все PO производственного заказа (от новых к старым) со сводками. */
export function purchaseOrdersForJob(jobId) {
  return all('SELECT id FROM purchase_orders WHERE job_id = ? ORDER BY id DESC', jobId)
    .map((r) => getPurchaseOrder(r.id))
}

/**
 * Принять количества по PO. `receipts` — это [{ line_id, qty }]. Ограничиваем каждую строку,
 * чтобы принятое не превышало заказанное (ошибка сканирования не создаёт отрицательную недостачу),
 * пересчитываем статус PO (draft/submitted → partial → received) и возвращаем обновлённый PO.
 */
export function receivePurchaseOrder(poId, receipts, { by } = {}) {
  const po = get('SELECT * FROM purchase_orders WHERE id = ?', poId)
  if (!po) return null
  tx(() => {
    for (const r of receipts || []) {
      // Строка, не сформированная UI, или элемент разреженного массива от вызывающего кода поступает как null,
      // а `r.line_id` у null приводил к исключению: экран приёмки возвращал простой 500 в единственном действии
      // для оприходования товара. Пропускаем то, что не является записью приёмки, остальное приходуем.
      if (!r || typeof r !== 'object') continue
      const line = get('SELECT * FROM po_lines WHERE id = ? AND po_id = ?', Number(r.line_id), poId)
      if (!line) continue
      const add = Number(r.qty) || 0
      if (!add) continue
      const capped = Math.max(0, Math.min((line.qty_ordered || 0), (line.qty_received || 0) + add))
      run('UPDATE po_lines SET qty_received = ? WHERE id = ?', capped, line.id)
    }
    const rolled = getPurchaseOrder(poId)
    // Отрицательное `add` отменяет ошибочную приёмку; ограничение выше всегда это позволяло, и теперь
    // диалог приёмки передаёт такое значение. Значит и статус должен уметь возвращаться назад. Раньше
    // использовался `po.status`, прочитанный ДО исправления: заказ с принятым количеством, возвращённым к
    // нулю, всё ещё имел статус 'received', карточка показывала "✓ Fully received" без товара, а
    // закрытие с недостачей всё ещё возвращало 409. Цех снова не имел выхода.
    //
    // Никогда не возвращаемся к 'draft'. 'draft' не учитывается в poAlreadySent(), поэтому проверка идемпотентности
    // на /po/submit пропустила бы второй реальный оплачиваемый заказ. Размещённый заказ
    // остаётся размещённым: 'submitted', если подтверждён поставщиком, 'placed_manually',
    // если сотрудник ввёл его вручную в портал.
    const status = rolled.fully_received ? 'received'
      : rolled.received > 0 ? 'partial'
      : ['received', 'partial'].includes(po.status) ? (po.submitted_at ? 'submitted' : 'placed_manually')
      : po.status
    run('UPDATE purchase_orders SET status = ?, updated_at = ? WHERE id = ?', status, now(), poId)
  })
  return getPurchaseOrder(poId)
}
