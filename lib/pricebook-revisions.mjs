/** Optimistic revisions for the legacy price book. No schema or stored-price migration. */
import {createHash} from 'node:crypto'
import {resolveBook} from './pricebook.mjs'
const own=(o,k)=>o&&typeof o==='object'&&Object.hasOwn(o,k)?o[k]:undefined
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v
const hash=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex')
export function pricebookRevisions(raw,book=resolveBook(raw)){
 let saved={}
 try{saved=typeof raw==='string'?JSON.parse(raw||'{}'):raw||{}}catch{}
 const bands=hash(['pricebook-bands-v1',book.bands])
 const rate=name=>{
  const svc=own(book.services,name)
  if(!svc)return null
  const {axis,base,perUnit,unitSize,minPerPiece,pressFee,setup,custom}=svc
  return hash(['pricebook-rate-v1',name,own(saved?.services,name)??null,{axis,base,perUnit,unitSize,minPerPiece,pressFee,setup,custom}])
 }
 const matrix=name=>hash(['pricebook-matrix-v1',name,rate(name),bands,own(saved?.matrices,name)??null])
 const hasMatrix=name=>{const value=own(saved?.matrices,name);return !!value&&typeof value==='object'&&Object.keys(value).length>0}
 return {bands,rate,matrix,hasMatrix}
}
export const validRevision=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
