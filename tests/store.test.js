import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createSessionCookie } from '../functions/lib/admin-auth.js';
import { normalizeProduct, productFromRow, validateProduct } from '../functions/lib/store-db.js';
import { normalizeCatalogInput, normalizeCatalogProductName } from '../functions/lib/catalog-db.js';
import { onRequestGet as listProducts } from '../functions/api/store/products/index.js';
import { onRequestGet as listCatalog } from '../functions/api/catalog/index.js';
import { onRequestPost as createOrder } from '../functions/api/store/orders/index.js';
import { onRequestGet as listAdminProducts, onRequestPost as createProduct } from '../functions/api/admin/store/products/index.js';
import { onRequestPut as updateOrder } from '../functions/api/admin/store/orders/[id].js';
import { onRequestPost as uploadMedia } from '../functions/api/admin/media/upload.js';
import { onRequestPost as recordTraffic } from '../functions/api/analytics/view.js';
import { onRequestGet as getTrafficStats } from '../functions/api/analytics/stats.js';
import { extractCoverUrl, extractManualUrls } from '../functions/api/admin/media/import-dalong-manual.js';
import { buildDalongCoverUrl } from '../functions/api/admin/media/dalong-cover.js';
import { deriveMgIdentityFromDalong, normalizeCatalogName, normalizeCatalogSeries, normalizeRecommendedAge } from '../functions/api/admin/ai/catalog-fill.js';
import { onRequestPost as fillCatalogWithAi } from '../functions/api/admin/ai/catalog-fill.js';

class BoundStatement {
  constructor(db, sql, args) { this.db=db; this.sql=sql; this.args=args; }
  async run() { const result=this.db.prepare(this.sql).run(...this.args); return { meta:{ changes:Number(result.changes), last_row_id:Number(result.lastInsertRowid||0) } }; }
  async first() { return this.db.prepare(this.sql).get(...this.args) || null; }
  async all() { return { results:this.db.prepare(this.sql).all(...this.args) }; }
}
class D1Mock {
  constructor(schema='full') { this.queries=[];this.sqlite=new DatabaseSync(':memory:');if(schema!=='empty')this.sqlite.exec(fs.readFileSync('migrations/0005_store_products_orders.sql','utf8'));if(schema==='full'){this.sqlite.exec(fs.readFileSync('migrations/0003_analytics_views.sql','utf8'));this.sqlite.exec(fs.readFileSync('migrations/0006_store_product_level.sql','utf8'));this.sqlite.exec(fs.readFileSync('migrations/0007_store_product_cost.sql','utf8'));this.sqlite.exec(fs.readFileSync('migrations/0008_analytics_daily_rollup.sql','utf8'));this.sqlite.exec(fs.readFileSync('migrations/0009_store_product_brand.sql','utf8'))} }
  prepare(sql) { this.queries.push(sql);return { bind:(...args)=>new BoundStatement(this.sqlite,sql,args), run:async()=>new BoundStatement(this.sqlite,sql,[]).run(), first:async()=>new BoundStatement(this.sqlite,sql,[]).first(), all:async()=>new BoundStatement(this.sqlite,sql,[]).all() }; }
  async batch(statements) { this.sqlite.exec('BEGIN'); try { const results=[]; for(const statement of statements)results.push(await statement.run()); this.sqlite.exec('COMMIT'); return results; } catch(error) { this.sqlite.exec('ROLLBACK'); throw error; } }
  close() { this.sqlite.close(); }
}
const request=(url,options={})=>new Request(`https://toyskub.test${url}`,options);
const read=response=>response.json();

