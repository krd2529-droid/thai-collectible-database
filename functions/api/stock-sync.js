import {json,isAuthorized} from '../lib/admin-auth.js'

const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,'0')).join('')
const available=`p.stock_quantity-COALESCE((SELECT SUM(quantity) FROM store_orders WHERE product_id=p.id AND status IN ('pending','payment_review')),0)`
const version='COALESCE((SELECT MAX(seq) FROM stock_events WHERE product=p.id),0)'
const fail=(error,status=400)=>json({ok:false,error},status)
const money=n=>Number.isSafeInteger(n)&&n>=0&&n<=9999999999
const quantity=n=>Number.isInteger(n)&&n>=0&&n<=1000000

export async function onRequestPost({request,env}){
 const db=env.TOYSKUB_DB
 if(!db)return fail('ไม่มีฐานสต็อก',503)
 if(!request.headers.get('content-type')?.startsWith('application/json'))return fail('รูปแบบไม่ถูกต้อง')
 const b=await request.json().catch(()=>null)
 if(!b||typeof b.action!=='string')return fail('คำขอไม่ถูกต้อง')
 try{
  if(['issue','devices','revoke'].includes(b.action)){
   if(request.headers.get('origin')!==new URL(request.url).origin||!await isAuthorized(request,env,false))return fail('สำหรับผู้ดูแลระบบเท่านั้น',403)
   if(b.action==='issue'){
    const code=crypto.randomUUID().replaceAll('-','').slice(0,16).toUpperCase()
    const label=String(b.label||'').trim().slice(0,48)
    if(!label)return fail('กรุณาตั้งชื่ออุปกรณ์')
    await db.prepare('INSERT INTO stock_devices(id,label,pairing,expires) VALUES(?,?,?,?)').bind(crypto.randomUUID(),label,await digest(code),Date.now()+600000).run()
    return json({ok:true,code})
   }
   if(b.action==='revoke')await db.prepare('DELETE FROM stock_devices WHERE id=?').bind(String(b.id)).run()
   const rows=await db.prepare('SELECT id,label,token_hash IS NOT NULL AS paired FROM stock_devices WHERE token_hash IS NOT NULL OR expires>? ORDER BY created_at DESC').bind(Date.now()).all()
   return json({ok:true,devices:rows.results})
  }
  const auth=request.headers.get('Authorization')||''
  if(!/^Bearer [0-9a-f]{64}$/.test(auth))return fail('กรุณาจับคู่เครื่อง',401)
  const hash=await digest(auth.slice(7))
  if(b.action==='pair'){
   if(!/^[0-9A-F]{16}$/.test(b.code))return fail('รหัสไม่ถูกต้อง')
   const result=await db.prepare('UPDATE stock_devices SET token_hash=?,pairing=NULL WHERE pairing=? AND expires>? AND token_hash IS NULL')
     .bind(hash,await digest(b.code),Date.now()).run()
   return result.meta.changes?json({ok:true}):fail('รหัสหมดอายุหรือถูกใช้แล้ว',401)
  }
  const device=await db.prepare('SELECT id,label FROM stock_devices WHERE token_hash=?').bind(hash).first()
  if(!device)return fail('สิทธิ์อุปกรณ์หมดแล้ว กรุณาจับคู่ใหม่',401)
  if(b.action==='pull'){
   const rows=await db.prepare(`SELECT p.id,${available} AS qty,p.stock_quantity AS physical,${version} AS ver
     FROM store_products p WHERE p.category='toys' AND p.id GLOB 'sv-*'`).all()
   const events=await db.prepare("SELECT seq,product,kind,-qty AS qty,remaining,price,cost,fee,at FROM stock_events WHERE kind IN ('sale','web') ORDER BY seq").all()
   return json({ok:true,label:device.label,rows:rows.results,sales:events.results})
  }
  if(b.action!=='write'||!/^sv-[a-z0-9-]{1,80}$/.test(b.id)||!/^[a-f0-9]{32}$/.test(b.op)||
    !quantity(b.before)||!quantity(b.after)||!Number.isSafeInteger(b.ver)||b.ver<0)return fail('ตรวจสอบรายการ')
  const sale=b.sale
  if(sale&&(!money(sale.price)||!sale.price||!money(sale.cost)||!money(sale.fee)||sale.qty!==b.before-b.after||b.after>=b.before))return fail('ยอดขายไม่ถูกต้อง')
  const result=await db.prepare(`INSERT INTO stock_events(operation,product,device,kind,qty,remaining,price,cost,fee,at)
   SELECT ?,p.id,?,?,?,?,?,?,?,? FROM store_products p
   WHERE p.id=? AND p.category='toys' AND ${available}=? AND ${version}=? AND p.stock_quantity+? BETWEEN 0 AND 1000000
    AND EXISTS(SELECT 1 FROM stock_devices WHERE token_hash=?)
   ON CONFLICT(operation) DO NOTHING`).bind(b.op,device.id,sale?'sale':'count',b.after-b.before,b.after,
       sale?.price??null,sale?.cost??null,sale?.fee??null,Date.now(),b.id,b.before,b.ver,b.after-b.before,hash).run()
  if(!result.meta.changes){
   const done=await db.prepare('SELECT seq FROM stock_events WHERE operation=? AND device=? AND product=?').bind(b.op,device.id,b.id).first()
   if(!done)return fail('ยอดเปลี่ยนแล้ว ปิดหน้ารายการแล้วกดซิงก์ใหม่',409)
   return json({ok:true,ver:done.seq})
  }
  return json({ok:true,ver:result.meta.last_row_id})
 }catch{return fail('เชื่อมสต็อกไม่สำเร็จ กรุณาตรวจยอดก่อนลองซ้ำ',503)}
}