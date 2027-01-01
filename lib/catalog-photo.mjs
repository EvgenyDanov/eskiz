// Local, private photos belong to one physical catalog database, not a public upload directory.
import {createHash} from 'node:crypto'
import {get,run} from './db.mjs'
import {readRasterHeader} from '../public/js/shared/raster-header.js'

export const CATALOG_PHOTO_LIMIT=512*1024
export const CATALOG_PHOTO_QUOTA=512*1024*1024
const fail=(code,message,status=400)=>{throw Object.assign(Error(message),{code,status})}
// No URL, filename, data URI, HTML/SVG or declared MIME is accepted as content.
export function normalizeCatalogPhoto(value){
 if(value===undefined||value===null)return value
 if(typeof value!=='string'||value.length>Math.ceil(CATALOG_PHOTO_LIMIT/3)*4||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)||value.length%4!==0)
  fail('catalog_photo_invalid','Choose a PNG, JPEG or WebP preview within the photo limit.')
 const bytes=Buffer.from(value,'base64')
 if(!bytes.length||bytes.length>CATALOG_PHOTO_LIMIT||bytes.toString('base64')!==value)
  fail('catalog_photo_invalid','Choose a PNG, JPEG or WebP preview within the photo limit.')
 let info
 try{info=readRasterHeader(bytes)}catch{fail('catalog_photo_invalid','Choose a valid still PNG, JPEG or WebP image.')}
 if(info.animated||info.width>1600||info.height>1600)
  fail('catalog_photo_invalid','Use a still photo within 1600 pixels per edge.')
 return {bytes,mime:info.mime,width:info.width,height:info.height,sha256:createHash('sha256').update(bytes).digest('hex')}
}
const column=kind=>kind==='item'?'item_id':kind==='variant'?'variant_id':fail('catalog_photo_invalid','Invalid photo owner.')
export function catalogPhotoInfo(kind,id){
 const row=get('SELECT mime,width,height,sha256 FROM catalog_photos WHERE '+column(kind)+'=?',id)
 return row?{...row}:undefined
}
export function catalogPhotoBytes(kind,id){
 const row=get('SELECT bytes,mime FROM catalog_photos WHERE '+column(kind)+'=?',id)
 if(!row)fail('catalog_photo_not_found','Catalog photo not found.',404)
 return row
}
// Caller must hold the catalog write transaction, after checking optimistic revisions.
export function saveCatalogPhoto(kind,id,photo){
 if(photo===undefined)return
 const field=column(kind)
 if(photo===null){run('DELETE FROM catalog_photos WHERE '+field+'=?',id);return}
 // Bounded total storage in each tenant database; replacing releases the previous photo charge.
 const used=get('SELECT COALESCE(SUM(length(bytes)),0) AS size FROM catalog_photos').size
 const old=get('SELECT length(bytes) AS size FROM catalog_photos WHERE '+field+'=?',id)?.size||0
 if(used-old+photo.bytes.length>CATALOG_PHOTO_QUOTA)fail('catalog_photo_quota','The catalog photo storage limit has been reached.',413)
 run('INSERT INTO catalog_photos('+field+',mime,width,height,sha256,bytes) VALUES(?,?,?,?,?,?) ON CONFLICT('+field+') DO UPDATE SET mime=excluded.mime,width=excluded.width,height=excluded.height,sha256=excluded.sha256,bytes=excluded.bytes',
  id,photo.mime,photo.width,photo.height,photo.sha256,photo.bytes)
}