test('store products have separate One Piece Card and toys category routes',()=>{
  const app=fs.readFileSync('app.js','utf8');
  assert.doesNotMatch(app,/key:\s*["']available-products["']/);
  assert.doesNotMatch(app,/key:\s*["']zippo["']/);
  assert.match(app,/>สินค้าในร้าน</);
  assert.doesNotMatch(app,/\/shop\//);
  assert.match(app,/id="storePreviewGrid"/);
  assert.match(app,/label: 'การ์ดวันพีช'/);
  assert.match(app,/label: 'ของเล่น'/);
  assert.match(app,/data-store-category="\$\{category\.apiKey\}"/);
  assert.match(app,/href="\/stock\/onepiececard\//);
  assert.match(app,/href="\/stock\/toys\//);
  assert.match(app,/renderStoreCategory/);
  assert.match(app,/renderStoreProduct/);
  assert.match(app,/beginStoreCheckout/);
  assert.match(app,/class="catalog-series-heading" aria-label="แคตตาล็อก"/);
  assert.match(app,/<h2>แคตตาล็อก<\/h2>/);
  const index=fs.readFileSync('index.html','utf8');
  assert.doesNotMatch(index,/href="\/shop\/"/);
  assert.match(index,/id="storeCheckoutDialog"/);
  assert.match(index,/444-118-1181/);
  const adminStore=fs.readFileSync('admin/store/store.js','utf8');
  assert.match(adminStore,/categorySlug/);
  assert.match(adminStore,/publicProductPath/);
  assert.match(adminStore,/ยังไม่เผยแพร่/);
  assert.match(adminStore,/order-product-link/);
  const adminStoreHtml=fs.readFileSync('admin/store/index.html','utf8');
  assert.match(adminStoreHtml,/id="productPublicUrl"/);
  assert.match(adminStoreHtml,/href="\/stock\/onepiececard\/"/);
  assert.match(adminStoreHtml,/href="\/stock\/toys\/"/);
  assert.match(adminStoreHtml,/id="productCategory"/);
  assert.match(adminStoreHtml,/id="productBrand"/);
  assert.match(adminStoreHtml,/แสดงเฉพาะหลังบ้าน ไม่ส่งออกหน้าร้าน/);
});

test('sponsor area excludes VCA and keeps all six advertising slots available',()=>{
  const app=fs.readFileSync('app.js','utf8');
  const css=fs.readFileSync('style.css','utf8');
  assert.doesNotMatch(app,/name:\s*"VCA"/);
  assert.doesNotMatch(app,/logo:\s*"\/images\/sponsors\/vca\.png"/);
  assert.doesNotMatch(app,/url:\s*"https:\/\/s\.shopee\.co\.th\/1Bltd2F90"/);
  assert.equal((app.match(/^\s+null,$/gm)||[]).length,6);
  assert.match(app,/class="sponsor-card sponsor-empty"/);
  assert.match(css,/\.sponsor-empty:hover/);
});

test('normalizes product money and rejects negative stock',()=>{
  const valid=normalizeProduct({id:' OP Card 001 ',name:'การ์ดทดสอบ',brand:' Bandai ',level:'  SR  ',price:19.99,costPrice:12.5,stockQuantity:2,status:'published'});
  assert.equal(valid.id,'op-card-001');assert.equal(valid.brand,'Bandai');assert.equal(valid.level,'SR');assert.equal(valid.priceSatang,1999);assert.equal(valid.costPriceSatang,1250);assert.equal(validateProduct(valid),'');
  assert.match(validateProduct(normalizeProduct({...valid,stockQuantity:-1})),/ไม่ติดลบ/);
  assert.match(validateProduct(normalizeProduct({...valid,price:19.99,costPrice:-1})),/ราคาต้นทุน/);
  assert.equal(normalizeProduct({...valid,category:'toys'}).category,'toys');
});

test('RG catalog names always use the RG 1/144 prefix',()=>{
  assert.equal(normalizeCatalogProductName('RG RX-78-2 Gundam','RG'),'RG 1/144 RX-78-2 Gundam');
  assert.equal(normalizeCatalogProductName('RG1/144 Wing Gundam EW','RG'),'RG 1/144 Wing Gundam EW');
  assert.equal(normalizeCatalogProductName('MG Gundam Astray Red Frame','RG'),'RG 1/144 Gundam Astray Red Frame');
  assert.equal(normalizeCatalogProductName('MGSD Freedom Gundam','MGSD'),'MGSD Freedom Gundam');

  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE catalog_items (id TEXT PRIMARY KEY,name TEXT,line TEXT,grade TEXT,payload_json TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  const insert=db.prepare('INSERT INTO catalog_items(id,name,line,grade,payload_json) VALUES(?,?,?,?,?)');
  for(const [id,name,line] of [['rg-001','RG RX-78-2 Gundam','RG'],['rg-005','RG1/144 Freedom Gundam','RG'],['rg-019','MG Gundam Astray Red Frame','RG'],['mgsd-001','MGSD Freedom Gundam','MGSD']]) insert.run(id,name,line,line,JSON.stringify({id,name,line}));
  db.exec(fs.readFileSync('migrations/0010_catalog_rg_name_prefix.sql','utf8'));
  const rows=db.prepare('SELECT id,name,JSON_EXTRACT(payload_json,\'$.name\') AS payloadName FROM catalog_items ORDER BY id').all();
  assert.deepEqual(rows.map(row=>({...row})),[
    {id:'mgsd-001',name:'MGSD Freedom Gundam',payloadName:'MGSD Freedom Gundam'},
    {id:'rg-001',name:'RG 1/144 RX-78-2 Gundam',payloadName:'RG 1/144 RX-78-2 Gundam'},
    {id:'rg-005',name:'RG 1/144 Freedom Gundam',payloadName:'RG 1/144 Freedom Gundam'},
    {id:'rg-019',name:'RG 1/144 Gundam Astray Red Frame',payloadName:'RG 1/144 Gundam Astray Red Frame'}
  ]);
  db.close();
});

test('public store API filters products by requested shop category',async(t)=>{
  const db=new D1Mock();t.after(()=>db.close());
  db.sqlite.prepare("INSERT INTO store_products(id,name,category,price_satang,stock_quantity,status) VALUES(?,?,?,?,?,?)").run('op-card','Card','one-piece-card',10000,1,'published');
  db.sqlite.prepare("INSERT INTO store_products(id,name,brand,category,price_satang,cost_price_satang,stock_quantity,status) VALUES(?,?,?,?,?,?,?,?)").run('toy-001','Toy','Bandai','toys',20000,12500,2,'published');
  db.queries=[];
  const response=await listProducts({env:{TOYSKUB_DB:db},request:request('/api/store/products?category=toys')});
  assert.equal(response.status,200);
  const data=await read(response);
  assert.deepEqual(data.products.map(product=>product.id),['toy-001']);
  assert.equal(data.products[0].category,'toys');
  assert.equal(data.products[0].brand,'Bandai');
  assert.equal('costPrice' in data.products[0],false);
  assert.equal(db.queries.length,1);
  assert.doesNotMatch(db.queries.join(' '),/\b(?:CREATE|ALTER|PRAGMA)\b/i);
  assert.match(response.headers.get('cache-control'),/s-maxage=30/);
});

test('public catalog reads only visible overlays and compact exclusion ids',async(t)=>{
  const db=new D1Mock();t.after(()=>db.close());
  db.sqlite.exec(`CREATE TABLE catalog_items(id TEXT PRIMARY KEY,status TEXT NOT NULL,sort_order INTEGER NOT NULL,payload_json TEXT NOT NULL);
    CREATE INDEX idx_catalog_status_sort ON catalog_items(status,sort_order,id)`);
  const insert=db.sqlite.prepare('INSERT INTO catalog_items VALUES(?,?,?,?)');
  insert.run('rg-001','published',1,JSON.stringify({id:'rg-001',name:'RG One',status:'published'}));
  insert.run('rg-draft','draft',2,JSON.stringify({id:'rg-draft',name:'Draft'}));
  insert.run('rg-hidden','hidden',3,'not-json-and-must-not-be-parsed');
  db.queries=[];
  const response=await listCatalog({env:{TOYSKUB_DB:db}});
  assert.equal(response.status,200);
  const data=await read(response);
  assert.deepEqual(data.items.map(item=>item.id),['rg-001']);
  assert.deepEqual(data.excludedIds,['rg-hidden']);
  assert.equal(db.queries.length,2);
  assert.ok(db.queries.every(sql=>/WHERE status/.test(sql)));
  assert.doesNotMatch(db.queries.join(' '),/\b(?:CREATE|ALTER|PRAGMA)\b/i);
  assert.match(response.headers.get('cache-control'),/s-maxage=60/);
});

test('admin read handlers do not provision schemas or return full catalog payloads',()=>{
  const getSection=(file,next='export async function onRequestPost')=>{
    const source=fs.readFileSync(file,'utf8').split('export async function onRequestGet')[1]||'';
    return source.split(next)[0];
  };
  const catalog=getSection('functions/api/admin/catalog/index.js');
  const products=getSection('functions/api/admin/store/products/index.js');
  const categories=getSection('functions/api/admin/categories/index.js');
  const members=getSection('functions/api/admin/members/index.js','export function onRequest');
  const orders=fs.readFileSync('functions/api/admin/store/orders/index.js','utf8');
  const memberLookup=(fs.readFileSync('functions/lib/member-auth.js','utf8').split('export async function getCurrentMember')[1]||'').split('export async function deleteCurrentMemberSession')[0];
  for(const source of [catalog,products,categories,members,orders,memberLookup]){
    assert.doesNotMatch(source,/ensure(?:CatalogTables|StoreSchema|CategoriesTable|MemberTables)/);
  }
  assert.match(catalog,/json_extract\(payload_json/);
  assert.doesNotMatch(catalog,/payload_json AS payloadJson/);
  assert.ok(memberLookup.indexOf('getCookie')<memberLookup.indexOf('sha256'));
});

test('media upload reports missing storage and storage failures clearly',async()=>{
  const secret='upload-test-secret';
  const cookie=await createSessionCookie(secret);
  const makeUploadRequest=()=>{const form=new FormData();form.append('id','op11-080');form.append('kind','store');form.append('file',new File(['image'],'card.png',{type:'image/png'}));return request('/api/admin/media/upload',{method:'POST',headers:{cookie},body:form})};
  const missing=await uploadMedia({request:makeUploadRequest(),env:{ADMIN_PASSWORD:secret}});
  assert.equal(missing.status,503);assert.match((await read(missing)).error,/TOYSKUB_MEDIA/);
  const failed=await uploadMedia({request:makeUploadRequest(),env:{ADMIN_PASSWORD:secret,TOYSKUB_MEDIA:{put:async()=>{throw Error('storage unavailable')}}}});
  assert.equal(failed.status,503);assert.match((await read(failed)).error,/พื้นที่จัดเก็บ/);
});

test('admin product create provisions empty and upgrades legacy store schema',async(t)=>{
  const secret='schema-test-secret';const cookie=(await createSessionCookie(secret)).split(';')[0];
  for(const schema of ['empty','legacy']){
    const db=new D1Mock(schema);t.after(()=>db.close());
    const form=new FormData();form.append('id',`op-${schema}`);form.append('kind','store');form.append('file',new File(['image'],'card.webp',{type:'image/webp'}));
    const uploaded=await uploadMedia({request:request('/api/admin/media/upload',{method:'POST',headers:{cookie},body:form}),env:{ADMIN_PASSWORD:secret,TOYSKUB_MEDIA:{put:async()=>{}}}});
    assert.equal(uploaded.status,200);const imageUrl=(await read(uploaded)).url;
    const body={id:`op-${schema}`,name:'Gear 2',brand:'Bandai',description:'ใบ RAW ไม่มีตำหนิ',level:'PA',price:10000,costPrice:7500,stockQuantity:4,status:'draft',imageUrl};
    const response=await createProduct({env:{TOYSKUB_DB:db,ADMIN_PASSWORD:secret},request:request('/api/admin/store/products',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)})});
    assert.equal(response.status,201,`${schema}: ${JSON.stringify(await read(response.clone()))}`);
    const saved=db.sqlite.prepare('SELECT level,brand,cost_price_satang,stock_quantity FROM store_products WHERE id=?').get(`op-${schema}`);
    assert.equal(saved.level,'PA');assert.equal(saved.brand,'Bandai');assert.equal(saved.cost_price_satang,750000);assert.equal(saved.stock_quantity,4);
  }
});

test('zero available stock is always presented as sold_out',()=>{
  const product=productFromRow({id:'op-0',name:'หมด',priceSatang:10000,stockQuantity:0,reservedQuantity:0,status:'published'});
  assert.equal(product.availableStock,0);assert.equal(product.status,'sold_out');
});

test('traffic uses daily rollups without hot-path schema work or raw events',async(t)=>{
  const db=new D1Mock();t.after(()=>db.close());
  const viewSource=fs.readFileSync('functions/api/analytics/view.js','utf8');
  const statsSource=fs.readFileSync('functions/api/analytics/stats.js','utf8');
  assert.doesNotMatch(viewSource,/CREATE TABLE|CREATE INDEX|analytics_views/);
  assert.doesNotMatch(statsSource,/CREATE TABLE|CREATE INDEX|analytics_views|COUNT\(DISTINCT/);
  for(const pageId of ['home','home','rg-001']){
    const response=await recordTraffic({env:{TOYSKUB_DB:db},request:request('/api/analytics/view',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pageId,visitorId:crypto.randomUUID()})})});
    assert.equal(response.status,200);
  }
  const site=await read(await getTrafficStats({env:{TOYSKUB_DB:db},request:request('/api/analytics/stats')}));
  assert.equal(site.today,3);assert.equal(site.sevenDays,3);assert.equal(site.thirtyDays,3);assert.equal(site.total,3);
  const page=await read(await getTrafficStats({env:{TOYSKUB_DB:db},request:request('/api/analytics/stats?pageId=home')}));
  assert.equal(page.pageViews,2);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS total FROM analytics_views').get().total,0);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS total FROM analytics_daily').get().total,2);
});

test('traffic migration rolls up old events and preserves the raw table',()=>{
  const sqlite=new DatabaseSync(':memory:');
  try{
    sqlite.exec(fs.readFileSync('migrations/0003_analytics_views.sql','utf8'));
    const insert=sqlite.prepare('INSERT INTO analytics_views(page_id,visitor_id,viewed_at) VALUES(?,?,?)');
    insert.run('home','visitor-a','2026-08-20 01:00:00');
    insert.run('home','visitor-a','2026-08-20 02:00:00');
    insert.run('home','visitor-b','2026-08-20 03:00:00');
    insert.run('rg-001','visitor-a','2026-08-20 04:00:00');
    sqlite.exec(fs.readFileSync('migrations/0008_analytics_daily_rollup.sql','utf8'));
    assert.equal(sqlite.prepare("SELECT view_count FROM analytics_daily WHERE day='2026-08-20' AND page_id='home'").get().view_count,2);
    assert.equal(sqlite.prepare("SELECT view_count FROM analytics_totals WHERE page_id='home'").get().view_count,2);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS total FROM analytics_views').get().total,4);
    const plan=sqlite.prepare("EXPLAIN QUERY PLAN SELECT SUM(view_count) FROM analytics_daily WHERE day>=date('now','-29 days')").all().map(row=>row.detail).join(' ');
    assert.match(plan,/INDEX|PRIMARY KEY/i);
  }finally{sqlite.close()}
});

test('traffic self-provisions rollups once when migration cannot be run manually',async(t)=>{
  const db=new D1Mock('empty');t.after(()=>db.close());
  const recorded=await recordTraffic({env:{TOYSKUB_DB:db},request:request('/api/analytics/view',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pageId:'home',visitorId:'visitor-a'})})});
  assert.equal(recorded.status,200);
  assert.equal(db.sqlite.prepare("SELECT view_count FROM analytics_daily WHERE page_id='home'").get().view_count,1);
  const stats=await read(await getTrafficStats({env:{TOYSKUB_DB:db},request:request('/api/analytics/stats')}));
  assert.equal(stats.total,1);
  const helper=fs.readFileSync('functions/lib/analytics-db.js','utf8');
  assert.match(helper,/no such table/);
  assert.match(helper,/CREATE TABLE IF NOT EXISTS analytics_daily/);
});

