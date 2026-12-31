import { isAuthorized, json } from './admin-auth.js';

export async function switches(db) {
  const {results} = await db.prepare('SELECT feature,enabled FROM shop_switches').all();
  const state = {cards:true,catalog:true};
  for (const row of results) state[row.feature] = Boolean(row.enabled);
  return state;
}

export async function catalogGuard(context, serve) {
  try {
    if (!(await switches(context.env.TOYSKUB_DB)).catalog &&
        !(await isAuthorized(context.request, context.env))) {
      return json({ok:false,error:'พักแสดงแคตตาล็อกชั่วคราว'},404);
    }
    const result = await serve();
    const response = new Response(result.body,result);
    response.headers.set('Cache-Control','private, no-store');
    return response;
  } catch {
    return json({ok:false,error:'โหลดแคตตาล็อกไม่ได้'},503);
  }
}
