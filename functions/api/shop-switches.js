import { isAuthorized, json } from '../lib/admin-auth.js';
import { switches } from '../lib/shop-switches.js';

export async function onRequestGet({env}) {
  try { return json({ok:true,...await switches(env.TOYSKUB_DB)}); }
  catch { return json({ok:false,error:'อ่านสถานะไม่ได้'},503); }
}

export async function onRequestPut({env,request}) {
  if (!await isAuthorized(request,env,false)) return json({ok:false,error:'เฉพาะผู้ดูแลระบบเท่านั้นที่เปลี่ยนสถานะได้'},403);
  if (request.headers.get('origin') !== new URL(request.url).origin ||
      !request.headers.get('content-type')?.startsWith('application/json')) return json({ok:false},403);
  const {feature,enabled} = await request.json().catch(()=>null) || {};
  if (!['cards','catalog'].includes(feature) || typeof enabled !== 'boolean') {
    return json({ok:false,error:'คำสั่งไม่ถูกต้อง'},400);
  }
  try {
    await env.TOYSKUB_DB.prepare('INSERT INTO shop_switches(feature,enabled) VALUES (?,?) ON CONFLICT(feature) DO UPDATE SET enabled=excluded.enabled')
      .bind(feature,Number(enabled)).run();
    return onRequestGet({env});
  } catch { return json({ok:false,error:'บันทึกสถานะไม่ได้'},503); }
}