test('auto catalog extracts Dalong cover and manual links and remains draft-first',()=>{
  const page='https://www.dalong.net/reviews/rg/rg32/rg32_i.htm';
  const html='<img src="th/s_rg32.jpg"><img src="th/s_rg32_box.jpg"><img src="th/s_rg32m_0001.jpg"><img src="th/s_rg32m_0002.jpg"><img src="th/s_rg32_runner.jpg">';
  assert.equal(extractCoverUrl(html,page),'https://www.dalong.net/reviews/rg/rg32/p/rg32.jpg');
  assert.deepEqual(extractManualUrls(html,page),[
    'https://www.dalong.net/reviews/rg/rg32/p/rg32m_0001.jpg',
    'https://www.dalong.net/reviews/rg/rg32/p/rg32m_0002.jpg'
  ]);
  const ai=fs.readFileSync('functions/api/admin/ai/catalog-fill.js','utf8');
  assert.match(ai,/dalongPageUrl/);assert.match(ai,/_i\.htm/);
  const template=fs.readFileSync('admin/rg-template/template.js','utf8');
  assert.match(template,/runAutoCatalog/);assert.match(template,/saveItem\(false,'draft'\)/);
  assert.match(template,/ระบบจะไม่ Publish เอง/);
  assert.equal(normalizeCatalogSeries('Real Grade (RG)'),null);
  assert.equal(normalizeCatalogSeries('RG'),null);
  assert.equal(normalizeCatalogSeries("Mobile Suit Gundam: Char's Counterattack"),"Mobile Suit Gundam: Char's Counterattack");
  assert.match(ai,/series ต้องเป็นชื่อซีรีส์\/ผลงานต้นทาง/);
  assert.equal(normalizeCatalogName('Nu Gundam'),'Nu Gundam');
  assert.equal(normalizeCatalogName('นิวกันดั้ม'),null);
  assert.match(ai,/ชื่อรุ่นภาษาอังกฤษ/);
  assert.equal(normalizeRecommendedAge(),'15 ปีขึ้นไป');
  assert.match(ai,/ชื่อนั้นค้นเฉพาะ bandai-hobby\.net/);
  assert.match(ai,/ยืนยันความสูงเมื่อประกอบ/);
});

