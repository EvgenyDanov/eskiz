/** Public documents have an installation language independent of staff browser locale and money/date format. */
export const customerLanguage = () => String(process.env.PSC_CUSTOMER_LANGUAGE || 'ru').trim().toLowerCase() === 'en' ? 'en' : 'ru'
// Both arguments are trusted, source-authored UI strings, never database/customer contents.
export const customerText = (en, ru) => customerLanguage() === 'en' ? en : ru
export const customerStage = (key, fallback=key) => {
  const ru={new:'Новый',art_approval:'Согласование макета',prepress:'Подготовка',production:'Производство',qc:'Контроль качества',shipping:'Отгрузка',complete:'Завершён',cancelled:'Отменён'}
  return customerLanguage()==='ru' && Object.hasOwn(ru,key) ? ru[key] : fallback
}

// Only exact, shipped defaults are translated. Customized and historic email content is never rewritten.
const SYSTEM_EMAIL_DEFAULTS = new Map([
  [
    "Hi {{first_name}},\n\nThanks for the opportunity to quote this one. Estimate {{estimate_number}} for {{total}} is ready to view and approve here:\n\n{{link}}\n\nApprove it and we will get you on the production schedule.\n\n— {{shop_name}}",
    "Здравствуйте, {{first_name}}!\n\nСпасибо за обращение. Предложение {{estimate_number}} на сумму {{total}} готово к просмотру и согласованию:\n\n{{link}}\n\nПосле согласования поставим заказ в производственный план.\n\n- {{shop_name}}"
  ],
  [
    "Hi {{first_name}},\n\nProof v{{version}} for {{job_title}} is ready for your review. Check the placement, sizing, spelling, and colors — once you approve, this is exactly what we print.\n\n— {{shop_name}}",
    "Здравствуйте, {{first_name}}!\n\nМакет v{{version}} для заказа {{job_title}} готов к проверке. Проверьте расположение, размер, текст и цвета. После согласования напечатаем именно этот макет.\n\n- {{shop_name}}"
  ],
  [
    "Hi {{first_name}},\n\nInvoice {{invoice_number}} for {{total}} is ready. Due {{due_date}}.\n\nThanks for the business.\n\n— {{shop_name}}",
    "Здравствуйте, {{first_name}}!\n\nСчёт {{invoice_number}} на сумму {{total}} готов. Срок оплаты: {{due_date}}.\n\nСпасибо за заказ!\n\n- {{shop_name}}"
  ],
  [
    "Hi {{first_name}},\n\nCircling back on estimate {{estimate_number}} for {{total}} — it is still good on our end, and we have room on the schedule.\n\nAnything you want changed, or want us to get it moving?\n\n— {{shop_name}}",
    "Здравствуйте, {{first_name}}!\n\nХотим уточнить решение по предложению {{estimate_number}} на сумму {{total}}. Предложение актуально, есть возможность включить заказ в производственный план.\n\nНужно что-то изменить или можно запускать заказ?\n\n- {{shop_name}}"
  ],
  [
    "Hi {{first_name}},\n\nInvoice {{invoice_number}} was due {{due_date}} and shows a balance of {{total}}.\n\nIf it is already on the way, ignore this. Otherwise a quick payment would be a big help.\n\n— {{shop_name}}",
    "Здравствуйте, {{first_name}}!\n\nСрок оплаты счёта {{invoice_number}} истёк {{due_date}}. Остаток к оплате: {{total}}.\n\nЕсли вы уже оплатили, не обращайте внимания на это сообщение. В противном случае просим оплатить счёт.\n\n- {{shop_name}}"
  ],
  [
    "Hi {{first_name}},\n\nIt has been a little while since your last run ({{last_order}}). If you are running low or planning the next batch, we still have your art and specs on file, so a reorder is quick and easy.\n\nWant us to spin up a fresh quote? Just reply with the count.\n\n— {{shop_name}}",
    "Здравствуйте, {{first_name}}!\n\nС вашего предыдущего заказа ({{last_order}}) прошло некоторое время. Если нужен новый тираж, макеты и параметры заказа у нас сохранились.\n\nПодготовить новое предложение? Напишите нужное количество.\n\n- {{shop_name}}"
  ]
])
export const customerTemplate = (value) => customerLanguage()==='ru' && SYSTEM_EMAIL_DEFAULTS.has(value) ? SYSTEM_EMAIL_DEFAULTS.get(value) : value
