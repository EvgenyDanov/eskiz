/** Public documents have an installation language independent of staff browser locale and money/date format. */
export const customerLanguage = () => String(process.env.PSC_CUSTOMER_LANGUAGE || 'ru').trim().toLowerCase() === 'en' ? 'en' : 'ru'
// Both arguments are trusted, source-authored UI strings, never database/customer contents.
export const customerText = (en, ru) => customerLanguage() === 'en' ? en : ru
export const customerStage = (key, fallback=key) => {
  const ru={new:'Новый',art_approval:'Согласование макета',prepress:'Подготовка',production:'Производство',qc:'Контроль качества',shipping:'Отгрузка',complete:'Завершён',cancelled:'Отменён'}
  return customerLanguage()==='ru' && Object.hasOwn(ru,key) ? ru[key] : fallback
}