test('AI catalog fill resolves an existing MGSD identity instead of requiring AI to invent the internal id',async(t)=>{
  const db=new D1Mock('empty');t.after(()=>db.close());
  db.sqlite.exec(`CREATE TABLE catalog_items(id TEXT PRIMARY KEY,name TEXT,sku TEXT,line TEXT,grade TEXT,payload_json TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  db.sqlite.prepare('INSERT INTO catalog_items(id,name,sku,line,grade,payload_json) VALUES(?,?,?,?,?,?)').run(
    'mgsd-002','MGSD Gundam Barbatos','MGSD-002','MGSD','MGSD',JSON.stringify({id:'mgsd-002',sku:'MGSD-002',name:'MGSD Gundam Barbatos',line:'MGSD',mgsdNumber:2})
  );
  const originalFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=originalFetch});
  globalThis.fetch=async()=>new Response(JSON.stringify({
    id:'resp_test',output_text:JSON.stringify({
      id:null,sku:null,name:'MGSD Gundam Barbatos',rgNumber:null,mgsdNumber:null,mgNumber:null,modelCode:'ASW-G-08',manufacturer:'Bandai Spirits',
      series:'Mobile Suit Gundam: Iron-Blooded Orphans',scale:'Non-scale',releaseDate:null,launchPriceJPY:null,heightCm:null,recommendedAge:null,
      productType:'โมเดลพลาสติกประกอบ (Gunpla MGSD)',material:null,seriesGroup:'MGSD',summary:'ข้อมูลทดสอบ',highlights:[],whatsDifferent:[],boxContents:[],
      notIncluded:[],pros:[],considerations:[],faq:[],references:[],dalongPageUrl:'https://www.dalong.net/reviews/sd/mgsd02/mgsd02_i.htm'
    })
  }),{status:200,headers:{'content-type':'application/json'}});
  const secret='test-admin-secret';
  const cookie=(await createSessionCookie(secret)).split(';')[0];
  const response=await fillCatalogWithAi({
    env:{TOYSKUB_DB:db,ADMIN_PASSWORD:secret,OPENAI_API_KEY:'test-key'},
    request:request('/api/admin/ai/catalog-fill',{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify({query:'mgsd Gundam Barbatos',catalogLine:'MGSD'})})
  });
  assert.equal(response.status,200);
  const result=await read(response);
  assert.equal(result.item.id,'mgsd-002');
  assert.equal(result.item.sku,'MGSD-002');
  assert.equal(result.item.mgsdNumber,2);
});

test('AI catalog fill falls back to the static MGSD catalog when production D1 has no matching row',async(t)=>{
  const db=new D1Mock('empty');t.after(()=>db.close());
  db.sqlite.exec(`CREATE TABLE catalog_items(id TEXT PRIMARY KEY,name TEXT,sku TEXT,line TEXT,grade TEXT,payload_json TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  const originalFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=originalFetch});
  globalThis.fetch=async(input)=>{
    const url=String(input);
    if(url.includes('/data/catalog/gundam/gunpla/mgsd/index.json'))return new Response(JSON.stringify([
      {id:'mgsd-002',sku:'MGSD-002',name:'MGSD Gundam Barbatos',line:'MGSD',grade:'MGSD',mgsdNumber:2}
    ]),{status:200,headers:{'content-type':'application/json'}});
    return new Response(JSON.stringify({id:'resp_static',output_text:JSON.stringify({
      id:null,sku:null,name:'MGSD Gundam Barbatos',rgNumber:null,mgsdNumber:null,mgNumber:null,modelCode:'ASW-G-08',manufacturer:'Bandai Spirits',
      series:'Mobile Suit Gundam: Iron-Blooded Orphans',scale:'Non-scale',releaseDate:null,launchPriceJPY:null,heightCm:null,recommendedAge:null,
      productType:'โมเดลพลาสติกประกอบ (Gunpla MGSD)',material:null,seriesGroup:'MGSD',summary:'ข้อมูลทดสอบ',highlights:[],whatsDifferent:[],boxContents:[],
      notIncluded:[],pros:[],considerations:[],faq:[],references:[],dalongPageUrl:'https://www.dalong.net/reviews/sd/mgsd02/mgsd02_i.htm'
    })}),{status:200,headers:{'content-type':'application/json'}});
  };
  const secret='test-admin-secret';
  const cookie=(await createSessionCookie(secret)).split(';')[0];
  const response=await fillCatalogWithAi({
    env:{TOYSKUB_DB:db,ADMIN_PASSWORD:secret,OPENAI_API_KEY:'test-key'},
    request:request('/api/admin/ai/catalog-fill',{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify({query:'mgsd Gundam Barbatos',catalogLine:'MGSD'})})
  });
  const result=await read(response);
  assert.equal(result.item.id,'mgsd-002');
  assert.equal(result.item.sku,'MGSD-002');
  assert.equal(result.item.mgsdNumber,2);
});

