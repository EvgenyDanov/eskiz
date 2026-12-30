import test from 'node:test'
import assert from 'node:assert/strict'
import {readCells,unzipStore} from './helpers/catalog-export-xlsx.mjs'
import {catalogXlsx,collectCatalogExport,CATALOG_EXPORT_LIMITS} from '../lib/catalog-export.mjs'

const baseItem=(id=1,extra={})=>({id,article:'0000'+id,name:'Деталь',kind:'product',unit:'piece',precision:0,supply_mode:'mixed',archived:false,group_path:'Группа/Подгруппа',catalog_article:'',external_code:'EXT',product_type:'stock',description:'=1+1',country:'',supplier:'Supplier',vat:'5%',attributes:{Состав:'100% < & >'},barcodes:[{type:'EAN13',code:'0000000000017'}],prices:{currency:'RUB',sale_minor:12345,purchase_minor:0,minimum_minor:null},...extra})
const baseVariant=(id=1,item_id=1,extra={})=>({id,item_id,sku:'00000'+id,archived:false,parameters:{Цвет:'=HYPERLINK("https://example.invalid")',Размер:'M'},catalog_article:'A',external_code:'',description:'@literal',barcodes:[{type:'CODE128',code:'First;literal'},{type:'CODE128',code:'Second'}],prices:{currency:'JPY',sale_minor:123,purchase_minor:null,minimum_minor:17},...extra})

test('XLSX uses valid OOXML, text IDs, exact prices, distinct barcode columns and dynamic fields; no formulas or external links',()=>{
 const snapshot=[{item:baseItem(),variants:[baseVariant()]},{item:baseItem(2,{product_type:'service',attributes:{'Произвольное поле':'Да'}}),variants:[]}]
 const buffer=catalogXlsx(snapshot),entries=unzipStore(buffer)
 assert.equal(entries.size,6)
 const rows=readCells(buffer)
 assert.equal(rows.length,3)
 assert.equal(rows[0]['Код'],'00001')
 assert.equal(rows[0]['Штрихкод EAN13'],'0000000000017')
 assert.equal(rows[0]['Тип'],'Товар')
 assert.equal(rows[0]['Описание'],'=1+1')
 assert.equal(rows[0]['Цена продажи'],123.45)
 assert.equal(rows[0]['Цена продажи (мин. единицы)'],12345)
 assert.equal(rows[0]['Закупочная цена (мин. единицы)'],0)
 assert.equal(rows[0]['Минимальная цена (мин. единицы)'],undefined)
 assert.equal(rows[0]['Доп. поле: Состав'],'100% < & >')
 assert.equal(rows[1]['Тип'],'Модификация')
 assert.equal(rows[1]['ID родителя (ЭСКИЗ)'],rows[0]['ID ЭСКИЗ'])
 assert.equal(rows[1]['Код родителя'],rows[0]['Код'])
 assert.equal(rows[1]['Штрихкод CODE128'],'First;literal')
 assert.equal(rows[1]['Штрихкод CODE128 #2'],'Second')
 assert.equal(rows[1]['Цена продажи'],123)
 assert.equal(rows[1]['Характеристика: Цвет'],'=HYPERLINK("https://example.invalid")')
 assert.equal(rows[2]['Тип'],'Услуга')
 assert.equal(rows[2]['Единица измерения'],undefined)
 assert.equal(rows[2]['Доп. поле: Произвольное поле'],'Да')
 assert(![...entries.keys()].some(n=>/externallinks|vba|macros/i.test(n)))
})
test('collector walks all item and variant pages, respects parent and archive status, and rejects incomplete or excessive results',()=>{
 const items=Array.from({length:103},(_,i)=>baseItem(i+1,{archived:i===102,barcodes:[]}))
 const vars=Array.from({length:102},(_,i)=>baseVariant(i+1,1,{archived:i===101,barcodes:[]}))
 let itemPages=0,variantPages=0
 function listCatalog(q,manager){assert.equal(manager,true);itemPages++;const selected=items.filter(i=>q.status==='all'||i.archived===(q.status==='archived'));return {rows:selected.slice((q.page-1)*100,q.page*100),total:selected.length,pages:Math.max(1,Math.ceil(selected.length/100))}}
 function getCatalogItem(raw,q,manager){assert.equal(manager,true);variantPages++;const item=items[Number(raw)-1],subset=item.id===1?vars:[];return {item,variants:subset.slice((q.variant_page-1)*100,q.variant_page*100),variant_total:subset.length,variant_pages:Math.max(1,Math.ceil(subset.length/100))}}
 const deps={listCatalog,getCatalogItem},all=collectCatalogExport({status:'all'},deps)
 assert.equal(all.length,103);assert.equal(all[0].variants.length,102);assert.equal(itemPages,2);assert.equal(variantPages,104)
 const active=collectCatalogExport({},deps);assert.equal(active.length,102);assert.equal(active[0].variants.length,101)
 const archived=collectCatalogExport({status:'archived'},deps);assert.equal(archived.length,1);assert.equal(archived[0].item.id,103)
 assert.throws(()=>collectCatalogExport({status:'bogus'},deps),e=>e.status===400)
 assert.throws(()=>collectCatalogExport({page:1},deps),e=>e.status===400)
 assert.throws(()=>collectCatalogExport({}, {...deps,listCatalog:()=>({rows:[],total:1,pages:1})}),e=>e.code==='catalog_export_incomplete')
 assert.throws(()=>collectCatalogExport({}, {...deps,listCatalog:()=>({rows:[],total:CATALOG_EXPORT_LIMITS.items+1,pages:Math.ceil((CATALOG_EXPORT_LIMITS.items+1)/100)})}),e=>e.code==='catalog_export_limit')
 assert.throws(()=>collectCatalogExport({}, {...deps,getCatalogItem:()=>({item:items[0],variants:[],variant_total:1,variant_pages:1})}),e=>e.code==='catalog_export_incomplete')
})
test('writer rejects illegal XML and cannot exceed its column limit',()=>{
 assert.throws(()=>catalogXlsx([{item:baseItem(1,{description:'\u0000'}),variants:[]}]),e=>e.code==='catalog_export_text')
 const attributes=Object.fromEntries(Array.from({length:CATALOG_EXPORT_LIMITS.columns},(_,i)=>['a'+i,'v']))
 assert.throws(()=>catalogXlsx([{item:baseItem(1,{attributes}),variants:[]}]),e=>e.code==='catalog_export_limit')
})
