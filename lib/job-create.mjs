import {get,run,tx,now,nextJobNumber,statusForStage,stampShipDate,logActivity,rollupSizes,sizeSummary} from './db.mjs'

// Shared persistence path for already validated job creation inputs. Existing API
// still validates its own contact, associations and text. A structured importer
// supplies only the rows it validated explicitly, never raw request fields.
export function createJobRecord({
  contactId,estimateId=null,invoiceId=null,title,stage='new',decoration,garment=null,
  quantities='',grid=null,lines=null,dueDate=null,notes='',assignedTo='',rush=false,
  shippingAddress=null,requiresArtReview=false
}){
  return tx(()=>{
    const number=nextJobNumber(),sized=Array.isArray(lines)
    const derived=sized?rollupSizes(lines):null
    const id=Number(run(`INSERT INTO jobs
      (contact_id,estimate_id,invoice_id,job_number,title,status,stage,decoration,garment,quantities,sizes,line_sizes,due_date,notes,assigned_to,rush,created_at,updated_at,shipping_address,art_release_required)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      contactId,estimateId,invoiceId,number,title,statusForStage(stage),stage,decoration,garment,
      sized?sizeSummary(derived):quantities,sized?JSON.stringify(derived):grid||'{}',sized?JSON.stringify(lines):'[]',
      dueDate,notes,assignedTo,rush?1:0,now(),now(),shippingAddress,requiresArtReview?1:0).lastInsertRowid)
    stampShipDate({id,ship_date:null},stage)
    logActivity('job',`Job ${number} created — ${title}`,{contact_id:contactId,job_id:id})
    return get('SELECT * FROM jobs WHERE id=?',id)
  })
}
