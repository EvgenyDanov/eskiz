import test from 'node:test'
import assert from 'node:assert/strict'
import { previewCatalogXlsx } from '../lib/catalog-import-preview.mjs'
import { readXlsxRows, XLSX_LIMITS } from '../lib/catalog-xlsx-package.mjs'
import { header, sampleRows, workbookParts, xlsxFixture, zipFixture } from './helpers/catalog-xlsx-fixture.mjs'
const rejects=(fn,code='catalog_preview_format')=>assert.throws(fn,e=>e?.code===code)

test('catalogue XLSX preview ignores false worksheet dimension, preserves textual codes, distinguishes parent conflict and never imports',()=>{
 const r=previewCatalogXlsx(xlsxFixture(sampleRows))
 assert.equal(r.read_only,true);assert.equal(r.summary.can_import,false)
 assert.deepEqual(Object.fromEntries(['rows','columns','products','services','variants','archived','groups','attributes','characteristics','duplicate_code_extras','parent_uuid_matches','parent_uuid_conflicts'].map(k=>[k,r.summary[k]])),{rows:4,columns:19,products:1,services:1,variants:2,archived:1,groups:2,attributes:1,characteristics:2,duplicate_code_extras:1,parent_uuid_matches:1,parent_uuid_conflicts:1})
 assert.equal(r.sample[0].code,'00012');assert.equal(r.sample[0].name,'Товар & название');assert.equal(r.sample[0].barcode,'0012345000001')
 assert.equal(r.sample[1].parent_resolution,'uuid');assert.equal(r.sample[2].parent_resolution,'code_review')
 assert.equal(r.issues.find(i=>i.code==='parent_uuid_code_conflict').severity,'error')
 assert.deepEqual(r.issues.find(i=>i.code==='duplicate_code').sample_rows,[3,4]);assert(r.summary.blockers>0)
 assert(r.issues.some(i=>i.code==='ignored_images'));assert(r.issues.some(i=>i.code==='ignored_columns'))
 assert.equal(JSON.stringify(r).includes('https://invalid.example'),false)
 assert.equal(JSON.stringify(r).includes('private-image'),false)
})

test('shared and rich strings decode XML text exactly once; formulas including cached values are blocked',()=>{
 const rows=[header,[...sampleRows[1]]];rows[1][4]={t:'s',raw:'<v>0</v>'};rows[1][3]={t:'str',raw:'<v>&#48;&#48;1</v>'};rows[1][8]={raw:'<f>1+2</f><v>3</v>'};rows[1][11]={t:'n',raw:'<v>123456</v>'};rows[1][6]={t:'e',raw:'<v>#REF!</v>'}
 const data={sharedStrings:'<sst count="1"><si><r><t>&#1040;</t></r><r><t>&#x42; &amp;lt;</t></r></si></sst>'}
 const r=previewCatalogXlsx(xlsxFixture(rows,data));assert.equal(r.sample[0].name,'АB &lt;');assert.equal(r.sample[0].code,'001');assert(r.issues.some(i=>i.code==='formula_cell'&&i.row===2));assert.equal(r.summary.can_import,false)
 assert.equal(JSON.stringify(r).includes('1+2'),false);assert.equal(JSON.stringify(r).includes('#REF!'),false);assert(r.issues.some(i=>i.code==='excel_error_cell'));assert(r.issues.some(i=>i.code==='numeric_identifier'));assert.deepEqual(readXlsxRows(xlsxFixture(rows,data)).rows[1].errors,[7]);assert.equal(readXlsxRows(xlsxFixture(rows,data)).rows[1].cell_types[11],'n')
})

test('malformed, encrypted, overlapping, XML DTD and external XLSX references are rejected; resource bounds fail closed',()=>{
 rejects(()=>previewCatalogXlsx(Buffer.from('not XLSX')))
 rejects(()=>previewCatalogXlsx(xlsxFixture(sampleRows,{secondSheet:true})))
 rejects(()=>previewCatalogXlsx(xlsxFixture(sampleRows,{externalSheet:true})))
 rejects(()=>previewCatalogXlsx(xlsxFixture([['UUID','Тип','Код','Наименование','Код'],sampleRows[1]])))
 rejects(()=>previewCatalogXlsx(xlsxFixture([['UUID','Тип','Код'],sampleRows[1]])))
 const dtd=workbookParts(sampleRows);dtd['xl/workbook.xml']='<!DOCTYPE x [<!ENTITY file SYSTEM "file:///not-read">]>'+dtd['xl/workbook.xml'];rejects(()=>previewCatalogXlsx(zipFixture(dtd)))
 const traversal=workbookParts(sampleRows);traversal['../unsafe.txt']='x';rejects(()=>previewCatalogXlsx(zipFixture(traversal)))
 const encrypted=Buffer.from(xlsxFixture(sampleRows));const cd=encrypted.readUInt32LE(encrypted.length-6);encrypted.writeUInt16LE(1,cd+8);rejects(()=>previewCatalogXlsx(encrypted))
 const checksum=Buffer.from(xlsxFixture(sampleRows));const c=checksum.readUInt32LE(checksum.length-6);checksum.writeUInt32LE(0,c+16);checksum.writeUInt32LE(0,14);rejects(()=>previewCatalogXlsx(checksum))
 const bomb=workbookParts(sampleRows);bomb['xl/worksheets/sheet1.xml']='A'.repeat(XLSX_LIMITS.part_bytes+1);rejects(()=>previewCatalogXlsx(zipFixture(bomb)),'catalog_preview_limit')
 // The attacker lies about an expanded size. maxOutputLength prevents oversized inflate.
 const lied=zipFixture({'xl/workbook.xml':'A'.repeat(1024*1024),'xl/_rels/workbook.xml.rels':'<Relationships/>'});const lc=lied.readUInt32LE(lied.length-6);lied.writeUInt32LE(1,22);lied.writeUInt32LE(1,lc+24);rejects(()=>previewCatalogXlsx(lied))
 const colLimit=workbookParts([[...header,...Array(XLSX_LIMITS.columns-header.length+1).fill('X')],sampleRows[1]]);rejects(()=>readXlsxRows(zipFixture(colLimit)),'catalog_preview_limit')
 const rowLimit=workbookParts(sampleRows);rowLimit['xl/worksheets/sheet1.xml']=rowLimit['xl/worksheets/sheet1.xml'].replace('<row r="2">',`<row r="${XLSX_LIMITS.rows+1}">`);rejects(()=>readXlsxRows(zipFixture(rowLimit)),'catalog_preview_limit')
})
