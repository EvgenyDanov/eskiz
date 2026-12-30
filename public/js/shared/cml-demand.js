// Валовая плановая потребность по совпадающему тексту записанного артикула. Это не резерв складских запасов и
// не распределение партий: подписи не являются неизменяемыми SKU, остатки не списываются.
const parse = (value, fallback) => {
  try { return typeof value === 'string' ? JSON.parse(value) : (value ?? fallback) }
  catch { return fallback }
}
const validSizes = value => Object.entries(parse(value, {}) || {}).filter(([,n]) => Number.isSafeInteger(n) && n > 0)

export function grossDemand(jobs) {
  const groups = new Map(), unknown = []
  for (const job of jobs) {
    if (job.status !== 'active') continue
    const lines = parse(job.line_sizes, [])
    const source = Array.isArray(lines) && lines.length
      ? lines : [{ garment: job.garment, sizes: job.sizes }]
    for (const line of source) {
      const article = String(line.garment || '').trim()
      const sizes = validSizes(line.sizes)
      if (!article || !sizes.length) { unknown.push(job.id); continue }
      if (!groups.has(article)) groups.set(article, { article, sizes: new Map(), count: 0, jobs: new Set() })
      const group = groups.get(article)
      group.jobs.add(job.id)
      for (const [size, quantity] of sizes) {
        group.sizes.set(size, (group.sizes.get(size) || 0) + quantity)
        group.count += quantity
      }
    }
  }
  return {
    groups: [...groups.values()].map(g=>({...g, sizes:[...g.sizes], jobs:[...g.jobs]})).sort((a,b)=>b.count-a.count || a.article.localeCompare(b.article,'ru')),
    unknown:[...new Set(unknown)]
  }
}