test('AI catalog fill derives the MG identity from the verified Dalong page before Auto Catalog uploads media',async(t)=>{
  const db=new D1Mock('empty');t.after(()=>db.close());
  db.sqlite.exec(`CREATE TABLE catalog_items(id TEXT PRIMARY KEY,name TEXT,sku TEXT,line TEXT,grade TEXT,payload_json TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  db.sqlite.prepare('INSERT INTO catalog_items(id,name,sku,line,grade,payload_json) VALUES(?,?,?,?,?,?)').run(
    'm2','MG 1/100 Existing Gundam','','MG','MG',JSON.stringify({id:'m2',sku:'',name:'MG 1/100 Existing Gundam',line:'MG',mgNumber:2})
  );
  const originalFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=originalFetch});
  globalThis.fetch=async(input,options)=>{
    const url=String(input);
    if(url.includes('/data/catalog/gundam/gunpla/mg/index.json'))return new Response(JSON.stringify([
      {id:'m1',sku:'',name:'MG 1/100 First Gundam',line:'MG',grade:'MG',mgNumber:1},
      {id:'m3',sku:'',name:'MG 1/100 Third Gundam',line:'MG',grade:'MG',mgNumber:3}
    ]),{status:200,headers:{'content-type':'application/json'}});
    const payload=JSON.parse(options.body);
    assert.equal(payload.model,'gpt-5.4-mini');
    assert.equal(payload.tools[0].type,'web_search');
    assert.equal(payload.text.format.type,'json_schema');
    return new Response(JSON.stringify({id:'resp_new_mg',output_text:JSON.stringify({
      id:null,sku:null,name:'MG 1/100 Eclipse Gundam',rgNumber:null,mgsdNumber:null,mgNumber:null,modelCode:'MVF-X08',manufacturer:'Bandai Spirits',
      series:'Mobile Suit Gundam SEED ECLIPSE',scale:'1/100',releaseDate:'2021-08-21',launchPriceJPY:5000,heightCm:null,recommendedAge:null,
      productType:'โมเดลพลาสติกประกอบ (Gunpla MG)',material:null,seriesGroup:'GUNDAM SEED / ASTRAY',summary:'ข้อมูลทดสอบ',highlights:[],whatsDifferent:[],boxContents:[],
      notIncluded:[],pros:[],considerations:[],faq:[],references:[],dalongPageUrl:'https://www.dalong.net/reviews/mg/m217/m217_i_e.htm'
    })}),{status:200,headers:{'content-type':'application/json'}});
  };
  const secret='test-admin-secret';
  const cookie=(await createSessionCookie(secret)).split(';')[0];
  const response=await fillCatalogWithAi({
    env:{TOYSKUB_DB:db,ADMIN_PASSWORD:secret,OPENAI_API_KEY:'test-key',OPENAI_MODEL:'gpt-5-mini'},
    request:request('/api/admin/ai/catalog-fill',{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify({query:'MG 1/100 Eclipse Gundam',catalogLine:'MG'})})
  });
  assert.equal(response.status,200);
  const result=await read(response);
  assert.equal(result.item.id,'m217');
  assert.equal(result.item.sku,null);
  assert.equal(result.item.mgNumber,217);
  assert.equal(result.item.rgNumber,null);
  assert.equal(result.item.mgsdNumber,null);
});

test('catalog manager falls back to Dalong cover when an RG image is missing',()=>{
  const manager=fs.readFileSync('admin/catalog/catalog.js','utf8');
  assert.match(manager,/function dalongCoverFallback/);
  assert.match(manager,/\/api\/admin\/media\/dalong-cover\?id=rg-/);
  assert.match(manager,/data-fallback/);
  assert.doesNotMatch(manager,/onerror="this\.style\.visibility='hidden'"/);
  assert.equal(buildDalongCoverUrl('rg-031'),'https://www.dalong.net/reviews/rg/rg31/p/rg31.jpg');
  assert.equal(buildDalongCoverUrl('../etc/passwd'),'');
});

test('MGSD admin template keeps MGSD identifiers and catalog paths separate from RG',()=>{
  const page=fs.readFileSync('admin/mgsd-template/index.html','utf8');
  const template=fs.readFileSync('admin/rg-template/template.js','utf8');
  const manager=fs.readFileSync('admin/catalog/catalog.js','utf8');
  const ai=fs.readFileSync('functions/api/admin/ai/catalog-fill.js','utf8');
  assert.match(page,/data-template-line="MGSD"/);
  assert.match(page,/MGSD INLINE TEMPLATE/);
  assert.match(page,/Auto Catalog/);
  assert.match(template,/numberKey:'mgsdNumber'/);
  assert.match(template,/dataFolder:'mgsd'/);
  assert.match(template,/catalogLine:templateConfig\.line/);
  assert.match(manager,/"mgsd-template"/);
  assert.match(ai,/MGSD เท่านั้น/);
  const item=normalizeCatalogInput({id:'mgsd-006',name:'MGSD Test Gundam',categoryCode:'gd',productType:'Gunpla',productTypeCode:'gp',line:'MGSD',seriesGroup:'Gundam',mgsdNumber:6,scale:'Non-scale'});
  assert.equal(item.mgsdNumber,6);
  assert.equal(item.rgNumber,null);
  assert.equal(item.lineCode,'mgsd');
  assert.equal(item.catalogPath,'gd/gp/mgsd');
  assert.equal(item.sortOrder,6);
  assert.equal(item.seriesGroup,'MGSD');
  assert.equal(normalizeCatalogInput({...item,seriesGroup:'Special Version'}).seriesGroup,'Special Version');
  assert.match(page,/id="seriesGroup" value="MGSD"/);
  assert.match(ai,/catalogLine === 'MGSD'.*item\.seriesGroup = 'MGSD'/s);
});

test('MGSD legacy Gundam series group stays in the MGSD section',()=>{
  const app=fs.readFileSync('app.js','utf8');
  const source=app.match(/function catalogGroupName\(product, activeLine\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(source,'catalogGroupName function must exist');
  const groupName=Function(`${source}; return catalogGroupName({seriesGroup:'Gundam',grade:'MGSD'},'MGSD');`)();
  assert.equal(groupName,'MGSD');
});

test('static MGSD catalog includes Kshatriya as MGSD-006 with a local cover',()=>{
  const index=JSON.parse(fs.readFileSync('data/catalog/gundam/gunpla/mgsd/index.json','utf8'));
  const item=index.find((entry)=>entry.id==='mgsd-006');
  assert.ok(item,'mgsd-006 must exist in the MGSD index');
  assert.equal(item.sku,'MGSD-006');
  assert.equal(item.mgsdNumber,6);
  assert.equal(item.name,'MGSD Kshatriya');
  assert.equal(item.grade,'MGSD');
  assert.equal(item.catalogImage,'images/gundam/gunpla/mgsd/mgsd-006/mgsd06.jpg');
  assert.deepEqual(index.slice(0,5).map((entry)=>entry.id),['mgsd-001','mgsd-002','mgsd-003','mgsd-004','mgsd-005']);

  const detail=JSON.parse(fs.readFileSync(item.dataFile,'utf8'));
  assert.equal(detail.id,item.id);
  assert.equal(detail.modelCode,'NZ-666');
  assert.match(detail.sourceUrl,/dalong\.net\/reviews\/sd\/mgsd06\/mgsd06_i_e\.htm/);
  assert.ok(detail.references.some((reference)=>reference.url==='https://bandai-hobby.net/item/01_7135/'));
  assert.ok(fs.statSync(item.catalogImage).size>0,'local MGSD-006 cover must not be empty');
  assert.match(fs.readFileSync('sitemap.xml','utf8'),/https:\/\/toyskub\.com\/product\/mgsd-006/);
});

test('MG template uses MG identity and the home catalog exposes MG',()=>{
  const page=fs.readFileSync('admin/rg-template/index.html','utf8');
  const template=fs.readFileSync('admin/rg-template/template.js','utf8');
  const dashboard=fs.readFileSync('admin/index.html','utf8');
  const manager=fs.readFileSync('admin/catalog/catalog.js','utf8');
  const ai=fs.readFileSync('functions/api/admin/ai/catalog-fill.js','utf8');
  const app=fs.readFileSync('app.js','utf8');
  const home=fs.readFileSync('index.html','utf8');
  assert.match(page,/id="templateBrandLabel"/);
  assert.match(page,/template\.js\?v=mg-dalong-id-20261116-1/);
  assert.match(template,/\['RG','MGSD','MG'\]/);
  assert.match(template,/numberKey:'mgNumber'/);
  assert.match(template,/defaultScale:'1\/100'/);
  assert.match(template,/dataFolder:'mg'/);
  assert.match(dashboard,/href="\/admin\/rg-template\/?\?line=MG"/);
  assert.match(manager,/itemLine === "MG"/);
  assert.match(ai,/Master Grade เท่านั้น/);
  assert.match(ai,/catalogLine === 'MG'/);
  assert.match(app,/configuredGrades\.filter\(\(grade\) => grade === 'MG'\)/);
  assert.match(template,/MG_SERIES_GROUPS/);
  assert.match(template,/templateConfig\.line==='MG'\?val\('series'\)/);
  assert.match(template,/seriesGroupOrder:seriesGroupOrder\(/);
  assert.match(template,/itemSkuField.*hidden=templateLine==='MG'/s);
  assert.match(template,/sku:templateConfig\.line==='MG'\?'':/);
  assert.match(template,/function validTemplateId/);
  assert.match(template,/setAttribute\('data-sku',`\$\{templateLine\}-TEMPLATE`\)/);
  assert.match(ai,/FIRST GUNDAM/);
  assert.match(ai,/catalogLine === 'MG'.*item\.seriesGroup/s);
  assert.match(fs.readFileSync('functions/lib/catalog-db.js','utf8'),/\^m\(\?:g-\)\?/);
  assert.match(app,/const MG_SERIES_GROUP_ORDER/);
  const orderSource=app.match(/function catalogOrderValue\(item\) \{[\s\S]*?\n\}/)?.[0];
  const sortSource=app.match(/function sortCatalogItems\(a, b\) \{[\s\S]*?\n\}/)?.[0];
  const sortMg=Function(`${orderSource}\n${sortSource}; return [
    {id:'m225',line:'MG',mgNumber:225,sortOrder:1},
    {id:'m217',line:'MG',mgNumber:217,sortOrder:2}
  ].sort(sortCatalogItems).map(item=>item.id);`);
  assert.deepEqual(sortMg(),['m217','m225']);
  const item=normalizeCatalogInput({id:'m217',name:'Eclipse Gundam',categoryLabel:'Gundam',categoryCode:'gd',productType:'Gunpla',productTypeCode:'gp',line:'MG',scale:'1/100',series:'Mobile Suit Gundam SEED ECLIPSE',seriesGroup:'GUNDAM SEED / ASTRAY'});
  assert.equal(item.mgNumber,217);
  assert.equal(item.sku,'');
  assert.equal(item.lineCode,'mg');
  assert.equal(item.catalogPath,'gd/gp/mg/mobile-suit-gundam-seed-eclipse');
  assert.equal(item.sortOrder,217);
  assert.equal(item.rgNumber,null);
  assert.equal(item.mgsdNumber,null);
  assert.equal(item.seriesGroup,'GUNDAM SEED / ASTRAY');
  assert.deepEqual(deriveMgIdentityFromDalong({name:'Unknown MG',dalongPageUrl:null}),{name:'Unknown MG',dalongPageUrl:null,id:null,sku:null,mgNumber:null});
  const groupSource=app.match(/function catalogGroupName\(product, activeLine\) \{[\s\S]*?\n\}/)?.[0];
  assert.equal(Function(`${groupSource}; return catalogGroupName({seriesGroup:'Gundam',series:'Mobile Suit Gundam SEED'},'MG');`)(),'Mobile Suit Gundam SEED');
  assert.equal(Function(`${groupSource}; return catalogGroupName({seriesGroup:'Mobile Suit Gundam: Iron-Blooded Orphans',series:'Mobile Suit Gundam: Iron-Blooded Orphans'},'MG');`)(),'IRON-BLOODED ORPHANS');
  assert.equal(normalizeCatalogInput({id:'m225',line:'MG',seriesGroup:'Mobile Suit Gundam: Iron-Blooded Orphans',series:'Mobile Suit Gundam: Iron-Blooded Orphans'}).seriesGroup,'IRON-BLOODED ORPHANS');
  assert.match(home,/app\.js\?v=toy-search-035/);
});

test('MG Dalong identity migration moves legacy Eclipse to m217 without changing its media URL',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE catalog_items(id TEXT PRIMARY KEY,name TEXT,sort_order INTEGER,payload_json TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  const image='/media/catalog/mg-001/gallery/eclipse-thumb.webp';
  db.prepare('INSERT INTO catalog_items(id,name,sort_order,payload_json) VALUES(?,?,?,?)').run('mg-001','MG1/100 Eclipse Gundam',1,JSON.stringify({id:'mg-001',mgNumber:1,sortOrder:1,catalogImage:image}));
  db.exec(fs.readFileSync('migrations/0011_catalog_mg_dalong_identity.sql','utf8'));
  const row=db.prepare('SELECT id,sort_order AS sortOrder,payload_json AS payloadJson FROM catalog_items').get();
  const payload=JSON.parse(row.payloadJson);
  assert.equal(row.id,'m217');
  assert.equal(row.sortOrder,217);
  assert.equal(payload.mgNumber,217);
  assert.equal(payload.dalongPageUrl,'https://www.dalong.net/reviews/mg/m217/m217_i_e.htm');
  assert.equal(payload.catalogImage,image);
  db.close();
});

test('MG IBO migration merges full-name and canonical series groups without changing series',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE catalog_items(id TEXT PRIMARY KEY,line TEXT,grade TEXT,payload_json TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  const series='Mobile Suit Gundam: Iron-Blooded Orphans';
  db.prepare('INSERT INTO catalog_items(id,line,grade,payload_json) VALUES(?,?,?,?)').run('m225','MG','MG',JSON.stringify({id:'m225',series,seriesGroup:series}));
  db.exec(fs.readFileSync('migrations/0012_catalog_mg_ibo_series_group.sql','utf8'));
  const payload=JSON.parse(db.prepare('SELECT payload_json FROM catalog_items WHERE id=?').get('m225').payload_json);
  assert.equal(payload.seriesGroup,'IRON-BLOODED ORPHANS');
  assert.equal(payload.series,series);
  db.close();
});

test('public order reserves availability and rejects overselling',async(t)=>{
  const db=new D1Mock();t.after(()=>db.close());
  db.sqlite.exec(fs.readFileSync('migrations/0013_shop_switches.sql','utf8'));
  db.sqlite.prepare("INSERT INTO store_products(id,name,price_satang,stock_quantity,status) VALUES(?,?,?,?,?)").run('op-001','Starter Deck',25000,2,'published');
  const productsResponse=await listProducts({env:{TOYSKUB_DB:db}});const products=await read(productsResponse);
  assert.equal(products.products[0].availableStock,2);
  assert.equal('costPrice' in products.products[0],false);
  const payload={productId:'op-001',quantity:2,clientToken:crypto.randomUUID(),customerName:'สมชาย ใจดี',customerPhone:'0812345678',shippingAddress:'99 ถนนสุขุมวิท กรุงเทพมหานคร',customerNote:''};
  const first=await createOrder({env:{TOYSKUB_DB:db},request:request('/api/store/orders',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})});
  assert.equal(first.status,201);const firstData=await read(first);assert.match(firstData.order.reference,/^TOY-\d{8}-[A-F0-9]{8}$/);assert.equal('shippingAddress' in firstData.order,false);
  const duplicate=await createOrder({env:{TOYSKUB_DB:db},request:request('/api/store/orders',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})});
  assert.equal(duplicate.status,200);assert.equal((await read(duplicate)).order.reference,firstData.order.reference);
  const second=await createOrder({env:{TOYSKUB_DB:db},request:request('/api/store/orders',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...payload,quantity:1,clientToken:crypto.randomUUID()})})});
  assert.equal(second.status,409);
  assert.equal(db.sqlite.prepare('SELECT stock_quantity FROM store_products WHERE id=?').get('op-001').stock_quantity,2);
});

test('admin API requires auth and paid transition deducts stock once',async(t)=>{
  const db=new D1Mock();t.after(()=>db.close());const env={TOYSKUB_DB:db,ADMIN_PASSWORD:'test-admin-secret'};
  const denied=await createProduct({env,request:request('/api/admin/store/products',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})});assert.equal(denied.status,401);
  const cookie=(await createSessionCookie(env.ADMIN_PASSWORD)).split(';')[0];
  const productBody={id:'op-002',name:'Booster Pack',description:'สินค้า test',level:'SEC',price:120,costPrice:80,stockQuantity:1,status:'published',sortOrder:1,imageUrl:''};
  const created=await createProduct({env,request:request('/api/admin/store/products',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(productBody)})});assert.equal(created.status,201);
  assert.equal(db.sqlite.prepare('SELECT level FROM store_products WHERE id=?').get('op-002').level,'SEC');
  assert.equal(db.sqlite.prepare('SELECT cost_price_satang FROM store_products WHERE id=?').get('op-002').cost_price_satang,8000);
  db.queries=[];const adminProducts=await read(await listAdminProducts({env,request:request('/api/admin/store/products',{headers:{cookie}})}));assert.equal(adminProducts.products[0].costPrice,80);
  assert.equal(db.queries.length,1);assert.doesNotMatch(db.queries.join(' '),/\b(?:CREATE|ALTER|PRAGMA)\b/i);
  const orderPayload={productId:'op-002',quantity:1,clientToken:crypto.randomUUID(),customerName:'ผู้รับ ทดสอบ',customerPhone:'0899999999',shippingAddress:'100 ถนนทดสอบ เขตทดสอบ กรุงเทพมหานคร'};
  await createOrder({env,request:request('/api/store/orders',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(orderPayload)})});
  const id=Number(db.sqlite.prepare('SELECT id FROM store_orders').get().id);
  const review=await updateOrder({env,params:{id:String(id)},request:request(`/api/admin/store/orders/${id}`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({status:'payment_review'})})});assert.equal(review.status,200);
  const paid=await updateOrder({env,params:{id:String(id)},request:request(`/api/admin/store/orders/${id}`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({status:'paid'})})});assert.equal(paid.status,200);
  assert.equal(db.sqlite.prepare('SELECT stock_quantity FROM store_products WHERE id=?').get('op-002').stock_quantity,0);
  const repeated=await updateOrder({env,params:{id:String(id)},request:request(`/api/admin/store/orders/${id}`,{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({status:'paid'})})});assert.equal(repeated.status,409);
  assert.equal(db.sqlite.prepare('SELECT stock_quantity FROM store_products WHERE id=?').get('op-002').stock_quantity,0);
});

test('toys use grade groups and keep SD variants together', () => {
  const src = fs.readFileSync('app.js', 'utf8');
  const grade = Function(src.slice(src.indexOf('function toyGrade('), src.indexOf('function enableToyGrades(')) + 'return toyGrade;')();
  for (const [key,expected] of Object.entries({MGSD:'SD',SDCS:'SD','BB Senshi':'SD',HGUC:'HG',PGU:'PG','PokePla Quick':'PokePla','Figurerise Standard':'Figure-rise','Full Mechanics 1/48':'Full Mechanics','One Piece':'One Piece','Star Wars':'Star Wars','Entry Grade':'Entry Grade'})) {
    assert.equal(grade(key),expected);
  }
});

import { onRequestGet as switchesGet,onRequestPut as switchesPut } from '../functions/api/shop-switches.js';
import { catalogGuard } from '../functions/lib/shop-switches.js';

test('independent shop controls preserve stock and block stale checkouts',async t=>{
  const db=new D1Mock();
  t.after(()=>db.close());
  const env={TOYSKUB_DB:db,ADMIN_PASSWORD:crypto.randomUUID()};
  const cookie=(await createSessionCookie(env.ADMIN_PASSWORD)).split(';')[0];
  const sql=fs.readFileSync('migrations/0013_shop_switches.sql','utf8');
  db.sqlite.exec(sql);
  const state=async()=>read(await switchesGet({env}));
  const toggle=(feature,enabled,session=cookie)=>switchesPut({env,request:request('/api/shop-switches',{method:'PUT',headers:{cookie:session,origin:'https://toyskub.test','content-type':'application/json'},body:JSON.stringify({feature,enabled})})});
  assert.deepEqual(await state(),{ok:true,cards:true,catalog:true});
  assert.equal((await toggle('cards',false,'')).status,403);
  assert.equal((await toggle('wrong',false)).status,400);
  assert.equal((await toggle('catalog','false')).status,400);
  db.sqlite.exec("INSERT INTO store_products(id,name,category,price_satang,stock_quantity,status) VALUES ('card','Card','one-piece-card',500,5,'published'),('toy','Toy','toys',500,2,'published')");
  const order=productId=>createOrder({env,request:request('/api/store/orders',{method:'POST',body:JSON.stringify({productId,clientToken:crypto.randomUUID(),quantity:1,customerName:'Test',customerPhone:'0000000000',shippingAddress:'Testing address'})})});
  const catalog=()=>catalogGuard({env,request:request('/api/catalog')},()=>new Response('ready'));
  await toggle('cards',false);
  db.sqlite.exec(sql);
  assert.equal((await catalog()).status,200);
  assert.equal((await read(await listProducts({env,request:request('/api/store/products?category=one-piece-card')}))).closed,true);
  assert.equal((await order('card')).status,409);
  await toggle('catalog',false);
  assert.equal((await catalog()).status,404);
  assert.equal((await order('toy')).status,201);
  await toggle('cards',true);
  assert.equal((await catalog()).status,404);
  assert.equal((await order('card')).status,201);
  await toggle('catalog',true);
  assert.equal((await catalog()).status,200);
  assert.equal(db.sqlite.prepare("SELECT stock_quantity FROM store_products WHERE id='card'").get().stock_quantity,5);
});

test('toy search normalizes model codes, Latin names and Thai marks',()=>{
  const src=fs.readFileSync('app.js','utf8');
  const normalize=Function(src.slice(src.indexOf('function toySearchText('),src.indexOf('function enableToyGrades('))+'return toySearchText;')();
  assert.equal(normalize('RX-78-2'),normalize('rx782'));
  assert.equal(normalize('Pokémon'),normalize('pokemon'));
  assert.equal(normalize('ของเล่น'),'ของเล่น');
});

import {onRequestPost as syncStock} from '../functions/api/stock-sync.js'
test('pair, compare available, prevent double sale, reserve, pay once and revoke',async t=>{
 const db=new D1Mock();t.after(()=>db.close())
 const env={TOYSKUB_DB:db,ADMIN_PASSWORD:crypto.randomUUID()}
 const cookie=(await createSessionCookie(env.ADMIN_PASSWORD)).split(';')[0]
 const token=crypto.randomUUID().replaceAll('-','').repeat(2)
 const call=async(body,admin=false,key=token)=>{
  const r=await syncStock({env,request:request('/api/stock-sync',{method:'POST',headers:{'content-type':'application/json',origin:'https://toyskub.test',...(admin?{cookie}:{authorization:'Bearer '+key})},body:JSON.stringify(body)})})
  return {status:r.status,...await r.json()}
 }
 db.sqlite.exec(fs.readFileSync('migrations/0014_stock_sync.sql','utf8'))
 db.sqlite.exec("INSERT INTO store_products(id,name,category,price_satang,stock_quantity,status) VALUES ('sv-toy','Toy','toys',500,3,'published'),('card','Card','one-piece-card',100,4,'published')")
 assert.equal((await call({action:'issue',label:'test'})).status,403)
 const {code}=await call({action:'issue',label:'test'},true)
 assert.equal((await call({action:'pair',code})).status,200)
 assert.equal((await call({action:'pair',code})).status,401)
 const pull=()=>call({action:'pull'})
 assert.equal((await pull()).rows.length,1)
 const op=()=>crypto.randomUUID().replaceAll('-','')
 const v={action:'write',op:op(),id:'sv-toy',ver:0,before:3,after:1,sale:{price:456,cost:123,qty:2,fee:0}}
 const a=await call(v)
 assert.equal(a.status,200)
 assert.equal((await call(v)).ver,a.ver)
 assert.equal((await call({...v,op:op()})).status,409)
 assert.equal((await pull()).rows[0].qty,1)
 assert.equal((await pull()).sales.length,1)
 const payload={productId:v.id,clientToken:crypto.randomUUID(),quantity:1,customerName:'Test',customerPhone:'0000000000',shippingAddress:'Testing address'}
 assert.equal((await createOrder({env,request:request('/api/store/orders',{method:'POST',body:JSON.stringify(payload)})})).status,201)
 assert.equal((await pull()).rows[0].qty,0)
 assert.equal((await call({...v,op:op(),before:1,after:0,ver:a.ver,sale:{...v.sale,qty:1}})).status,409)
 db.sqlite.exec("UPDATE store_orders SET status='paid'")
 const p=await pull()
 assert.equal(p.rows[0].physical,0)
 assert.equal(p.rows[0].qty,0)
 assert.equal(p.sales.length,2)
 assert.equal((await call({...v,op:op(),before:0,after:7,ver:p.rows[0].ver,sale:null})).status,200)
 assert.equal((await pull()).rows[0].qty,7)
 const {devices}=await call({action:'devices'},true)
 await call({action:'revoke',id:devices[0].id},true)
 assert.equal((await pull()).status,401)
})

test('admin stock views separate products, ranges and catalog visits',async t=>{
 const db=new D1Mock();t.after(()=>db.close())
 const env={TOYSKUB_DB:db,ADMIN_PASSWORD:'isolated-stock-test'}
 const cookie=(await createSessionCookie(env.ADMIN_PASSWORD)).split(';')[0]
 for(const id of ['sv-first','sv-second']){
  const body={id,category:'toys',name:'Model kit',description:'Test',price:120,stockQuantity:3,status:'published'}
  const r=await createProduct({env,request:request('/api/admin/store/products',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)})})
  assert.equal(r.status,201)
 }
 for(const pageId of ['stock:sv-first','stock:sv-first','sv-second']){
  const r=await recordTraffic({env,request:request('/api/analytics/view',{method:'POST',body:JSON.stringify({pageId,visitorId:'test'})})})
  assert.equal(r.status,200)
 }
 db.sqlite.exec("INSERT INTO analytics_daily VALUES(date('now','-10 days'),'stock:sv-first',3),(date('now','-40 days'),'stock:sv-first',4); UPDATE analytics_totals SET view_count=9 WHERE page_id='stock:sv-first'")
 const single=await getTrafficStats({env,request:request('/api/analytics/stats?pageId=stock%3Asv-first&detail=1')})
 assert.deepEqual(await read(single),{ok:true,pageViews:9})
 const list=async()=>read(await listAdminProducts({env,request:request('/api/admin/store/products',{headers:{cookie}})}))
 assert.deepEqual((await list()).products.map(p=>[p.id,p.week,p.month,p.views,p.stockQuantity]),[['sv-first',2,5,9,3],['sv-second',0,0,0,3]])
 db.sqlite.exec('DROP TABLE analytics_daily')
 assert.equal((await list()).products[0].views,null)
})

test('product detail suppresses repeat views in a tab and retries failed analytics',async()=>{
 const source=fs.readFileSync('app.js','utf8')
 const fn=source.slice(source.indexOf('async function recordStockView'),source.indexOf('async function loadVisitorStats'))
 const storage=new Map(),calls=[]
 const record=Function('sessionStorage','fetch','getVisitorId',fn+';return recordStockView')({
  getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)
 },async(_,opts)=>{calls.push(JSON.parse(opts.body).pageId);return {ok:calls.length>1}},()=> 'visitor')
 await record('a');await Promise.all([record('a'),record('a')]);await record('b')
 assert.deepEqual(calls,['stock:a','stock:a','stock:b'])
})
