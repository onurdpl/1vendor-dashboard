import {paymentHistoryFixture,adjustmentHistoryFixture} from '../support/finance-position-ui-fixtures';
import {registryRequest} from '../../src/lib/api/contracts';
import {test,expect} from './fixtures/browser-egress-guard';
import {positionFixture} from '../support/finance-position-ui-fixtures';
import type {FinancePositionScope,FinancePositionResponse} from '../../src/lib/api/contracts';
import {writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const fixturePath=(name:string)=>fileURLToPath(new URL('./fixtures/finance/'+name,import.meta.url));
let evidence:string;
test.beforeEach(async({},info)=>{evidence=info.outputPath('evidence');mkdirSync(evidence,{recursive:true});});
function position(scope:FinancePositionScope,mode:string){
  const data=positionFixture(scope);
  if(scope.audience==='ADMIN'&&scope.vendorId===null){data.coverage.vendors=2;data.vendorBreakdown!.push({vendorId:'vendor-b',vendorName:'Vendor B',amounts:[],coverage:{vendors:1,settlements:0,sources:0,unknown:0}});}
  if(mode==='unknown'){
    const unknown=(rows:FinancePositionResponse['amounts'])=>{const a=rows.find(a=>a.position==='HISTORICAL_EXECUTABLE')!;Object.assign(a,{totalMinor:null,knownSubtotalMinor:'0',verification:'UNKNOWN',unknownRecords:1});};unknown(data.amounts);data.coverage.unknown=1;if(data.vendorBreakdown){unknown(data.vendorBreakdown[0].amounts);data.vendorBreakdown[0].coverage.unknown=1;}
  }
  if(mode==='multi'){
    const a={currency:'USD',contract:'HISTORICAL',position:'DRAFT',knownSubtotalMinor:'900719925474099312345',totalMinor:'900719925474099312345',verification:'VERIFIED' as const,records:1,unknownRecords:0};data.amounts.push(a);data.vendorBreakdown?.[0].amounts.push({...a});
  }
  if(mode==='empty'){data.amounts=[];data.settlements=[];data.sources=[];data.payments=[];data.pipeline=[];data.coverage={vendors:data.coverage.vendors,settlements:0,sources:0,unknown:0};for(const v of data.vendorBreakdown??[]){v.amounts=[];v.coverage={vendors:1,settlements:0,sources:0,unknown:0};}}
  return data;
}
test('Correction01 canonical Admin selection reload mismatch and selected financial states',async({page,baseURL},info)=>{
  let mode='normal',release!:()=>void;let gate:Promise<void>|null=null;const requests:Array<{path:string;vendorHeader:string|null}>=[];const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route(new URL(baseURL!).origin+'/api/**',async route=>{
    const u=new URL(route.request().url());requests.push({path:u.pathname+u.search,vendorHeader:route.request().headers()['x-vendor-id']??null});
    if(route.request().method()!=='GET')throw new Error('Overview must not mutate through HTTP');
    let body:unknown;
    if(u.pathname==='/api/auth/me')body={user:{id:'synthetic-admin',email:'synthetic-admin@example.test',name:'Synthetic Admin',role:'admin',status:'active',vendorAccess:[]},csrfToken:'synthetic-local-only'};
    else if(u.pathname==='/api/admin/vendors')body={vendors:[{vendorId:'vendor-a',vendorName:'Vendor A',statusLabel:'Active'},{vendorId:'vendor-b',vendorName:'Vendor B',statusLabel:'Active'}],hasMore:false,nextCursor:null,generatedAt:'2026-12-12T00:00:00Z',filters:{search:null,status:'all',limit:50}};
    else if(/^\/api\/admin\/vendors\/vendor-[ab]\/status$/.test(u.pathname)){const vendorId=u.pathname.includes('vendor-a')?'vendor-a':'vendor-b';body={vendorId,vendorName:vendorId==='vendor-a'?'Vendor A':'Vendor B',status:'active',restricted:false,restrictionReason:null,changedByUserId:null,changedByEmail:null,changedAt:null};}
    else if(u.pathname==='/api/admin/finance/position'){
      const vendorId=u.searchParams.get('vendorId');if(!vendorId)throw Error('Global Overview request prohibited');
      if(mode==='loading'&&gate)await gate;
      if(mode==='error')return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Synthetic position unavailable'})});
      const data=position({audience:'ADMIN',vendorId},mode);if(vendorId==='vendor-b')for(const a of data.amounts.filter(a=>a.contract==='SETTLEMENT_SOURCES_V1'&&['APPROVED_UNPAID','PREPARED_SUBSET','HELD_SUBSET'].includes(a.position))){a.totalMinor='8800';a.knownSubtotalMinor='8800';}body=data;
    }else return route.fulfill({status:404,contentType:'application/json',body:'{"message":"Unexpected local test API"}'});
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  });
  const shot=async(name:string)=>{await page.screenshot({path:evidence?`${evidence}/${name}.png`:info.outputPath(name+'.png'),fullPage:true});};
  const choose=async(name:string)=>{await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:new RegExp(name)}).click();};
  await page.goto('/admin/finance');await expect(page.getByText('Doğrulanmış Vendor seçimi gerekli',{exact:true})).toBeVisible();expect(requests.filter(r=>r.path.startsWith('/api/admin/finance/position'))).toHaveLength(0);await expect(page.getByRole('button',{name:/Select vendor: Select a Vendor/})).toBeVisible();await shot('admin-no-selection');
  for(const name of ['Finance Overview','Settlement Approvals','Scheduled Settlements','Refund Adjustments','Payment Preparation'])await expect(page.getByRole('navigation',{name:'Admin tools'}).getByRole('link',{name,exact:true})).toBeVisible();
  await choose('Vendor A');await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: vendor-a');await expect(page.getByText('Vendor dökümü',{exact:false})).toHaveCount(0);await expect(page.getByRole('button',{name:'Tüm Vendorlar'})).toHaveCount(0);await shot('admin-vendor-a');
  expect(await page.evaluate(()=>localStorage.getItem('vendor-dashboard.current-vendor-id'))).toBe('vendor-a');
  await choose('Vendor B');await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: vendor-b');await expect(page.getByText('88,00 TRY',{exact:true}).first()).toBeVisible();await shot('admin-vendor-b');
  await page.reload();await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: vendor-b');await shot('admin-reload');
  await page.goto('/finance');await expect(page.getByRole('tab',{name:'Transactions'})).toBeVisible();await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: vendor-b');await page.goto('/admin/finance');await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: vendor-b');
  await page.goto('/admin/finance?vendorId=vendor-a');await expect(page.getByText('Bağlantının Vendor kapsamı seçiminizle eşleşmiyor',{exact:true})).toBeVisible();await shot('admin-url-mismatch');expect(await page.evaluate(()=>localStorage.getItem('vendor-dashboard.current-vendor-id'))).toBe('vendor-b');await page.getByRole('button',{name:'Bağlantı kapsamını kaldır'}).click();await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: vendor-b');
  for(const next of ['multi','unknown','empty','error']){
    mode=next;await page.getByRole('button',{name:'Yenile',exact:true}).click();
    if(next==='multi')await expect(page.getByRole('region',{name:'USD finansal konum'})).toBeVisible();
    if(next==='unknown')await expect(page.locator('.op-kpi').filter({hasText:'Kanıtlanmış hazırlanmış tutar'}).getByText('Bilinmiyor',{exact:true})).toBeVisible();
    if(next==='empty')await expect(page.getByText('Doğrulanmış güncel konum kaydı yok.',{exact:true}).first()).toBeVisible();
    if(next==='error')await expect(page.getByText('Finansal konum yüklenemedi',{exact:true})).toBeVisible();await shot('admin-'+next);
  }
  mode='loading';gate=new Promise<void>(r=>release=r);await page.reload();await expect(page.getByText('Finansal konum yükleniyor',{exact:true})).toBeVisible();await shot('admin-loading');mode='normal';release();await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toBeVisible();await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await shot('admin-narrow');
  const positions=requests.filter(r=>r.path.startsWith('/api/admin/finance/position'));expect(positions.every(r=>r.vendorHeader===null&&['vendor-a','vendor-b'].includes(new URL(r.path,'http://127.0.0.1').searchParams.get('vendorId')??''))).toBe(true);expect(positions.every(r=>[...new URL(r.path,'http://127.0.0.1').searchParams.keys()].every(k=>k==='vendorId'))).toBe(true);expect(errors).toEqual([]);
  if(evidence)writeFileSync(`${evidence}/admin-network.json`,JSON.stringify({requests,pageErrors:errors,fixtureMode:'Synthetic HTTP fixtures through real frontend transport; no database financial proof'},null,2));
});
test('WP2 actual Vendor Overview has own scope Transactions navigation and no Admin entry',async({page,baseURL},info)=>{
  const requests:Array<{path:string;vendorHeader:string|null}>=[];await page.route(new URL(baseURL!).origin+'/api/**',async route=>{
    const u=new URL(route.request().url());requests.push({path:u.pathname+u.search,vendorHeader:route.request().headers()['x-vendor-id']??null});if(route.request().method()!=='GET')throw Error('Unexpected mutation');
    const body=u.pathname==='/api/auth/me'?{user:{id:'synthetic-vendor',email:'synthetic-vendor@example.test',name:'Vendor A User',role:'vendor',status:'active',vendorAccess:[{vendorId:'vendor-a',vendorName:'Vendor A',status:'active'}]}}:u.pathname==='/api/finance/position'?position({audience:'VENDOR',vendorId:'vendor-a'},'normal'):null;
    return route.fulfill({status:body?200:404,contentType:'application/json',body:JSON.stringify(body??{message:'Unexpected local test API'})});
  });await page.goto('/finance');await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toBeVisible();await expect(page.getByRole('tab',{name:'Transactions'})).toBeVisible();await expect(page.getByRole('link',{name:'Finance Overview',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Tüm Vendorlar'})).toHaveCount(0);await expect(page.getByRole('link',{name:'Banka bilgilerim ve profilim'})).toBeVisible();
  await page.screenshot({path:evidence?`${evidence}/vendor-overview.png`:info.outputPath('vendor-overview.png'),fullPage:true});await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.screenshot({path:evidence?`${evidence}/vendor-narrow.png`:info.outputPath('vendor-narrow.png'),fullPage:true});
  expect(requests.filter(r=>r.path==='/api/finance/position').every(r=>r.vendorHeader==='vendor-a')).toBe(true);expect(requests.some(r=>/finance\/(dashboard|summary)/.test(r.path))).toBe(false);if(evidence)writeFileSync(`${evidence}/vendor-network.json`,JSON.stringify({requests},null,2));
});

test('Correction01 unverified stored Vendor and actual cross-tab invalidation cannot expose balances',async({page,context,baseURL},info)=>{
  let release!:()=>void,reached!:()=>void;const gate=new Promise<void>(r=>release=r),statusReached=new Promise<void>(r=>reached=r);let pending=true;const calls:string[]=[];
  await page.addInitScript(()=>{localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({email:'synthetic-admin@example.test',name:'Synthetic Admin',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-a');});
  await page.route(new URL(baseURL!).origin+'/api/**',async route=>{
    const u=new URL(route.request().url());let body:unknown;
    if(u.pathname==='/api/auth/me')body={user:{id:'synthetic-admin',email:'synthetic-admin@example.test',name:'Synthetic Admin',role:'admin',status:'active',vendorAccess:[]}};
    else if(u.pathname==='/api/admin/vendors')body={vendors:[{vendorId:'vendor-a',vendorName:'Vendor A',statusLabel:'Active'},{vendorId:'vendor-b',vendorName:'Vendor B',statusLabel:'Active'}],hasMore:false,nextCursor:null,generatedAt:'2026-12-12T00:00:00Z',filters:{search:null,status:'all',limit:50}};
    else if(/^\/api\/admin\/vendors\/vendor-[ab]\/status$/.test(u.pathname)){if(pending){reached();await gate;}const vendorId=u.pathname.includes('vendor-a')?'vendor-a':'vendor-b';body={vendorId,vendorName:vendorId==='vendor-a'?'Vendor A':'Vendor B',status:'active',restricted:false,restrictionReason:null,changedByUserId:null,changedByEmail:null,changedAt:null};}
    else if(u.pathname==='/api/admin/finance/position'){const id=u.searchParams.get('vendorId');if(!id)throw Error('Global request forbidden');calls.push(id);body=positionFixture({audience:'ADMIN',vendorId:id});}
    else return route.fulfill({status:404,contentType:'application/json',body:'{}'});
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  });
  await page.goto('/admin/finance');await statusReached;await expect(page.getByText('Doğrulanmış Vendor seçimi gerekli',{exact:true})).toBeVisible();expect(calls).toEqual([]);await page.screenshot({path:evidence?`${evidence}/admin-unverified.png`:info.outputPath('admin-unverified.png'),fullPage:true});pending=false;release();await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: vendor-a');
  const second=await context.newPage();await second.route('**/scope-signal',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local scope signal</title>'}));await second.goto('/scope-signal');const count=calls.length;
  await second.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-vendor-id'));await expect(page.getByText('Doğrulanmış Vendor seçimi gerekli',{exact:true})).toBeVisible();await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toHaveCount(0);expect(calls.length).toBe(count);await page.screenshot({path:evidence?`${evidence}/admin-cross-tab-cleared.png`:info.outputPath('admin-cross-tab-cleared.png'),fullPage:true});
  await second.evaluate(()=>localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-b'));await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: vendor-b');expect(calls.at(-1)).toBe('vendor-b');await second.close();
  if(evidence)writeFileSync(`${evidence}/cross-tab-network.json`,JSON.stringify({calls,blockedBeforeVerification:true,actualSecondBrowserPage:true},null,2));
});

// Contract-compatible HTTP fixtures only: no backend financial writer is invoked.
test('Correction02 selected schedule working requests confirmations and separate system inspection', async ({page,baseURL},info) => {
  type DryRun = import('../../src/lib/api/contracts').SettlementScheduleDryRunResponse;
  const requests: Array<{method: string; path: string; body: unknown}> = [];
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  let mode = 'normal'; let release!: () => void; let gate: Promise<void> | null = null;
  let postRelease!: () => void; let postGate: Promise<void> | null = null;
  const dryRun = (vendorId: string, runDate: string): DryRun => ({
    ok: true, writesPerformed: false, runDate, periodEnd: `${runDate}T23:59:59.999Z`,
    scheduledDraftCreationAllowed: true, scheduledDraftAvailableAt: '2026-06-25T00:00:00.000Z',
    summary: { vendorsChecked: 1, dueVendors: 1, autoDraftEligibleVendors: 1, totalEligibleLineCount: 2, totalNetPayableMinor: 40000 },
    vendors: mode === 'empty' ? [] : [{ vendorId, vendorName: vendorId === 'vendor-a' ? 'Vendor A' : 'Vendor B',
      due: true, dueReason: 'Weekly run is due.', state: 'READY', scheduledCycleKey: `scheduled-settlement:${vendorId}:${runDate}`,
      existingSettlementApprovalId: null, existingSettlementApprovalStatus: null,
      schedule: { settlementDelayDays: 21, settlementFrequencyType: 'WEEKLY', weeklySettlementDay: 'WEDNESDAY',
        autoSettlementDraftEnabled: true, autoSettlementApproveEnabled: false, autoSettlementInvoiceEnabled: false },
      eligibleLineCount: 2, excludedActiveApprovalRowCount: 0, netPayableMinor: 40000,
      pendingRefundAdjustmentCount: 0, pendingRefundAdjustmentTotalMinor: 0, netAfterPendingRefundAdjustmentsMinor: 40000,
      canCreateDraft: true, blockedReason: null, warnings: [] }], notes: ['Synthetic selected-Vendor preview; no financial database execution.'],
  });
  await page.route(new URL(baseURL!).origin+'/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), body = req.postDataJSON();
    requests.push({ method: req.method(), path: url.pathname+url.search, body });
    let data: unknown;
    if (url.pathname === '/api/auth/me') data = { user: { id: 'synthetic-admin', email: 'synthetic-admin@example.test', name: 'Synthetic Admin', role: 'admin', status: 'active', vendorAccess: [] }, csrfToken: 'synthetic-local-only' };
    else if (url.pathname === '/api/auth/csrf') data = { csrfToken: 'synthetic-local-only' };
    else if (url.pathname === '/api/admin/vendors') data = { vendors: [{ vendorId: 'vendor-a', vendorName: 'Vendor A', statusLabel: 'Active' }, { vendorId: 'vendor-b', vendorName: 'Vendor B', statusLabel: 'Active' }], hasMore: false, nextCursor: null, generatedAt: '2026-12-12T00:00:00Z', filters: { search: null, status: 'all', limit: 50 } };
    else if (/^\/api\/admin\/vendors\/vendor-[ab]\/status$/.test(url.pathname)) { const vendorId = url.pathname.includes('vendor-a') ? 'vendor-a' : 'vendor-b'; data = { vendorId, vendorName: vendorId === 'vendor-a' ? 'Vendor A' : 'Vendor B', status: 'active', restricted: false, restrictionReason: null, changedByUserId: null, changedByEmail: null, changedAt: null }; }
    else if (url.pathname === '/api/admin/finance/position') { const vendorId = url.searchParams.get('vendorId'); if (!vendorId) throw Error('Global position prohibited'); data = position({audience:'ADMIN',vendorId}, 'normal'); }
    else if (url.pathname === '/api/admin/finance/settlement-schedules/auto-draft-job-status') data = {
      ok: true, writesPerformed: false, enabled: false, dryRun: true, mode: 'DRY_RUN',
      lastRun: { id: 'synthetic-system-job', runDate: '2026-06-17', status: 'FAILED', writesPerformed: false, createdDraftCount: 0, skippedCount: 0, blockedCount: 0, startedAt: '2026-06-17T01:00:00Z', finishedAt: '2026-06-17T01:00:02Z' },
      evidence: { runDate: '2026-06-17', recordsTruncated: false, createdClaimsAvailable: false, jobOutcomeMetadataComplete: true, jobOutcomesTruncated: false, jobError: 'Synthetic system-level failure; no Vendor attribution', jobVendorOutcomes: [], settlements: [{ id: 'foreign-exact-settlement', vendorId: 'vendor-other', status: 'CANCELLED', scheduledCycleKey: null, cycleAligned: false, jobProvenance: 'UNKNOWN', lineCount: 0, sourceLines: [], sourceLinesTruncated: false }], jobCreatedClaims: [], notes: ['Existing global evidence, not selected working results.'] }, notes: [] };
    else if (url.pathname === '/api/admin/finance/settlement-schedules/dry-run') {
      const vendorId = url.searchParams.get('vendorId'), date = url.searchParams.get('runDate'); if (!vendorId || !date) throw Error('Unscoped schedule preview prohibited');
      const requestMode = mode, result = dryRun(vendorId,date); if (requestMode === 'loading' && gate) await gate;
      if (requestMode === 'error') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({message: 'Synthetic schedule unavailable'}) }); data = result;
    } else if (url.pathname === '/api/admin/finance/settlement-schedules/create-drafts') {
      if (req.method() !== 'POST' || !body.vendorId || body.confirmAutoSettlementDrafts !== true) throw Error('Invalid scoped fixture mutation');
      if (postGate) await postGate;
      data = { ok: true, writesPerformed: true, runDate: body.runDate, periodEnd: `${body.runDate}T23:59:59.999Z`, summary: { vendorsChecked: 1, dueVendors: 1, created: 1, skipped: 0, failed: 0 }, createdDrafts: [{ vendorId: body.vendorId, settlementApprovalId: 'synthetic-draft-'+body.vendorId, status: 'draft', lineCount: 2, netPayableMinor: 40000 }], skipped: [], failed: [], dryRun: dryRun(body.vendorId,body.runDate) };
    } else { if (req.method() !== 'GET') throw Error('Unexpected mutation '+url.pathname); return route.fulfill({status:404,contentType:'application/json',body:'{"message":"Unexpected local test API"}'}); }
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  const shot = async (name:string) => page.screenshot({path:evidence?`${evidence}/${name}.png`:info.outputPath(name+'.png'),fullPage:true});
  const choose = async (name:string) => { await page.getByRole('button',{name:/Select vendor:/}).click(); await page.getByRole('option',{name:new RegExp(name)}).click(); };
  const working = page.getByRole('region',{name:'Selected Vendor scheduled working area'});
  const system = page.getByRole('region',{name:'System-wide scheduled job inspection'});
  const creations = () => requests.filter(r => r.method === 'POST');
  const preview = () => working.getByRole('button',{name:'Preview Schedule',exact:true}).first();
  const open = async () => { await working.getByRole('button',{name:'Create Scheduled Drafts',exact:true}).first().click(); await page.getByRole('checkbox',{name:/I understand/}).check(); };
  await page.goto('/admin/finance/settlement-schedules');
  await expect(page.getByText('Verified Vendor selection required',{exact:true})).toBeVisible();
  await expect(system).toContainText('Synthetic system-level failure; no Vendor attribution');
  expect(requests.filter(r=>r.path.includes('/dry-run'))).toHaveLength(0); expect(creations()).toHaveLength(0); await shot('schedules-no-selection-system');
  await choose('Vendor A'); await expect(working).toContainText('Vendor A'); await expect(preview()).toBeEnabled(); await expect(working).toContainText('TRY 400.00'); await shot('schedules-vendor-a');
  await page.getByRole('navigation',{name:'Admin tools'}).getByRole('link',{name:'Finance Overview',exact:true}).click();
  await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: vendor-a');
  await page.getByRole('navigation',{name:'Admin tools'}).getByRole('link',{name:'Scheduled Settlements',exact:true}).click(); await expect(working).toContainText('Vendor A'); await expect(preview()).toBeEnabled();
  await page.reload(); await expect(working).toContainText('Vendor A'); await expect(preview()).toBeEnabled(); await shot('schedules-reload');
  await open(); await expect(page.getByRole('dialog')).toContainText('only for Vendor A'); await shot('schedules-confirm-a');
  await choose('Vendor B'); await expect(working).toContainText('Vendor B'); await expect(preview()).toBeEnabled(); await expect(page.getByRole('dialog')).toHaveCount(0); expect(creations()).toHaveLength(0); await shot('schedules-confirm-invalidated-b');
  await open(); await page.getByRole('button',{name:'Create drafts',exact:true}).click(); await expect(working).toContainText('Scheduled settlement drafts created.');
  expect(creations()).toHaveLength(1); expect(creations()[0].body).toMatchObject({vendorId:'vendor-b',confirmAutoSettlementDrafts:true}); await shot('schedules-created-b');
  // Already-submitted A request keeps its original owner; its response cannot become B's result.
  await choose('Vendor A'); await expect(preview()).toBeEnabled(); postGate = new Promise<void>(r=>postRelease=r); await open(); await page.getByRole('button',{name:'Create drafts',exact:true}).click();
  await expect.poll(()=>creations().length).toBe(2); await choose('Vendor B'); await expect(preview()).toBeEnabled(); postRelease(); postGate=null;
  await expect(working.getByText('Scheduled settlement drafts created.',{exact:true})).toHaveCount(0); expect(creations()).toHaveLength(2);
  mode='loading'; gate = new Promise<void>(r=>release=r); await preview().click(); await expect(working.getByRole('button',{name:'Previewing...',exact:true})).toBeDisabled(); await shot('schedules-loading');
  await choose('Vendor A'); mode='normal'; release(); gate=null;
  // The A request made while loading is also released; B's old preview must stay excluded.
  await expect(preview()).toBeEnabled(); await expect(working).toContainText('Vendor A'); await expect(working).not.toContainText('Vendor B');
  mode='error'; await preview().click(); await expect(working).toContainText('Synthetic schedule unavailable'); await shot('schedules-error');
  mode='empty'; await working.getByRole('button',{name:'Retry',exact:true}).click(); await expect(working).toContainText('Nothing requires settlement preparation today.'); await shot('schedules-empty');
  mode='normal'; await preview().click(); await expect(preview()).toBeEnabled(); await page.setViewportSize({width:390,height:844}); expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true); await shot('schedules-narrow');
  await expect(system).toContainText('vendor-other'); await expect(system.getByRole('link',{name:'Open Settlement'})).toHaveAttribute('href','/admin/finance/settlement-approvals?approvalId=foreign-exact-settlement');
  await expect(page.getByRole('button',{name:'Run Auto Draft Job'})).toHaveCount(0); await expect(page.getByPlaceholder('Optional vendor id')).toHaveCount(0);
  expect(requests.filter(r=>r.path.includes('/dry-run')).every(r=>new URL('http://local'+r.path).searchParams.has('vendorId'))).toBe(true);
  expect(creations().map(r=>(r.body as {vendorId:string}).vendorId)).toEqual(['vendor-b','vendor-a']); expect(errors).toEqual([]);
  if(evidence)writeFileSync(`${evidence}/schedules-network.json`,JSON.stringify({requests,errors,fixtureOnly:true},null,2));
});

test('Correction02 stored unverified Vendor and real cross-tab invalidation block working requests', async ({page,context,baseURL},info) => {
  let release!: () => void, reached!: () => void;
  const gate = new Promise<void>(r=>release=r), statusReached = new Promise<void>(r=>reached=r);
  let pending = true; const previews: string[] = [];
  await page.addInitScript(()=>{
    localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({email:'synthetic-admin@example.test',name:'Synthetic Admin',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));
    localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-a');
  });
  await page.route(new URL(baseURL!).origin+'/api/**', async route => {
    const request = route.request(), url = new URL(request.url()); if(request.method()!=='GET')throw Error('No mutation permitted in verification fixture');
    let body: unknown;
    if(url.pathname==='/api/auth/me')body={user:{id:'synthetic-admin',email:'synthetic-admin@example.test',name:'Synthetic Admin',role:'admin',status:'active',vendorAccess:[]}};
    else if(url.pathname==='/api/admin/vendors')body={vendors:[{vendorId:'vendor-a',vendorName:'Vendor A',statusLabel:'Active'},{vendorId:'vendor-b',vendorName:'Vendor B',statusLabel:'Active'}],hasMore:false,nextCursor:null,generatedAt:'2026-12-12T00:00:00Z',filters:{search:null,status:'all',limit:50}};
    else if(/^\/api\/admin\/vendors\/vendor-[ab]\/status$/.test(url.pathname)){
      if(pending){reached();await gate;}const vendorId=url.pathname.includes('vendor-a')?'vendor-a':'vendor-b';
      body={vendorId,vendorName:vendorId==='vendor-a'?'Vendor A':'Vendor B',status:'active',restricted:false,restrictionReason:null,changedByUserId:null,changedByEmail:null,changedAt:null};
    }else if(url.pathname==='/api/admin/finance/settlement-schedules/auto-draft-job-status')body={ok:true,writesPerformed:false,enabled:false,dryRun:true,mode:'DRY_RUN',lastRun:null,notes:[]};
    else if(url.pathname==='/api/admin/finance/settlement-schedules/dry-run'){
      const id=url.searchParams.get('vendorId'), date=url.searchParams.get('runDate');if(!id||!date)throw Error('Unscoped request');previews.push(id);
      body={ok:true,writesPerformed:false,runDate:date,periodEnd:`${date}T23:59:59.999Z`,scheduledDraftCreationAllowed:false,scheduledDraftAvailableAt:'2026-12-13T00:00:00Z',summary:{vendorsChecked:0,dueVendors:0,autoDraftEligibleVendors:0,totalEligibleLineCount:0,totalNetPayableMinor:0},vendors:[],notes:[]};
    }else return route.fulfill({status:404,contentType:'application/json',body:'{}'});
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  });
  const shot=async(name:string)=>page.screenshot({path:evidence?`${evidence}/${name}.png`:info.outputPath(name+'.png'),fullPage:true});
  await page.goto('/admin/finance/settlement-schedules');await statusReached;
  await expect(page.getByText('Verified Vendor selection required',{exact:true})).toBeVisible();expect(previews).toEqual([]);await shot('schedules-stored-unverified');
  pending=false;release();await expect(page.getByRole('region',{name:'Selected Vendor scheduled working area'})).toContainText('Vendor A');
  await expect.poll(()=>previews.length).toBeGreaterThan(0);expect(previews.every(id=>id==='vendor-a')).toBe(true);
  const other=await context.newPage();await other.route('**/scope-signal',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local scope signal</title>'}));await other.goto('/scope-signal');
  const count=previews.length;await other.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-vendor-id'));
  await expect(page.getByText('Verified Vendor selection required',{exact:true})).toBeVisible();
  await expect(page.getByRole('region',{name:'Selected Vendor scheduled working area'})).toHaveCount(0);expect(previews.length).toBe(count);
  await expect(page.getByRole('region',{name:'System-wide scheduled job inspection'})).toBeVisible();await shot('schedules-cross-tab-cleared');
  await other.evaluate(()=>localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-b'));
  await expect(page.getByRole('region',{name:'Selected Vendor scheduled working area'})).toContainText('Vendor B');await expect.poll(()=>previews.at(-1)).toBe('vendor-b');await shot('schedules-cross-tab-b');await other.close();
  if(evidence)writeFileSync(`${evidence}/schedules-verification-network.json`,JSON.stringify({previews,blockedBeforeVerification:true,actualSecondBrowserPage:true},null,2));
});

// Correction03 fixtures exercise actual frontend transport only, never database writers.
async function installRefundFixtures(page: import('@playwright/test').Page, baseURL: string) {
  type Adjustment = import('../../src/features/finance/refundAdjustmentsApi').RefundAdjustmentRecord;
  type Review = import('../../src/features/finance/refundAdjustmentsApi').TerminalRefundReviewDetail;
  type Legacy = import('../../src/features/finance/refundAdjustmentsApi').LegacyRefundReviewDetail;
  type Preview = import('../../src/features/finance/refundAdjustmentsApi').AdminFinancialCorrectionPreview;
  const requests: Array<{method:string;path:string;body:unknown;vendorHeader:string|null}> = [];
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const state={mode:'normal',verificationGate:null as Promise<void>|null,statusReached:()=>{},delay:null as {vendorId:string;phase:'list'|'detail'|'preview';gate:Promise<void>}|null,postGate:null as Promise<void>|null,
    legacyStatus:'ACTIVE' as Legacy['status'],legacyOutcome:null as Legacy['resolutionOutcome'],legacyTick:0,applied:new Map<string,import('../../src/features/finance/refundAdjustmentsApi').PaidFinancialCorrectionApplication>()};
  const stamp=()=>`2026-07-04T00:00:0${state.legacyTick}Z`;
  const legacy=(vendorId:string|null):Legacy=>({id:vendorId?'legacy-'+vendorId:'legacy-null',status:vendorId?'ACTIVE':state.legacyStatus,resolutionOutcome:vendorId?null:state.legacyOutcome,
    attribution:'ambiguous',sourceShopifyOrderId:vendorId?'order-'+vendorId:null,sourceShopifyRefundId:vendorId?'refund-'+vendorId:null,vendorAllocationId:vendorId?'allocation-'+vendorId:null,
    observedVendorId:vendorId,vendorName:vendorId,firstObservedAt:'2026-07-03T00:00:00Z',lastObservedAt:'2026-07-04T00:00:00Z',occurrenceCount:1,createdAt:'2026-07-03T00:00:00Z',updatedAt:vendorId?'2026-07-04T00:00:00Z':stamp(),
    sources:[{id:'source-legacy',artifactType:'refund_ledger',artifactId:'ledger-legacy',observedAt:'2026-07-03T00:00:00Z',sourceState:'PENDING',recordedAmount:'30.00',recordedAmountMinor:null,currency:'TRY',voidedAt:null,supersededByLedgerId:null}],
    events:[{id:'legacy-detected',eventType:'DETECTED',actorUserId:null,actorName:null,note:null,resolutionOutcome:null,createdAt:'2026-07-03T00:00:00Z'}]});
  const review=(id:string):Review=>({type:'terminal_conflict',id:'review-'+id,status:'RESOLVED',resolutionOutcome:'CORRECTION_REQUIRED',sourceShopifyRefundId:'refund-'+id,sourceShopifyOrderId:'order-'+id,
    vendorAllocationId:'allocation-'+id,economicVendorId:id,vendorName:id,terminalRefundFinanceLedgerEntryId:'refund-ledger-'+id,storedEvidenceSnapshotId:'snapshot-'+id,conflictCategory:'refund_evidence_hash_mismatch',storedEvidenceHash:'accepted',incomingEvidenceHash:'incoming',occurrenceCount:2,
    firstObservedAt:'2026-07-01T00:00:00Z',lastObservedAt:'2026-07-02T00:00:00Z',createdAt:'2026-07-01T00:00:00Z',updatedAt:'2026-07-02T00:00:00Z',acceptedRecordedAmount:'100.00',acceptedRecordedCurrency:'TRY',evidenceVersion:'v1',normalizationVersion:'n1',conflictSummary:{changed:['amount']},events:[]});
  const preview=(id:string):Preview=>({previewFingerprint:'fp-'+id,reviewId:'review-'+id,sourceShopifyRefundId:'refund-'+id,sourceShopifyOrderId:'order-'+id,vendorAllocationId:'allocation-'+id,vendorId:id,
    historicalSaleFinanceLedgerEntryId:'sale-'+id,acceptedRefundFinanceLedgerEntryId:'refund-ledger-'+id,currency:'TRY',acceptedEvidence:{id:'snapshot-'+id,hash:'accepted',version:1,normalizationVersion:1},incomingEvidence:{id:'incoming-'+id,hash:'incoming',version:1,normalizationVersion:1},commissionPercent:'10',commissionVatPercent:'20',
    accepted:{refundAmountMinor:10000,commissionReversalMinor:1000,commissionVatReversalMinor:200,vendorPayableReversalMinor:8800},corrected:{refundAmountMinor:12000,commissionReversalMinor:1200,commissionVatReversalMinor:240,vendorPayableReversalMinor:10560},difference:{refundAmountMinor:2000,commissionReversalMinor:200,commissionVatReversalMinor:40,vendorPayableReversalMinor:1760},economicDirection:'VENDOR_DEDUCTION'});
  const adjustment=(id:string):Adjustment=>({id:'adjustment-'+id,refundRecordId:'record-'+id,refundFinanceLedgerEntryId:'refund-ledger-'+id,vendorId:id,originalOrderId:'order-'+id,originalSettlementApprovalId:'settlement-'+id,originalSettlementApprovalLineId:'line-'+id,originalSettlementCommissionInvoiceId:null,
    status:'pending',amountMinor:42500,originalAmountMinor:42500,appliedAmountMinor:0,remainingAmountMinor:42500,currencyCode:'TRY',reason:'Existing refund review requirement',createdAt:'2026-07-01T00:00:00Z',updatedAt:'2026-07-02T00:00:00Z',appliedSettlementApprovalId:null,appliedSettlementApprovalLineId:null,blockedReason:null,createdBy:'synthetic-admin',applications:[],events:[],references:{orderLabel:'Order '+id,refundLabel:'Refund '+id,originalSettlementLabel:'Settlement '+id,originalCommissionInvoiceLabel:null}});
  await page.route(new URL(baseURL).origin+'/api/**',async route=>{
    const req=route.request(),u=new URL(req.url()),body=req.postDataJSON();requests.push({method:req.method(),path:u.pathname+u.search,body,vendorHeader:req.headers()['x-vendor-id']??null});let data:unknown;
    if(u.pathname==='/api/auth/me')data={user:{id:'synthetic-admin',email:'synthetic-admin@example.test',name:'Synthetic Admin',role:'admin',status:'active',vendorAccess:[]},csrfToken:'synthetic-local-only'};
    else if(u.pathname==='/api/auth/csrf')data={csrfToken:'synthetic-local-only'};
    else if(u.pathname==='/api/finance/obligations'){const v=req.headers()['x-vendor-id'];if(!v)throw Error('Missing source scope');const {financialSourceRegistryFixture}=await import('../support/finance-position-ui-fixtures');data=financialSourceRegistryFixture(v);}
    else if(u.pathname==='/api/admin/vendors')data={vendors:[{vendorId:'vendor-a',vendorName:'Vendor A',statusLabel:'Active'},{vendorId:'vendor-b',vendorName:'Vendor B',statusLabel:'Active'}],hasMore:false,nextCursor:null,generatedAt:'2026-12-12T00:00:00Z',filters:{search:null,status:'all',limit:50}};
    else if(/^\/api\/admin\/vendors\/vendor-[ab]\/status$/.test(u.pathname)){
      if(state.verificationGate){state.statusReached();await state.verificationGate;}
      const vendorId=u.pathname.includes('vendor-a')?'vendor-a':'vendor-b';data={vendorId,vendorName:vendorId==='vendor-a'?'Vendor A':'Vendor B',status:'active',restricted:false,restrictionReason:null,changedByUserId:null,changedByEmail:null,changedAt:null};
    }else if(u.pathname==='/api/admin/finance/position'){
      const vendorId=u.searchParams.get('vendorId');if(!vendorId)throw Error('Global monetary position prohibited');data=position({audience:'ADMIN',vendorId},'normal');
    }else if(u.pathname==='/api/admin/finance/settlement-schedules/auto-draft-job-status')data={ok:true,writesPerformed:false,enabled:false,dryRun:true,mode:'DRY_RUN',lastRun:null,notes:[]};
    else if(u.pathname==='/api/admin/finance/settlement-schedules/dry-run'){
      if(!u.searchParams.get('vendorId'))throw Error('Unscoped Schedule request');const date=u.searchParams.get('runDate');data={ok:true,writesPerformed:false,runDate:date,periodEnd:`${date}T23:59:59.999Z`,scheduledDraftCreationAllowed:false,scheduledDraftAvailableAt:'2026-12-13T00:00:00Z',summary:{vendorsChecked:0,dueVendors:0,autoDraftEligibleVendors:0,totalEligibleLineCount:0,totalNetPayableMinor:0},vendors:[],notes:[]};
    }else if(u.pathname==='/api/admin/finance/refund-adjustments'){
      const id=u.searchParams.get('vendorId');if(!id)throw Error('Unscoped Adjustment request');const mode=state.mode;
      data={ok:true,writesPerformed:false,count:mode==='empty'?0:1,statuses:mode==='empty'?{}:{pending:1},records:mode==='empty'?[]:[adjustment(id)]};
      if(state.delay?.vendorId===id&&state.delay.phase==='list')await state.delay.gate;
      if(mode==='error')return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Synthetic Adjustment unavailable'})});
      if(u.searchParams.get('pagination')==='keyset')data=adjustmentHistoryFixture(id,(data as {records:any[]}).records,Object.fromEntries(u.searchParams),id==='vendor-a'?'Vendor A':'Vendor B');
    }else if(u.pathname.startsWith('/api/admin/finance/refund-adjustments/')){const id=u.pathname.split('/').pop()!,vendor=id.includes('vendor-b')?'vendor-b':'vendor-a';data={adjustment:adjustment(vendor)};
    }else if(u.pathname==='/api/admin/finance/refund-reviews'){
      const id=u.searchParams.get('vendorId'),empty=state.mode==='empty';
      const legacyRows=empty?[]:id?[legacy(id)]:[legacy(null),legacy('vendor-other')];
      data={ok:true,writesPerformed:false,terminalReviews:{error:null,count:id&&!empty?1:0,limit:Number(u.searchParams.get('terminalLimit')),offset:Number(u.searchParams.get('terminalOffset')),items:id&&!empty?[review(id)]:[]},legacyCandidates:{error:null,count:legacyRows.length,limit:Number(u.searchParams.get('legacyLimit')),offset:Number(u.searchParams.get('legacyOffset')),items:legacyRows}};
    }else if(u.pathname==='/api/admin/finance/legacy-refund-reviews/sync'){
      if(req.method()!=='POST'||!body.vendorId)throw Error('Unscoped Legacy Sync prohibited');data={ok:true,candidates:1,createdReviews:0,updatedReviews:1,createdSources:0,updatedSources:1};
    }else if(u.pathname.startsWith('/api/admin/finance/legacy-refund-reviews/')){
      if(req.headers()['x-vendor-id'])throw Error('Incidental Vendor must not own an exact Admin legacy review');
      const parts=u.pathname.split('/'),reviewId=parts[5],action=parts[6];const id=reviewId==='legacy-null'?null:reviewId.replace('legacy-','');
      if(req.method()==='POST'){
        if(reviewId!=='legacy-null'||!['acknowledge','resolve','reopen'].includes(action))throw Error('Only approved null-review lifecycle mutations permitted in inspection fixture');
        if(body.expectedStatus!==state.legacyStatus||body.expectedUpdatedAt!==stamp()||body.expectedOccurrenceCount!==1)throw Error('Existing freshness must be preserved');
        if(state.postGate)await state.postGate;
        state.legacyStatus=action==='acknowledge'?'ACKNOWLEDGED':action==='resolve'?'RESOLVED':'ACTIVE';state.legacyOutcome=action==='resolve'?body.resolutionOutcome:null;state.legacyTick++;
      }
      data={ok:true,review:legacy(id)};
    }else if(u.pathname.startsWith('/api/admin/finance/refund-reviews/')){
      const parts=u.pathname.split('/'),id=parts[5].replace('review-',''),operation=parts[6];
      if(!operation){data={ok:true,review:review(id)};if(state.delay?.vendorId===id&&state.delay.phase==='detail')await state.delay.gate;}
      else if(operation==='financial-correction-preview'){data={ok:true,writesPerformed:false,preview:preview(id)};if(state.delay?.vendorId===id&&state.delay.phase==='preview')await state.delay.gate;}
      else if(operation==='financial-correction-zero-net-acknowledgement')data={ok:true,writesPerformed:false,acknowledgement:null};
      else if(operation==='financial-correction-paid-debt'){
        if(req.method()==='POST'){
          if(body.previewFingerprint!=='fp-'+id||!body.reason)throw Error('Exact shown Correction fingerprint and reason required');
          state.applied.set(id,{id:'applied-'+id,reviewId:'review-'+id,status:'APPLIED',economicDirection:'VENDOR_DEDUCTION',authorizedDebtMinor:1760,currency:'TRY',authorizedByUserId:'synthetic-admin',reason:body.reason,authorizedAt:'2026-12-12T00:00:00Z',appliedAt:'2026-12-12T00:00:00Z',previewFingerprint:body.previewFingerprint,historicalPayoutBatchId:'paid-'+id,historicalPayoutPaidAt:'2026-07-01T00:00:00Z',vendorBalanceEventId:'debt-'+id});
        }
        data={ok:true,writesPerformed:false,application:state.applied.get(id)??null,eligible:!state.applied.has(id),reasonCode:null};
      }else data={ok:true,writesPerformed:false,application:null,eligible:false,reasonCode:'EXISTING_ROUTE_UNAVAILABLE',approvedSettlement:null,draftPayout:null,reviewPayout:null};
    }else{if(req.method()!=='GET')throw Error('Unexpected mutation '+u.pathname);return route.fulfill({status:404,contentType:'application/json',body:'{}'});}
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  return {state,requests,errors};
}

test('Correction03 selected work exact Correction and preserved existing legacy lifecycle inspection',async({page,baseURL},info)=>{
  const {state,requests,errors}=await installRefundFixtures(page,baseURL!);
  const shot=async(name:string)=>page.screenshot({path:evidence?`${evidence}/${name}.png`:info.outputPath(name+'.png'),fullPage:true});
  const choose=async(name:string)=>{await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:new RegExp(name)}).click();};
  const work=page.getByRole('region',{name:'Selected Vendor refund working area'}),global=page.getByRole('region',{name:'Existing global legacy inspection'});
  await page.goto('/admin/finance/refund-adjustments');await expect(page.getByText('Verified Vendor selection required',{exact:true})).toBeVisible();expect(requests.filter(r=>r.path.includes('/finance/refund'))).toHaveLength(0);await shot('refund-no-selection');
  await page.getByText('Existing legacy inspection (all Vendors)',{exact:true}).click();await expect(global.getByRole('button',{name:'Acknowledge',exact:true})).toBeVisible();await expect(global).toContainText('UNKNOWN refund');await shot('refund-existing-inspection-null');
  await global.getByRole('button',{name:'Acknowledge',exact:true}).click();await expect(global.getByRole('button',{name:'Resolve',exact:true})).toBeDisabled();
  await global.getByRole('region',{name:'Legacy refund finance review actions'}).getByRole('combobox',{name:'Resolution outcome',exact:true}).selectOption('INSUFFICIENT_EVIDENCE');
  await global.getByRole('button',{name:'Resolve',exact:true}).click();await expect(global.getByRole('button',{name:'Reopen',exact:true})).toBeVisible();await shot('refund-legacy-resolved-not-financial');
  await global.getByRole('button',{name:'Reopen',exact:true}).click();await expect(global.getByRole('button',{name:'Acknowledge',exact:true})).toBeVisible();
  await expect(global.getByRole('button',{name:'Sync legacy reviews'})).toHaveCount(0);await expect(global.getByRole('button',{name:/Apply Correction|backfill/i})).toHaveCount(0);
  await global.getByRole('button').filter({hasText:'vendor-other'}).click();await expect(global).toContainText('select that Vendor manually');await expect(global.getByRole('button',{name:'Acknowledge',exact:true})).toHaveCount(0);await shot('refund-inspection-known-manual-switch');
  await choose('Vendor A');await expect(work).toContainText('Vendor A');await expect(work.getByRole('region',{name:'Paid correction debt application'})).toBeVisible();await shot('refund-selected-a');
  await work.getByRole('button',{name:'Sync legacy reviews',exact:true}).click();await expect.poll(()=>requests.filter(r=>r.path.endsWith('/legacy-refund-reviews/sync')).length).toBe(1);
  expect(requests.find(r=>r.path.endsWith('/legacy-refund-reviews/sync'))!.body).toMatchObject({vendorId:'vendor-a'});
  await work.getByRole('textbox',{name:'Required Admin reason',exact:true}).fill('A exact evidence');await shot('refund-a-action-prepared');
  await choose('Vendor B');await expect(work).toContainText('Vendor B');await expect(work.getByRole('textbox',{name:'Required Admin reason',exact:true})).toHaveValue('');
  expect(requests.filter(r=>r.method==='POST'&&r.path.endsWith('/financial-correction-paid-debt'))).toHaveLength(0);
  await work.getByRole('textbox',{name:'Required Admin reason',exact:true}).fill('B exact evidence');await work.getByRole('button',{name:'Approve & Apply Correction',exact:true}).click();
  await expect(work).toContainText('Applied financial correction');await shot('refund-selected-b-applied');
  const correction=requests.filter(r=>r.method==='POST'&&r.path.endsWith('/financial-correction-paid-debt'));expect(correction).toHaveLength(1);expect(correction[0].path).toContain('/review-vendor-b/');expect(correction[0].body).toMatchObject({previewFingerprint:'fp-vendor-b',reason:'B exact evidence'});
  await page.getByRole('navigation',{name:'Admin tools'}).getByRole('link',{name:'Finance Overview',exact:true}).click();await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: vendor-b');
  await page.getByRole('navigation',{name:'Admin tools'}).getByRole('link',{name:'Scheduled Settlements',exact:true}).click();await expect(page.getByRole('region',{name:'Selected Vendor scheduled working area'})).toContainText('Vendor B');await expect(page.getByRole('region',{name:'System-wide scheduled job inspection'})).toBeVisible();
  await page.getByRole('navigation',{name:'Admin tools'}).getByRole('link',{name:'Refund Adjustments',exact:true}).click();await expect(work).toContainText('Vendor B');await page.reload();await expect(work).toContainText('Vendor B');await shot('refund-shared-navigation-reload');
  await expect(work).toContainText('Applied financial correction');await work.getByRole('button').filter({hasText:'refund-vendor-b'}).click();await expect(work.getByRole('complementary',{name:'Legacy refund finance review detail panel'})).toContainText('refund-vendor-b');await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await shot('refund-narrow');
  expect(requests.filter(r=>new URL('http://local'+r.path).pathname==='/api/admin/finance/refund-adjustments').every(r=>new URL('http://local'+r.path).searchParams.has('vendorId'))).toBe(true);expect(requests.filter(r=>new URL('http://local'+r.path).pathname.startsWith('/api/admin/finance/refund-adjustments/')).every(r=>['vendor-a','vendor-b'].includes(r.vendorHeader??''))).toBe(true);
  expect(requests.filter(r=>r.path.includes('/legacy-refund-reviews/')&&!r.path.endsWith('/sync')).every(r=>r.vendorHeader===null)).toBe(true);expect(errors).toEqual([]);
  if(evidence)writeFileSync(`${evidence}/refund-network.json`,JSON.stringify({requests,errors,fixtureOnly:true,nullRecordOperationalReachability:'UNKNOWN'},null,2));
});

test('Correction03 verification cross-tab delayed reads and loading error empty states',async({page,context,baseURL},info)=>{
  const {state,requests,errors}=await installRefundFixtures(page,baseURL!);let releaseStatus!:()=>void,reached!:()=>void;
  state.verificationGate=new Promise<void>(r=>releaseStatus=r);const reachedStatus=new Promise<void>(r=>reached=r);state.statusReached=reached;
  await page.addInitScript(()=>{localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({email:'synthetic-admin@example.test',name:'Synthetic Admin',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-a');});
  const shot=async(name:string)=>page.screenshot({path:evidence?`${evidence}/${name}.png`:info.outputPath(name+'.png'),fullPage:true});
  const choose=async(name:string)=>{await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:new RegExp(name)}).click();};
  const work=page.getByRole('region',{name:'Selected Vendor refund working area'});
  await page.goto('/admin/finance/refund-adjustments');await reachedStatus;await expect(page.getByText('Verified Vendor selection required',{exact:true})).toBeVisible();expect(requests.filter(r=>r.path.includes('/finance/refund'))).toHaveLength(0);await shot('refund-stored-unverified');
  state.verificationGate=null;releaseStatus();await expect(work).toContainText('Order vendor-a');await expect(work.getByRole('textbox',{name:'Required Admin reason',exact:true})).toBeVisible();
  const other=await context.newPage();await other.route('**/scope-signal',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local scope signal</title>'}));await other.goto('/scope-signal');
  const count=requests.filter(r=>r.path.includes('/finance/refund')).length;await other.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-vendor-id'));await expect(work).toHaveCount(0);await expect(page.getByText('Verified Vendor selection required',{exact:true})).toBeVisible();expect(requests.filter(r=>r.path.includes('/finance/refund')).length).toBe(count);await shot('refund-cross-tab-cleared');
  await other.evaluate(()=>localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-b'));await expect(work).toContainText('Order vendor-b');await expect(work.getByRole('textbox',{name:'Required Admin reason',exact:true})).toBeVisible();await other.close();
  for(const phase of ['list','detail','preview'] as const){
    let release!:()=>void;state.delay={vendorId:'vendor-a',phase,gate:new Promise<void>(r=>release=r)};
    await choose('Vendor A');
    if(phase==='list')await expect(work.getByText('Loading refund adjustments...',{exact:true})).toBeVisible();
    await shot('refund-delayed-'+phase);await choose('Vendor B');await expect(work.getByRole('textbox',{name:'Required Admin reason',exact:true})).toBeVisible();state.delay=null;release();await expect(work).toContainText('Order vendor-b');await expect(work).not.toContainText('Order vendor-a');
  }
  state.mode='error';await choose('Vendor A');await expect(work).toContainText('Synthetic Adjustment unavailable');await shot('refund-error');
  state.mode='empty';await choose('Vendor B');await expect(work).toContainText('No refund adjustments');await shot('refund-empty');
  expect(requests.filter(r=>r.method==='POST')).toHaveLength(0);expect(errors).toEqual([]);
  if(evidence)writeFileSync(`${evidence}/refund-verification-network.json`,JSON.stringify({requests,errors,actualSecondBrowserPage:true,fixtureOnly:true},null,2));
});

async function installPaymentFixtures(page:import('@playwright/test').Page,baseURL:string){
  const shared=await installRefundFixtures(page,baseURL);
  const {paymentSelectionFixture}=await import('../support/finance-position-ui-fixtures');
  await page.route(new URL(baseURL).origin+'/api/finance/settlements**',async route=>{
    const v=route.request().headers()['x-vendor-id'];
    if(!v)throw Error('Missing selected Vendor');
    const {detail,registry}=paymentSelectionFixture(v);
    return route.fulfill({json:new URL(route.request().url()).pathname.endsWith('/settlements')?registry:detail});
  });
  const requests:Array<{path:string;method:string;body:unknown;vendorHeader:string|null}>=[];
  const state={mode:'normal',prepared:new Set<string>(),cancelled:new Set<string>(),paid:new Set<string>(),resolved:new Set<string>(),delay:null as null|{phase:'readiness'|'batches';vendorId:string;gate:Promise<void>}};
  type Batch=import('../../src/features/finance/paymentPreparationApi').PayoutBatch;
  const batch=(v:string,kind='draft'):Batch=>({id:kind+'-'+v,vendorId:v,status:state.cancelled.has(kind+'-'+v)?'cancelled':state.paid.has(kind+'-'+v)?'paid':kind==='review'?'review':'draft',grossAmount:'400.00',commissionAmount:'0.00',commissionVatAmount:'0.00',shippingDeductionAmount:'0.00',refundAmount:'0.00',payableBeforeDebtOffset:'400.00',outstandingDebtAmount:'0.00',debtOffsetAmount:'0.00',netAmount:'400.00',remainingDebtAmount:'0.00',currency:'TRY',createdByUserId:'synthetic-admin',paidAt:null,paidByUserId:null,paymentReference:null,internalNote:null,createdAt:'2026-07-01T09:00:00Z',updatedAt:'2026-07-01T10:00:00Z',lineCount:1});
  const failure=(v:string)=>({id:'failure-'+v,historicalVendorId:v,occurredAt:'2026-07-01T10:00:00Z',classification:'TRANSACTION_CONFLICT_RETRY_EXHAUSTED',correlationReference:'synthetic-local',recoveryGuidance:'Refresh the Vendor financial information before trying again.',status:state.resolved.has(v)?'RESOLVED':'OPEN',events:state.resolved.has(v)?[{fromStatus:'OPEN',toStatus:'RESOLVED',actorId:'synthetic-admin',reason:'Existing investigation completed',resolvedAt:'2026-07-02T10:00:00Z'}]:[]});
  await page.route(new URL(baseURL).origin+'/api/**',async route=>{
    const req=route.request(),u=new URL(req.url()),p=u.pathname,body=req.postDataJSON(),v=u.searchParams.get('vendorId')??req.headers()['x-vendor-id'];
    if(!(p==='/api/finance'||p.startsWith('/api/admin/payout-')||p.includes('/r1-payout-')))return route.fallback();
    requests.push({path:p+u.search,method:req.method(),body,vendorHeader:req.headers()['x-vendor-id']??null});let data:unknown;
    if(req.method()==='GET'){
      if(p==='/api/admin/finance/r1-payout-status')data={enabled:true};
      else if(p.includes('/r1-payout-obligations/'))data={vendorId:p.split('/').at(-1),currency:'TRY',status:'UNKNOWN',outstandingRefundAmount:null,outstandingDebtAmount:null,reservedRefundAmount:null,reservedDebtAmount:null,availableAfterReservationsRefundAmount:null,availableAfterReservationsDebtAmount:null,reasons:['Synthetic unavailable evidence'],writesPerformed:false};
      else if(p==='/api/finance'||p==='/api/admin/payout-batches'){
        if(!v)throw Error('Unscoped payment working read');const phase=p==='/api/finance'?'readiness':'batches';if(state.delay?.vendorId===v&&(state.delay.phase===phase||u.searchParams.get('pagination')==='keyset'))await state.delay.gate;
        if(state.mode==='error')return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Synthetic payment unavailable'})});
        data=p==='/api/admin/payout-batches'?(state.mode==='empty'?[]:[batch(v),batch(v,'review')]):{summary:{grossSales:'400.00',refunds:'0.00',netRevenue:'400.00',platformFee:'0.00',payoutEstimate:'400.00',payoutStatus:'ready'},payoutBatchSummary:{eligibleRowCount:state.mode==='empty'?0:1,eligibleNetAmount:'400.00',blockedRowCount:0,latestBatch:state.prepared.has(v)?batch(v):null},records:[]};
        if(p==='/api/admin/payout-batches'&&u.searchParams.get('pagination')==='keyset'){const ready={summary:{grossSales:'400.00',refunds:'0.00',netRevenue:'400.00',platformFee:'0.00',payoutEstimate:'400.00',payoutStatus:'ready'},payoutBatchSummary:{eligibleRowCount:state.mode==='empty'?0:1,eligibleNetAmount:'400.00',blockedRowCount:0,latestBatch:state.prepared.has(v)?batch(v):null},records:[]};data=paymentHistoryFixture(v,data as Batch[],ready as any,Object.fromEntries(u.searchParams),v==='vendor-a'?'Vendor A':'Vendor B');}
      }else if(p.startsWith('/api/admin/payout-batches/')){const id=p.split('/').pop()!,vendor=id.includes('vendor-b')?'vendor-b':'vendor-a';data=batch(vendor,id.startsWith('review-')?'review':'draft');}
      else if(p==='/api/admin/payout-preparation-failures')data={items:[failure(u.searchParams.get('vendorId')??(u.searchParams.has('cursor')?'vendor-b':'vendor-a'))],nextCursor:u.searchParams.has('cursor')?null:'fixture-next'};
      else if(p.startsWith('/api/admin/payout-preparation-failures/'))data=failure(p.split('/').at(-1)!.replace('failure-',''));
      else return route.fallback();
    }else{
      if(p==='/api/admin/payout-batches/prepare'){if(!body.vendorId||!body.requestId||body.settlementId!=='settlement-'+body.vendorId)throw Error('Unscoped preparation');state.prepared.add(body.vendorId);data={kind:'PAYOUT',batch:{...batch(body.vendorId),compatiblePayment:{settlementId:body.settlementId}}};}
      else if(p.startsWith('/api/admin/payout-batches/')){const id=p.split('/')[4],vendor=id.slice(id.indexOf('-')+1),kind=id.startsWith('review-')?'review':'draft';if(vendor!==v)throw Error('Foreign payment mutation');if(p.endsWith('/cancel'))state.cancelled.add(id);else if(p.endsWith('/mark-paid')){if(!body.eftDeclaredAt||!body.paymentReference)throw Error('Missing fixture EFT attestation');state.paid.add(id);}else if(!p.endsWith('/mark-review'))throw Error('Unexpected payment mutation');data=batch(vendor,kind);}
      else if(p.startsWith('/api/admin/payout-preparation-failures/')&&p.endsWith('/resolve')){const vendor=p.split('/')[4].replace('failure-','');if(vendor!==v||!body.reason)throw Error('Unscoped failure resolution');state.resolved.add(vendor);data=failure(vendor);}
      else throw Error('Unexpected financial mutation '+p);
    }
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });return {...shared,paymentRequests:requests,paymentState:state};
}

async function switchPaymentContextDuringConfirmation(
  page:import('@playwright/test').Page, context:import('@playwright/test').BrowserContext, vendorId:string,
) {
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const peer=await context.newPage();
  try {
    await peer.route('**/payment-scope-signal',route=>route.fulfill({
      contentType:'text/html',body:'<!doctype html><title>Payment scope signal</title>'}));
    await peer.goto('/payment-scope-signal');
    await peer.evaluate(id=>localStorage.setItem('vendor-dashboard.current-vendor-id',id),vendorId);
    await expect(dialog).toHaveCount(0);
  } finally { await peer.close(); }
}

test('Correction04 selected payment actions and preserved failure inspection',async({page,context,baseURL},info)=>{
  const {paymentRequests:requests,errors}=await installPaymentFixtures(page,baseURL!);const work=page.getByRole('region',{name:'Selected Vendor payment working area'});
  const shot=async(n:string)=>page.screenshot({path:evidence?`${evidence}/${n}.png`:info.outputPath(n+'.png'),fullPage:true});
  const choose=async(n:string)=>{await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:new RegExp(n)}).click();};
  const detail=()=>work.getByRole('complementary',{name:'Payment preparation detail panel'});
  await page.goto('/admin/finance/payment-preparation');await expect(page.getByText('Verified Vendor selection required',{exact:true})).toBeVisible();expect(requests).toHaveLength(0);await shot('payment-no-selection');
  await page.getByText('Existing preparation failure inspection (all Vendors)',{exact:true}).click();// Reuse existing disclosure and failure component.
  const global=page.locator('details').filter({has:page.getByText('Existing preparation failure inspection (all Vendors)',{exact:true})});
  await global.getByRole('button',{name:'Details for failure-vendor-a',exact:true}).click();await expect(global).toContainText('Read-only global inspection');await expect(global.getByRole('button',{name:'Mark Resolved',exact:true})).toHaveCount(0);await global.getByRole('button',{name:'Load more failures'}).click();await shot('payment-global-failure-inspection');
  await choose('Vendor A');await expect(work).toContainText('Vendor A');await detail().getByRole('button',{name:'Request preparation',exact:true}).click();await expect(page.getByRole('dialog')).toContainText('vendor-a');await page.getByRole('dialog').getByRole('button',{name:'settlement-vendor-a'}).click();await shot('payment-a-prepare-confirmation');
  await switchPaymentContextDuringConfirmation(page,context,'vendor-b');await expect(work).toContainText('Vendor B');expect(requests.filter(r=>r.method==='POST')).toHaveLength(0);await detail().getByRole('button',{name:'Request preparation',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'settlement-vendor-b'}).click();await page.getByRole('dialog').getByRole('button',{name:'Request preparation',exact:true}).click();await expect(work).toContainText('Payment batch prepared.');
  const prep=requests.filter(r=>r.path.endsWith('/prepare'));expect(prep).toHaveLength(1);expect(prep[0].body).toMatchObject({vendorId:'vendor-b',settlementId:'settlement-vendor-b',requestId:expect.any(String)});
  await work.getByRole('button').filter({hasText:'Needs Review'}).filter({hasText:'Payment draft'}).first().click();await detail().getByRole('button',{name:'Cancel Batch',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Cancel Batch',exact:true}).click();await expect(work).toContainText('Payment batch cancelled.');
  await work.getByRole('button').filter({hasText:'In Review'}).filter({hasText:'Payment draft'}).first().click();await detail().getByRole('button',{name:'Mark Paid',exact:true}).click();await switchPaymentContextDuringConfirmation(page,context,'vendor-a');await expect(work).toContainText('Vendor A');expect(requests.filter(r=>r.path.endsWith('/mark-paid'))).toHaveLength(0);
  await work.getByRole('button').filter({hasText:'In Review'}).filter({hasText:'Payment draft'}).first().click();await detail().getByRole('button',{name:'Mark Paid',exact:true}).click();const modal=page.getByRole('dialog');await modal.getByLabel('Bank EFT execution date').fill('2026-07-04');await modal.getByLabel('Bank EFT execution time').fill('11:30:00');await modal.getByLabel('Bank record UTC offset (for example +03:00)').fill('+03:00');await modal.getByLabel('Payment reference optional').fill('SYNTHETIC-EFT-A');await shot('payment-a-mark-paid-attestation');await modal.getByRole('button',{name:'Mark Paid',exact:true}).click();await expect(work).toContainText('Payment marked paid.');
  await work.getByRole('button',{name:'Details for failure-vendor-a',exact:true}).click();await work.getByRole('button',{name:'Mark Resolved',exact:true}).click();await page.getByRole('dialog').getByLabel('Resolution reason').fill('Existing investigation completed');await page.getByRole('dialog').getByRole('button',{name:'Confirm resolution'}).click();await expect(work).toContainText('Resolving Admin: synthetic-admin');await shot('payment-selected-failure-resolution');
  for(const name of ['Finance Overview','Scheduled Settlements','Refund Adjustments','Payment Preparation']){await page.getByRole('navigation',{name:'Admin tools'}).getByRole('link',{name,exact:true}).click();await expect(page.getByRole('button',{name:/Select vendor:/})).toContainText('Vendor A');}
  await page.reload();await expect(work).toContainText('Vendor A');await shot('payment-selected-reload');await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await shot('payment-narrow');
  expect(requests.filter(r=>r.path.startsWith('/api/admin/payout-batches?')).every(r=>new URL('http://local'+r.path).searchParams.has('vendorId'))).toBe(true);expect(requests.filter(r=>r.path==='/api/finance').every(r=>Boolean(r.vendorHeader))).toBe(true);expect(errors).toEqual([]);
  if(evidence)writeFileSync(`${evidence}/payment-network.json`,JSON.stringify({requests,errors,fixtureOnly:true,realEFT:false},null,2));
});

test('Correction04 unverified selection cross-tab delayed payment data and error states',async({page,context,baseURL},info)=>{
  const {state,paymentState,paymentRequests:requests,errors}=await installPaymentFixtures(page,baseURL!);let releaseStatus!:()=>void,reached!:()=>void;state.verificationGate=new Promise<void>(r=>releaseStatus=r);const reachedStatus=new Promise<void>(r=>reached=r);state.statusReached=reached;
  await page.addInitScript(()=>{localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({email:'synthetic-admin@example.test',name:'Synthetic Admin',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-a');});
  const work=page.getByRole('region',{name:'Selected Vendor payment working area'});const shot=async(n:string)=>page.screenshot({path:evidence?`${evidence}/${n}.png`:info.outputPath(n+'.png'),fullPage:true});const choose=async(n:string)=>{await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:new RegExp(n)}).click();};
  await page.goto('/admin/finance/payment-preparation');await reachedStatus;await expect(page.getByText('Verified Vendor selection required',{exact:true})).toBeVisible();expect(requests).toHaveLength(0);await shot('payment-unverified');state.verificationGate=null;releaseStatus();await expect(work).toContainText('Preparation estimate');
  const other=await context.newPage();await other.route('**/scope-signal',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local scope signal</title>'}));await other.goto('/scope-signal');const count=requests.length;await other.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-vendor-id'));await expect(work).toHaveCount(0);expect(requests).toHaveLength(count);await shot('payment-cross-tab-cleared');await other.evaluate(()=>localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-b'));await expect(work).toContainText('Preparation estimate');await other.close();
  for(const phase of ['readiness','batches'] as const){let release!:()=>void;paymentState.delay={vendorId:'vendor-a',phase,gate:new Promise<void>(r=>release=r)};await choose('Vendor A');await expect(work).toContainText('Loading payment preparation queue');await shot('payment-delayed-'+phase);await choose('Vendor B');await expect(work).toContainText('Preparation estimate');paymentState.delay=null;release();await expect(work).toContainText('vendor-b');await expect(work).not.toContainText('Selected Vendor: Vendor A');}
  paymentState.mode='error';await choose('Vendor A');await expect(work).toContainText('Synthetic payment unavailable');await shot('payment-error');paymentState.mode='empty';await choose('Vendor B');await expect(work).toContainText('No vendor payments found');await shot('payment-empty');expect(requests.filter(r=>r.method==='POST')).toHaveLength(0);expect(errors).toEqual([]);if(evidence)writeFileSync(`${evidence}/payment-verification-network.json`,JSON.stringify({requests,errors,fixtureOnly:true,actualSecondBrowserPage:true},null,2));
});

async function chooseIntegratedVendor(page:import('@playwright/test').Page,name:string){
  const card=page.getByRole('button',{name:/Select vendor:/});
  await expect(card.or(page.locator('.vendor-account-trigger')).first()).toBeVisible();
  if(await card.isVisible())await card.click();else {await page.locator('.vendor-account-trigger').click();await page.getByRole('button',{name:'Choose Vendor',exact:true}).click();}
  await page.getByRole('option',{name:new RegExp(name)}).click();
}

async function installIntegratedFinanceFixtures(page:import('@playwright/test').Page,baseURL:string){
  const shared=await installPaymentFixtures(page,baseURL);
  const allRequests:Array<{path:string;method:string;body:unknown;vendorHeader:string|null}>=[],consoleErrors:string[]=[];
  page.on('request',req=>{const u=new URL(req.url());if(u.origin===new URL(baseURL).origin&&u.pathname.startsWith('/api/'))allRequests.push({path:u.pathname+u.search,method:req.method(),body:req.postDataJSON(),vendorHeader:req.headers()['x-vendor-id']??null});});
  page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
  const integrated={approved:new Set<string>(),delay:null as null|{phase:'settlement'|'transactions';vendorId:string;gate:Promise<void>},invalidStatus:false,role:'admin',sessionId:'synthetic-admin'};
  const approval=(v:string,id='approval-'+v):import('../../src/features/finance/settlementApprovalsApi').SettlementApproval=>({ok:true,writesPerformed:false,id,vendorId:v,status:integrated.approved.has(id)?'approved':'draft',createdAt:'2026-06-10T09:00:00Z',periodStart:'2026-06-01T00:00:00Z',periodEnd:'2026-06-10T00:00:00Z',currency:'TRY',grossSalesMinor:220000,refundTotalMinor:0,commissionMinor:22000,commissionVatMinor:4400,netPayableMinor:193600,approvedBy:null,approvedAt:null,cancelledBy:null,cancelledAt:null,notes:'Existing settlement fixture',sourceSnapshotJson:{},lines:[{id:'line-'+v,financeLedgerEntryId:'sale-'+v,lineType:'SALE',amountMinor:220000,commissionMinor:22000,commissionVatMinor:4400,payableImpactMinor:193600,sourceSnapshotJson:{},storedSettlementStatus:'ACCRUING',derivedSettlementStatus:'PAYABLE',payoutStatus:'pending',eligibilityDecision:'included',eligibilityReason:'Existing payable evidence',refundDetected:false}]});
  await page.route(new URL(baseURL).origin+'/api/**',async route=>{
    const req=route.request(),u=new URL(req.url()),p=u.pathname,v=u.searchParams.get('vendorId')??req.headers()['x-vendor-id'];let data:unknown;
    if(p==='/api/auth/me'&&integrated.role!=='admin')return route.fulfill({contentType:'application/json',body:JSON.stringify({user:{id:'synthetic-vendor-user',email:'synthetic-vendor@example.test',name:'Synthetic Vendor',role:'vendor',status:'active',vendorAccess:[{vendorId:'vendor-a',vendorName:'Vendor A'}]},csrfToken:'synthetic-local-only'})});
    if(/^\/api\/admin\/vendors\/[^/]+\/status$/.test(p)&&integrated.invalidStatus)return route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({message:'Synthetic unknown Vendor'})});
    if(p==='/api/health/db')data={ok:true,status:'ok'};
    else if(p==='/api/admin/finance/settlement-approvals'){
      if(!v)throw Error('Unscoped Settlement list');if(integrated.delay?.phase==='settlement'&&integrated.delay.vendorId===v)await integrated.delay.gate;
      const a=approval(v);data={ok:true,writesPerformed:false,vendorId:v,approvals:[{id:a.id,vendorId:v,status:a.status,currency:a.currency,createdAt:a.createdAt,grossSalesMinor:a.grossSalesMinor,netPayableMinor:a.netPayableMinor,approvedAt:null,lineCount:1}],hasMore:false,nextCursor:null};
    }else if(p.endsWith('/settlement-approvals/periods'))data={ok:true,writesPerformed:false,vendorId:v,periods:[],hasMore:false,nextCursor:null};
    else if(p.endsWith('/settlement-approvals/workflow-counts'))data={ok:true,writesPerformed:false,vendorId:v,counts:{all:1,needs_review:0,ready_for_approval:integrated.approved.has('approval-'+v)?0:1,refund_review:0,vendor_hold:0,approved:integrated.approved.has('approval-'+v)?1:0,paid:0}};
    else if(p.startsWith('/api/admin/finance/settlement-approvals/')){
      const id=p.split('/')[5],owner=id==='foreign-reference'?'vendor-b':id.replace('approval-','');
      if(p.endsWith('/readiness'))data={ok:true,writesPerformed:false,settlementApprovalId:id,vendorId:owner,currency:'TRY',status:'DRAFT',classification:'VERIFIED_BY_EXISTING_CHECKS',sourceValidation:{evaluated:true,ok:true,reasons:[]},blockers:[],missingEvidence:[],adminReviewRequired:true};
      else if(p.endsWith('/cancellation-eligibility'))data={ok:true,writesPerformed:false,settlementApprovalId:id,vendorId:owner,settlementStatus:'draft',state:'eligible',reason:null,assessedAt:'2026-06-10T10:00:00Z'};
      else if(p.endsWith('/approve')&&req.method()==='POST'){if(owner!==v)throw Error('Foreign approval mutation');integrated.approved.add(id);data=approval(owner,id);}
      else if(req.method()==='GET')data=approval(owner,id);
      else throw Error('Unexpected Settlement mutation');
    }else if(p==='/api/finance/transactions'){
      if(!v)throw Error('Unscoped Transactions');if(integrated.delay?.phase==='transactions'&&integrated.delay.vendorId===v)await integrated.delay.gate;
      data={vendorId:v,records:[{id:'integrated-ledger-'+v,type:'sale',amount:'400.00',status:'pending',description:'Integrated transaction '+v,relatedOrderId:null,relatedOrderNumber:v==='vendor-a'?'10101':'20202',relatedReturnId:null,relatedRefundId:null,createdAt:'2026-07-01T00:00:00Z'}],hasNextPage:false,nextCursor:null};
    }else if(p==='/api/finance/vendor-debt-history')data={ok:true,writesPerformed:false,vendorId:v,currency:'TRY',summary:{outstandingDebtMinor:0,totalDebtCreatedMinor:0,totalDebtOffsetMinor:0,remainingDebtMinor:0,lastDebtActivityAt:null},events:[]};
    else if(p==='/api/admin/support/tickets'||p==='/api/support/tickets')data=[];
    else return route.fallback();
    if(p==='/api/finance/vendor-debt-history'&&u.searchParams.get('pagination')==='keyset')data={...(data as object),scope:{vendorId:v,audience:integrated.role==='admin'?'ADMIN':'VENDOR'},asOf:new Date().toISOString(),page:{requestCursor:u.searchParams.get('cursor'),nextCursor:null,totalRecords:0,matchingCount:0,query:{q:u.searchParams.get('q')??''}},...(u.searchParams.get('view')==='events'?{events:[]}:{offsets:[]})};
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });return {...shared,allRequests,consoleErrors,integrated};
}

const integratedRoutes=['/admin/finance','/admin/finance/settlement-schedules','/admin/finance/refund-adjustments','/admin/finance/payment-preparation','/admin/finance/settlement-approvals','/finance'];
function ordinaryFinanceRequests(rows:Array<{path:string}>){return rows.filter(r=>!r.path.includes('/auto-draft-job-status')&&!r.path.startsWith('/api/health/')&&(r.path.startsWith('/api/finance')||r.path.startsWith('/api/admin/finance')||r.path.startsWith('/api/admin/payout-')));}

test('Correction05 integrated six-screen A-B-A navigation exact references and approval confirmation',async({page,baseURL},info)=>{
  const {allRequests:requests,errors,consoleErrors}=await installIntegratedFinanceFixtures(page,baseURL!);const shot=async(n:string)=>page.screenshot({path:evidence?`${evidence}/${n}.png`:info.outputPath(n+'.png'),fullPage:true});const choose=async(n:string)=>chooseIntegratedVendor(page,n);
  await page.goto('/admin/finance');await choose('Vendor A');
  for(const owner of ['vendor-a','vendor-b','vendor-a']){
    if(owner==='vendor-b')await choose('Vendor B');else if(requests.some(r=>r.path.includes('vendor-b')))await choose('Vendor A');
    for(const path of integratedRoutes){
      const start=requests.length;await page.goto(path);if(path==='/finance')await page.getByRole('tab',{name:'Transactions',exact:true}).click();
      await expect.poll(()=>ordinaryFinanceRequests(requests.slice(start)).filter(r=>r.method==='GET').length).toBeGreaterThan(0);
      if(path==='/admin/finance')await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toContainText('Vendor: '+owner);
      else if(path.endsWith('/settlement-approvals')){await expect(page.getByRole('heading',{name:'Settlement Review',exact:true})).toBeVisible();await expect(page.getByLabel('Settlement review workflow tabs').getByRole('button',{name:/^All/})).toContainText('1');await expect(page.getByText('Workflow counts Vendor or value mismatch.',{exact:true})).toHaveCount(0);}
      else if(path==='/finance')await expect(page.getByText(owner==='vendor-a'?'#10101':'#20202',{exact:true}).first()).toBeVisible();
      else await expect(page.getByRole('region',{name:path.endsWith('settlement-schedules')?'Selected Vendor scheduled working area':path.endsWith('refund-adjustments')?'Selected Vendor refund working area':'Selected Vendor payment working area'})).toContainText(owner);
      const scoped=ordinaryFinanceRequests(requests.slice(start)).filter(r=>r.method==='GET');for(const r of scoped){const url=new URL('http://local'+r.path);if(url.searchParams.has('vendorId'))expect(url.searchParams.get('vendorId')).toBe(owner);else if(r.path.startsWith('/api/finance'))expect(r.vendorHeader).toBe(owner);}
    }
  }
  await page.reload();await page.getByRole('tab',{name:'Transactions',exact:true}).click();await expect(page.getByText('#10101',{exact:true}).first()).toBeVisible();await shot('integrated-transactions-a-reload');
  await page.goto('/admin/finance/settlement-approvals?approvalId=foreign-reference');await expect(page.getByText(/belongs to a different Vendor/)).toBeVisible();expect(await page.evaluate(()=>localStorage.getItem('vendor-dashboard.current-vendor-id'))).toBe('vendor-a');await expect(page.getByRole('button',{name:'Approve Settlement',exact:true})).toHaveCount(0);await shot('integrated-foreign-reference-manual-switch');
  await page.goto('/admin/finance/settlement-approvals');await page.getByRole('button',{name:'Approve Settlement',exact:true}).click();await expect(page.getByRole('dialog',{name:'Approve Settlement'})).toContainText('vendor-a');await choose('Vendor B');await expect(page.getByRole('dialog')).toHaveCount(0);expect(requests.filter(r=>r.method==='POST')).toHaveLength(0);
  await page.getByRole('button',{name:'Approve Settlement',exact:true}).click();await page.getByRole('dialog',{name:'Approve Settlement'}).getByRole('button',{name:'Approve Settlement',exact:true}).click();await expect.poll(()=>requests.filter(r=>r.method==='POST'&&r.path.endsWith('/approve')).length).toBe(1);expect(requests.find(r=>r.method==='POST'&&r.path.endsWith('/approve'))!.path).toContain('/approval-vendor-b/');await shot('integrated-selected-b-approval');
  expect(errors).toEqual([]);if(evidence)writeFileSync(`${evidence}/integrated-navigation-network.json`,JSON.stringify({requests,errors,consoleErrors,fixtureOnly:true},null,2));
});

test('Correction05 integrated missing pending invalid session and delayed navigation contexts',async({page,context,baseURL},info)=>{
  const {state,integrated,allRequests:requests,errors,consoleErrors}=await installIntegratedFinanceFixtures(page,baseURL!);const shot=async(n:string)=>page.screenshot({path:evidence?`${evidence}/${n}.png`:info.outputPath(n+'.png'),fullPage:true});
  for(const path of integratedRoutes){const start=requests.length;await page.goto(path);if(path==='/finance'&&await page.getByRole('tab',{name:'Transactions',exact:true}).count())await page.getByRole('tab',{name:'Transactions',exact:true}).click();if(path==='/finance')await expect(page.getByText('Select and verify a Vendor to open the Vendor workspace.',{exact:true})).toBeVisible();else await expect(page.getByRole('button',{name:/Select vendor:/})).toContainText('Select a Vendor');expect(ordinaryFinanceRequests(requests.slice(start))).toHaveLength(0);}
  await shot('integrated-missing-selection');integrated.invalidStatus=true;await page.evaluate(()=>localStorage.setItem('vendor-dashboard.current-vendor-id','unknown-vendor'));const invalidStart=requests.length;const invalidResponse=page.waitForResponse(r=>r.url().includes('/admin/vendors/unknown-vendor/status')&&r.status()===404);await page.reload();await invalidResponse;await expect(page.getByText('Select and verify a Vendor to open the Vendor workspace.',{exact:true})).toBeVisible();expect(ordinaryFinanceRequests(requests.slice(invalidStart))).toHaveLength(0);await shot('integrated-invalid-stored-id');integrated.invalidStatus=false;let release!:()=>void;state.verificationGate=new Promise<void>(r=>release=r);
  await page.evaluate(()=>localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-a'));
  for(const path of integratedRoutes){const start=requests.length;await page.goto(path);if(path==='/finance')await expect(page.getByText('Select and verify a Vendor to open the Vendor workspace.',{exact:true})).toBeVisible();else await expect(page.getByRole('button',{name:/Select vendor:/})).not.toContainText('Vendor A');expect(ordinaryFinanceRequests(requests.slice(start))).toHaveLength(0);}
  await shot('integrated-pending-verification');state.verificationGate=null;release();await page.reload();await expect(page.locator('.vendor-account-trigger')).toContainText('Vendor A');
  const choose=async(n:string)=>chooseIntegratedVendor(page,n);
  for(const phase of ['settlement','transactions'] as const){let done!:()=>void;integrated.delay={phase,vendorId:'vendor-a',gate:new Promise<void>(r=>done=r)};const path=phase==='settlement'?'/admin/finance/settlement-approvals':'/finance';await page.goto(path);if(phase==='transactions')await page.getByRole('tab',{name:'Transactions',exact:true}).click();await choose('Vendor B');if(phase==='transactions')await page.getByRole('tab',{name:'Transactions',exact:true}).click();await expect.poll(()=>requests.filter(r=>phase==='settlement'?r.path.includes('settlement-approvals?')&&r.path.includes('vendor-b'):r.path.startsWith('/api/finance/transactions')&&r.vendorHeader==='vendor-b').length).toBeGreaterThan(0);integrated.delay=null;done();if(phase==='transactions')await expect(page.locator('.vendor-account-trigger')).toContainText('Vendor B');else await expect(page.getByRole('button',{name:/Select vendor:/})).toContainText('Vendor B');if(phase==='transactions')await expect(page.getByText('#10101',{exact:true})).toHaveCount(0);await shot('integrated-delayed-'+phase);await choose('Vendor A');}
  const other=await context.newPage();await other.route('**/scope-signal',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local session signal</title>'}));await other.goto('/scope-signal');await other.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-user'));await expect(page.getByText('#10101',{exact:true})).toHaveCount(0);await shot('integrated-session-invalidated');await other.close();expect(requests.filter(r=>r.method==='POST')).toHaveLength(0);expect(errors).toEqual([]);if(evidence)writeFileSync(`${evidence}/integrated-safety-network.json`,JSON.stringify({requests,errors,consoleErrors,fixtureOnly:true},null,2));
});

test('Correction05 Vendor role cannot open Admin Finance working routes',async({page,baseURL},info)=>{
  const {integrated,allRequests:requests,errors}=await installIntegratedFinanceFixtures(page,baseURL!);integrated.role='vendor';
  for(const path of integratedRoutes.filter(p=>p.startsWith('/admin'))){const start=requests.length;await page.goto(path);await expect(page.getByRole('heading',{name:'Access denied',exact:true})).toBeVisible();expect(ordinaryFinanceRequests(requests.slice(start))).toHaveLength(0);}
  if(evidence)await page.screenshot({path:`${evidence}/integrated-vendor-admin-denied.png`,fullPage:true});expect(errors).toEqual([]);if(evidence)writeFileSync(`${evidence}/integrated-role-network.json`,JSON.stringify({requests,errors,fixtureOnly:true},null,2));
});

test('WP3B Order-based Settlement shared Admin and Vendor presentation, scope and delayed HTTP isolation',async({page,baseURL},info)=>{
 const {settlementDetailFixture}=await import('../support/finance-position-ui-fixtures');const {allRequests,errors,consoleErrors}=await installIntegratedFinanceFixtures(page,baseURL!);const requests:Array<{path:string;vendor:string|null;method:string}>=[];let delay:Promise<void>|null=null,release!:()=>void;let mode='normal';
 await page.route(new URL(baseURL!).origin+'/api/finance/settlements**',async route=>{
  const req=route.request(),u=new URL(req.url()),vendor=req.headers()['x-vendor-id']??null;requests.push({path:u.pathname,vendor,method:req.method()});if(req.method()!=='GET'||!vendor)throw Error('WP3B requires scoped GET only');if(delay&&vendor==='vendor-a')await delay;
  if(mode==='error')return route.fulfill({status:503,contentType:'application/json',body:'{"message":"Synthetic Settlement unavailable"}'});
  const detail=settlementDetailFixture(vendor);if(mode==='unknown'){detail.quantity={verification:'UNKNOWN',total:null,knownSubtotal:'2',records:2,unknownRecords:1};detail.orders[0].quantity=detail.quantity;}
  const data=u.pathname==='/api/finance/settlements'?{version:1,asOf:detail.asOf,vendorId:vendor,readOnly:true,page:{requestCursor:null,nextCursor:null,totalRecords:mode==='empty'?0:1,matchingCount:mode==='empty'?0:1,query:registryRequest('settlements',Object.fromEntries(u.searchParams)).query},coverage:{limit:50,returned:mode==='empty'?0:1,hasMore:false,complete:true},settlements:mode==='empty'?[]:[detail]}:detail;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
 });
 await page.route(new URL(baseURL!).origin+'/api/admin/finance/settlement-approvals/approval-*',async route=>{const id=new URL(route.request().url()).pathname.split('/').pop()!;if(id!=='approval-vendor-a'&&id!=='approval-vendor-b')return route.fallback();const vendor=id.slice('approval-'.length),summary=settlementDetailFixture(vendor);summary.settlementId=id;summary.status='DRAFT';summary.approvedAt=null;summary.applications=summary.applications.map(a=>({...a,status:'PROVISIONAL'}));return route.fulfill({json:{ok:true,writesPerformed:false,id,vendorId:vendor,status:'draft',currency:'TRY',createdAt:summary.createdAt,periodStart:null,periodEnd:null,scheduledRunDate:null,scheduledPeriodEnd:null,scheduledCycleKey:null,grossSalesMinor:1000000,refundTotalMinor:0,commissionMinor:100000,commissionVatMinor:20000,netPayableMinor:802000,correctionCreditMinor:20000,correctionDeductionMinor:0,approvedAt:null,approvedBy:null,cancelledAt:null,cancelledBy:null,notes:null,sourceSnapshotJson:{},lines:[],correctionCreditLines:[],correctionDeductionLines:[],orderSummary:summary}});});
 const choose=async(name:string)=>{await chooseIntegratedVendor(page,name);await page.getByRole('tab',{name:'Settlements',exact:true}).click();};const shot=async(name:string)=>{await page.screenshot({path:evidence?`${evidence}/${name}.png`:info.outputPath(name+'.png'),fullPage:true});};
 await page.goto('/finance');await expect(page.getByText('Select and verify a Vendor to open the Vendor workspace.',{exact:true})).toBeVisible();expect(requests).toHaveLength(0);
 await choose('Vendor A');await page.getByRole('tab',{name:'Settlements',exact:true}).click();await page.getByRole('button',{name:'settlement-vendor-a',exact:true}).click();await expect(page.getByRole('region',{name:'Order-based Settlement details'})).toContainText('#10001');await shot('wp3b-selected-a');
 await page.reload();await page.getByRole('tab',{name:'Settlements',exact:true}).click();await expect(page.getByRole('button',{name:'settlement-vendor-a',exact:true})).toBeVisible();
 delay=new Promise<void>(r=>release=r);await page.getByRole('button',{name:'settlement-vendor-a',exact:true}).click();await expect(page.getByText('Loading Settlement detail',{exact:true})).toBeVisible();await shot('wp3b-loading-detail');await choose('Vendor B');await expect(page.getByRole('button',{name:'settlement-vendor-b',exact:true})).toBeVisible();await page.getByRole('button',{name:'settlement-vendor-b',exact:true}).click();await expect(page.getByRole('region',{name:'Order-based Settlement details'})).toContainText('#20002');release();delay=null;await expect(page.getByText('#10001',{exact:true})).toHaveCount(0);await shot('wp3b-selected-b-delayed-a');
 mode='unknown';await choose('Vendor A');await page.getByRole('button',{name:'settlement-vendor-a',exact:true}).click();await expect(page.getByText(/Known partial quantity: 2/).first()).toBeVisible();await page.setViewportSize({width:390,height:844});await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);await expect.poll(()=>page.locator('.finance-position-table').evaluate(e=>e.scrollWidth>e.clientWidth)).toBe(true);await shot('wp3b-unknown-narrow');await page.setViewportSize({width:1280,height:900});
 await page.goto('/admin/finance/settlement-approvals?approvalId=approval-vendor-a');await expect(page.getByRole('region',{name:'Order-based Settlement details'})).toContainText('#10001');await shot('wp3b-admin-order-detail');
 await page.goto('/finance');mode='empty';await page.getByRole('tab',{name:'Settlements',exact:true}).click();await expect(page.getByText('No authorized Settlements.',{exact:true})).toBeVisible();await shot('wp3b-empty');
 mode='error';await choose('Vendor B');await expect(page.getByText('Settlements unavailable',{exact:true})).toBeVisible();await shot('wp3b-error');
 expect(requests.every(r=>r.vendor&&r.method==='GET')).toBe(true);expect(errors).toEqual([]);if(evidence)writeFileSync(`${evidence}/wp3b-network.json`,JSON.stringify({requests,existingRequests:allRequests,errors,consoleErrors,proof:'Synthetic HTTP frontend only; not financial database runtime'},null,2));
});

test('WP3B linked Vendor registry and detail preserve role separation and cross-tab invalidation',async({page,context,baseURL},info)=>{
 const {settlementDetailFixture}=await import('../support/finance-position-ui-fixtures');const {integrated,errors}=await installIntegratedFinanceFixtures(page,baseURL!);integrated.role='vendor';const requests:Array<{vendor:string|null;path:string}>=[];
 await page.route(new URL(baseURL!).origin+'/api/finance/settlements**',async route=>{const vendor=route.request().headers()['x-vendor-id']??null,u=new URL(route.request().url());requests.push({vendor,path:u.pathname});if(vendor!=='vendor-a')throw Error('Foreign or absent linked Vendor scope');const detail=settlementDetailFixture(vendor);return route.fulfill({json:u.pathname==='/api/finance/settlements'?{version:1,asOf:detail.asOf,vendorId:vendor,readOnly:true,page:{requestCursor:null,nextCursor:null,totalRecords:1,matchingCount:1,query:registryRequest('settlements',Object.fromEntries(u.searchParams)).query},coverage:{limit:50,returned:1,hasMore:false,complete:true},settlements:[detail]}:detail});});
 await page.goto('/finance');await page.getByRole('tab',{name:'Settlements',exact:true}).click();await page.getByRole('button',{name:'settlement-vendor-a',exact:true}).click();await expect(page.getByRole('region',{name:'Order-based Settlement details'})).toContainText('#10001');await expect(page.getByRole('navigation',{name:'Admin tools'})).toHaveCount(0);await page.screenshot({path:evidence?`${evidence}/wp3b-linked-vendor.png`:info.outputPath('linked-vendor.png'),fullPage:true});
 const other=await context.newPage();await other.route('**/scope-signal',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local scope signal</title>'}));await other.goto('/scope-signal');await other.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-vendor-id'));await expect(page.getByRole('region',{name:'Order-based Settlement details'})).toHaveCount(0);expect(requests.every(r=>r.vendor==='vendor-a')).toBe(true);await other.close();expect(errors).toEqual([]);if(evidence)writeFileSync(`${evidence}/wp3b-vendor-role-network.json`,JSON.stringify({requests,errors,synthetic:true},null,2));
});

test('WP4 Admin source history exact ownership A-B-A delayed detail and existing inspection preservation',async({page,context,baseURL},info)=>{
 const {financialSourceFixture,financialSourceRegistryFixture}=await import('../support/finance-position-ui-fixtures');const {allRequests,errors,consoleErrors}=await installIntegratedFinanceFixtures(page,baseURL!);let mode='normal',delay:Promise<void>|null=null,release!:()=>void;const requests:Array<{path:string;vendor:string|null;method:string}>=[];
 await page.route(new URL(baseURL!).origin+'/api/finance/obligations**',async route=>{const r=route.request(),u=new URL(r.url()),v=r.headers()['x-vendor-id'];requests.push({path:u.pathname,vendor:v??null,method:r.method()});if(r.method()!=='GET'||!v)throw Error('WP4 requires scoped GET');if(delay&&u.pathname!=='/api/finance/obligations'&&v==='vendor-a')await delay;if(mode==='error')return route.fulfill({status:503,json:{message:'Synthetic source unavailable'}});const d=financialSourceFixture(v),registry=financialSourceRegistryFixture(v);if(mode==='unknown'){d.amounts.verification='UNKNOWN';d.amounts.availableMinor=null;d.outstandingMinor=null;d.knownAttributableAppliedMinor='1000';d.origin.verification='UNKNOWN';d.origin.localOrderId=null;d.origin.orderNumber=null;d.historyCoverage.attributionComplete=false;registry.sources=[d];}if(mode==='empty'){registry.sources=[];registry.coverage.returned=0;registry.coverage.totalSourceRecords=0;registry.page.totalRecords=0;registry.page.matchingCount=0;}return route.fulfill({json:u.pathname==='/api/finance/obligations'?registry:d});});
 const shot=async(n:string)=>page.screenshot({path:evidence?`${evidence}/${n}.png`:info.outputPath(n+'.png'),fullPage:true});const open=async(v:string)=>page.getByRole('button',{name:`REFUND_ADJUSTMENT · refund_adjustment-${v}`,exact:true}).click();
 await page.goto('/admin/finance/refund-adjustments');await expect(page.getByRole('heading',{name:'Verified Vendor selection required'})).toBeVisible();expect(requests).toHaveLength(0);await shot('wp4-admin-missing');await chooseIntegratedVendor(page,'Vendor A');await open('vendor-a');await expect(page.getByRole('region',{name:'Exact financial source detail'})).toContainText('#10001');await expect(page.getByText('Existing legacy inspection (all Vendors)',{exact:true})).toBeVisible();await shot('wp4-admin-source-a');
 await chooseIntegratedVendor(page,'Vendor B');await open('vendor-b');await expect(page.getByRole('region',{name:'Exact financial source detail'})).toContainText('#20002');await chooseIntegratedVendor(page,'Vendor A');delay=new Promise(r=>release=r);await open('vendor-a');await expect(page.getByText('Loading exact source history',{exact:true})).toBeVisible();await chooseIntegratedVendor(page,'Vendor B');await open('vendor-b');release();delay=null;await expect(page.getByRole('region',{name:'Exact financial source detail'})).toContainText('#20002');await expect(page.getByText('#10001',{exact:true})).toHaveCount(0);await shot('wp4-delayed-a-rejected');
 mode='unknown';await chooseIntegratedVendor(page,'Vendor A');await open('vendor-a');await expect(page.getByText(/Complete attribution is unavailable/)).toBeVisible();await shot('wp4-unknown');await page.setViewportSize({width:390,height:844});await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);await shot('wp4-narrow');await page.setViewportSize({width:1280,height:900});mode='empty';await chooseIntegratedVendor(page,'Vendor B');await expect(page.getByText('No financial sources in this scope.')).toBeVisible();await shot('wp4-empty');mode='error';await chooseIntegratedVendor(page,'Vendor A');await expect(page.getByText('Financial sources unavailable',{exact:true})).toBeVisible();await shot('wp4-error');
 const second=await context.newPage();await second.route('**/scope-signal',route=>route.fulfill({body:'<!doctype html><title>Local signal</title>',contentType:'text/html'}));await second.goto('/scope-signal');await second.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-vendor-id'));await expect(page.getByRole('heading',{name:'Verified Vendor selection required'})).toBeVisible();await expect(page.getByRole('region',{name:'Exact financial source detail'})).toHaveCount(0);await second.close();expect(errors).toEqual([]);expect(requests.every(r=>r.vendor&&r.method==='GET')).toBe(true);if(evidence)writeFileSync(`${evidence}/wp4-admin-network.json`,JSON.stringify({requests,allRequests,errors,consoleErrors,synthetic:true},null,2));
});
test('WP4 linked Vendor Adjustments and Debt preserves tabs source relationships and read-only role',async({page,baseURL},info)=>{
 const {financialSourceFixture,financialSourceRegistryFixture,settlementDetailFixture}=await import('../support/finance-position-ui-fixtures');const {integrated,allRequests,errors}=await installIntegratedFinanceFixtures(page,baseURL!);integrated.role='vendor';const requests:string[]=[];
 await page.route(new URL(baseURL!).origin+'/api/finance/obligations**',async route=>{const r=route.request(),u=new URL(r.url());expect(r.headers()['x-vendor-id']).toBe('vendor-a');expect(r.method()).toBe('GET');requests.push(u.pathname);return route.fulfill({json:u.pathname==='/api/finance/obligations'?financialSourceRegistryFixture('vendor-a','VENDOR'):financialSourceFixture('vendor-a','VENDOR')});});await page.route(new URL(baseURL!).origin+'/api/finance/settlements/*',route=>route.fulfill({json:settlementDetailFixture('vendor-a')}));
 await page.goto('/finance');for(const n of ['Overview','Transactions','Settlements','Adjustments & Debt'])await expect(page.getByRole('tab',{name:n,exact:true})).toBeVisible();await page.getByRole('tab',{name:'Adjustments & Debt',exact:true}).click();await page.getByRole('button',{name:'REFUND_ADJUSTMENT · refund_adjustment-vendor-a',exact:true}).click();await expect(page.getByRole('region',{name:'Exact financial source detail'})).toContainText('380,00 TRY');await expect(page.getByRole('navigation',{name:'Admin tools'})).toHaveCount(0);await page.getByRole('button',{name:'Settlement settlement-vendor-a',exact:true}).click();await expect(page.getByRole('region',{name:'Order-based Settlement details'})).toContainText('8.020,00 TRY');await page.screenshot({path:evidence?`${evidence}/wp4-vendor-source-detail.png`:info.outputPath('wp4-vendor.png'),fullPage:true});expect(allRequests.filter(r=>r.method!=='GET')).toEqual([]);expect(errors).toEqual([]);if(evidence)writeFileSync(`${evidence}/wp4-vendor-network.json`,JSON.stringify({requests,allRequests,errors,synthetic:true},null,2));
});

for(const role of ['admin','vendor']as const)test(`R02B ${role} complete registry navigation search filters retry exact detail and narrow layout`,async({page,baseURL},info)=>{
 const {financialSourceFixture,financialSourceRegistryFixture,settlementDetailFixture}=await import('../support/finance-position-ui-fixtures');const {integrated,allRequests,errors,consoleErrors}=await installIntegratedFinanceFixtures(page,baseURL!);integrated.role=role;let failNext=false;const network:Array<{path:string;vendor:string;rows:number;query:unknown}>=[];
 await page.route(new URL(baseURL!).origin+'/api/finance/{settlements,obligations}**',async route=>{
  const req=route.request(),u=new URL(req.url()),v=req.headers()['x-vendor-id'];if(req.method()!=='GET'||!v)throw Error('R02B ordinary registry requires verified scoped GET');const source=u.pathname.includes('obligations'),kind=source?'sources':'settlements',base=source?'/api/finance/obligations':'/api/finance/settlements';
  if(u.pathname!==base){if(source){const d=financialSourceFixture(v,role==='admin'?'ADMIN':'VENDOR');d.reference.id=decodeURIComponent(u.pathname.split('/').at(-1)!);d.amounts.reference={...d.reference};return route.fulfill({json:d});}const d=settlementDetailFixture(v);d.settlementId=decodeURIComponent(u.pathname.split('/').at(-1)!);return route.fulfill({json:d});}
  const input=Object.fromEntries(u.searchParams),request=registryRequest(kind,input),cursor=u.searchParams.get('cursor');if(failNext&&cursor){failNext=false;return route.fulfill({status:503,json:{message:'Synthetic failed Next request'}});}
  const ids=Array.from({length:101},(_,i)=>(source?'source-':'settlement-')+v+'-'+String(i).padStart(3,'0'));const matches=ids.filter(id=>!request.query.q||id.includes(request.query.q)),offset=cursor?Number(cursor.replace('cursor-','')):0,visible=matches.slice(offset,offset+50),next=offset+50<matches.length?'cursor-'+(offset+50):null;
  const meta={requestCursor:cursor,nextCursor:next,totalRecords:101,matchingCount:matches.length,query:request.query},coverage={limit:50,returned:visible.length,hasMore:Boolean(next),complete:false};let data:unknown;
  if(source){const r=financialSourceRegistryFixture(v,role==='admin'?'ADMIN':'VENDOR');r.page=meta;r.coverage={...coverage,totalSourceRecords:101};r.sources=visible.map(id=>{const d=financialSourceFixture(v,role==='admin'?'ADMIN':'VENDOR');d.reference.id=id;d.amounts.reference={...d.reference};return d;});data=r;}
  else data={version:1,asOf:'2026-12-14T00:00:00Z',vendorId:v,readOnly:true,page:meta,coverage,settlements:visible.map(id=>({...settlementDetailFixture(v),settlementId:id}))};
  network.push({path:u.pathname+u.search,vendor:v,rows:visible.length,query:meta});return route.fulfill({json:data});
 });
 await page.goto('/finance');if(role==='admin')await chooseIntegratedVendor(page,'Vendor A');
 for(const source of [false,true]){await page.getByRole('tab',{name:source?'Adjustments & Debt':'Settlements',exact:true}).click();const panel=page.getByRole('region',{name:source?'Financial source history':'Vendor Settlements',exact:true}),prefix=source?'source-':'settlement-',button=(i:number)=>panel.getByRole('button',{name:source?'REFUND_ADJUSTMENT · '+prefix+'vendor-a-'+String(i).padStart(3,'0'):prefix+'vendor-a-'+String(i).padStart(3,'0'),exact:true});
  await expect(button(0)).toBeVisible();await expect(panel.getByRole('status')).toContainText('101 matching / 101 authorized');expect(await panel.getByRole('button',{name:new RegExp(source?'^REFUND_ADJUSTMENT · source-':'^settlement-vendor-a-')}).count()).toBe(50);await button(0).click();await expect(page.getByRole('region',{name:source?'Exact financial source detail':'Order-based Settlement details',exact:true})).toBeVisible();
  failNext=true;await panel.getByRole('button',{name:'Next',exact:true}).click();await expect(panel.getByRole('alert')).toContainText('confirmed page remains visible');await expect(button(0)).toBeVisible();await expect(panel.getByRole('button',{name:'Previous'})).toBeDisabled();await panel.getByRole('button',{name:'Retry page'}).click();await expect(button(50)).toBeVisible();await panel.getByRole('button',{name:'Next',exact:true}).click();await expect(button(100)).toBeVisible();await expect(panel.getByRole('button',{name:'Next',exact:true})).toBeDisabled();await button(100).click();await panel.getByRole('button',{name:'Previous'}).click();await expect(button(50)).toBeVisible();await panel.getByRole('button',{name:'Previous'}).click();await expect(button(0)).toBeVisible();
  await panel.getByRole('textbox',{name:'Search all authorized references'}).fill(prefix+'vendor-a-100');await panel.getByRole('button',{name:'Apply',exact:true}).click();await expect(button(100)).toBeVisible();await expect(panel.getByRole('status')).toContainText('1 matching / 101 authorized');await panel.getByRole('button',{name:'Clear',exact:true}).click();await expect(button(0)).toBeVisible();await panel.getByRole('button',{name:'Refresh',exact:true}).click();await expect(button(0)).toBeVisible();await page.setViewportSize({width:390,height:844});await page.screenshot({path:evidence?`${evidence}/r02b-${role}-${source?'sources':'settlements'}-narrow.png`:info.outputPath(kindName(source)+'.png'),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.setViewportSize({width:1280,height:900});
 }
 if(role==='admin'){await chooseIntegratedVendor(page,'Vendor B');await page.getByRole('tab',{name:'Adjustments & Debt',exact:true}).click();await expect(page.getByRole('button',{name:'REFUND_ADJUSTMENT · source-vendor-b-000',exact:true})).toBeVisible();await expect(page.getByRole('region',{name:'Exact financial source detail',exact:true})).toHaveCount(0);await chooseIntegratedVendor(page,'Vendor A');await page.getByRole('tab',{name:'Adjustments & Debt',exact:true}).click();await expect(page.getByRole('button',{name:'REFUND_ADJUSTMENT · source-vendor-a-000',exact:true})).toBeVisible();}
 expect(errors).toEqual([]);expect(allRequests.filter(x=>x.method!=='GET')).toHaveLength(0);if(evidence)writeFileSync(`${evidence}/r02b-${role}-network.json`,JSON.stringify({network,allRequests,errors,consoleErrors,syntheticHTTPOnly:true},null,2));
});
function kindName(source:boolean){return source?'sources':'settlements';}

test('R02B delayed registry pages cannot survive A-B-A cross-tab or session invalidation',async({page,context,baseURL},info)=>{
 const {financialSourceRegistryFixture}=await import('../support/finance-position-ui-fixtures');const {errors,allRequests}=await installIntegratedFinanceFixtures(page,baseURL!);let gate:Promise<void>|null=null,release!:()=>void,reached!:()=>void;let start=()=>{};
 await page.route(new URL(baseURL!).origin+'/api/finance/obligations**',async route=>{const u=new URL(route.request().url()),v=route.request().headers()['x-vendor-id']!;if(gate&&v==='vendor-a'){start();await gate;}const r=financialSourceRegistryFixture(v);r.page.query=registryRequest('sources',Object.fromEntries(u.searchParams)).query;await route.fulfill({json:r});});
 await page.goto('/admin/finance/refund-adjustments');await chooseIntegratedVendor(page,'Vendor A');await expect(page.getByRole('button',{name:'REFUND_ADJUSTMENT · refund_adjustment-vendor-a',exact:true})).toBeVisible();const ready=new Promise<void>(r=>reached=r);start=reached;gate=new Promise<void>(r=>release=r);const source=page.getByRole('region',{name:'Financial source history',exact:true});await source.getByRole('button',{name:'Refresh',exact:true}).click();await ready;await chooseIntegratedVendor(page,'Vendor B');await expect(page.getByRole('button',{name:'REFUND_ADJUSTMENT · refund_adjustment-vendor-b',exact:true})).toBeVisible();release();gate=null;await expect(page.getByRole('button',{name:'REFUND_ADJUSTMENT · refund_adjustment-vendor-a',exact:true})).toHaveCount(0);await chooseIntegratedVendor(page,'Vendor A');await expect(page.getByRole('button',{name:'REFUND_ADJUSTMENT · refund_adjustment-vendor-a',exact:true})).toBeVisible();
 const second=await context.newPage();await second.route('**/scope-signal',route=>route.fulfill({body:'<!doctype html><title>Local signal</title>',contentType:'text/html'}));await second.goto('/scope-signal');await second.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-vendor-id'));await expect(source).toHaveCount(0);await second.evaluate(()=>localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-b'));await expect(page.getByRole('button',{name:'REFUND_ADJUSTMENT · refund_adjustment-vendor-b',exact:true})).toBeVisible();await second.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-user'));await expect(page.getByRole('button',{name:'REFUND_ADJUSTMENT · refund_adjustment-vendor-b',exact:true})).toHaveCount(0);await page.screenshot({path:evidence?`${evidence}/r02b-session-invalidated.png`:info.outputPath('session-invalidated.png'),fullPage:true});await second.close();expect(errors).toEqual([]);expect(allRequests.filter(r=>r.method!=='GET')).toHaveLength(0);if(evidence)writeFileSync(`${evidence}/r02b-context-network.json`,JSON.stringify({allRequests,errors,syntheticHTTPOnly:true},null,2));
});

async function installR03Fixtures(page:import('@playwright/test').Page,baseURL:string){
 const shared=await installIntegratedFinanceFixtures(page,baseURL),seen:Array<{path:string;vendor:string;rows:number}>=[];const state={fail:false};
 type Batch=import('../../src/lib/api/contracts').PayoutBatch;type Adjustment=import('../../src/features/finance/refundAdjustmentsApi').RefundAdjustmentRecord;
 const payout=(v:string,i:number):Batch=>({id:'r03-payout-'+v+'-'+String(i).padStart(3,'0'),vendorId:v,status:'draft',grossAmount:'1000.00',commissionAmount:'0.00',commissionVatAmount:'0.00',shippingDeductionAmount:'0.00',refundAmount:'0.00',correctionCreditAmount:'0.00',correctionDeductionAmount:'0.00',netAmount:'1000.00',currency:'TRY',createdByUserId:'synthetic-admin',paidAt:null,paidByUserId:null,paymentReference:null,internalNote:null,createdAt:'2026-07-01T09:00:00Z',updatedAt:'2026-07-01T10:00:00Z',lineCount:1});
 const adjustment=(v:string,i:number):Adjustment=>({id:'r03-adjustment-'+v+'-'+i,refundRecordId:'refund-'+i,refundFinanceLedgerEntryId:'refund-ledger-'+i,vendorId:v,originalOrderId:'order-'+i,originalSettlementApprovalId:null,originalSettlementApprovalLineId:null,originalSettlementCommissionInvoiceId:null,status:'pending',amountMinor:100000,originalAmountMinor:100000,appliedAmountMinor:0,remainingAmountMinor:100000,currencyCode:'TRY',reason:'Existing refund deduction',createdAt:'2026-07-01T09:00:00Z',updatedAt:'2026-07-01T10:00:00Z',appliedSettlementApprovalId:null,appliedSettlementApprovalLineId:null,blockedReason:null,createdBy:'synthetic-admin',applications:[],events:[],references:{orderLabel:'Order #'+(9000+i),refundLabel:'Refund #'+i,originalSettlementLabel:null,originalCommissionInvoiceLabel:null}});
 const summary={outstandingDebtMinor:10100,totalDebtCreatedMinor:10100,totalDebtOffsetMinor:0,remainingDebtMinor:10100,lastDebtActivityAt:'2026-07-01T09:00:00Z'};
 const event=(v:string,i:number)=>({id:'r03-event-'+v+'-'+String(i).padStart(3,'0'),createdAt:'2026-07-01T09:00:00Z',type:'VENDOR_DEBT_CREATED',label:'Debt Created',vendorId:v,vendorName:v==='vendor-a'?'Vendor A':'Vendor B',orderNumber:'#'+(9000+i),shopifyOrderId:'order-'+i,orderCreatedAt:null,refundReference:'refund-'+i,refundRecordId:null,payoutBatchId:null,payoutBatchStatus:null,itemCount:0,productCount:0,products:[],amountMinor:-100,debtAmountMinor:100,remainingDebtAfterEventMinor:(i+1)*100,sourceReference:'source-'+i,financeLedgerEntryId:null,calculation:{refundMinor:null,commissionReversalMinor:null,commissionVatReversalMinor:null,vendorDebtMinor:null,debtOffsetMinor:null,formula:null}});
 await page.route(new URL(baseURL).origin+'/api/**',async route=>{const req=route.request(),u=new URL(req.url()),v=u.searchParams.get('vendorId')??req.headers()['x-vendor-id'];if(!v)return route.fallback();const p=u.pathname,payment=p==='/api/admin/payout-batches',refund=p==='/api/admin/finance/refund-adjustments',debt=p==='/api/finance/vendor-debt-history';if(req.method()!=='GET')return route.fallback();
  if(p.startsWith('/api/admin/payout-batches/r03-payout-')){const i=Number(p.split('-').at(-1));return route.fulfill({json:payout(v,i)});}if(p.startsWith('/api/admin/finance/refund-adjustments/r03-adjustment-'))return route.fulfill({json:{adjustment:adjustment(v,Number(p.split('-').at(-1)))}});if(p.startsWith('/api/finance/vendor-debt-history/r03-event-'))return route.fulfill({json:{scope:{vendorId:v},summary,event:event(v,Number(p.split('-').at(-1)))}});
  if(!payment&&!refund&&!debt)return route.fallback();if(u.searchParams.get('pagination')!=='keyset')throw Error('Known ordinary history consumer did not migrate');if(state.fail&&u.searchParams.get('cursor')){state.fail=false;return route.fulfill({status:503,json:{message:'Synthetic failed history Next'}});}let data:any;
  if(payment){const ready={summary:{grossSales:'1000.00',refunds:'0.00',netRevenue:'1000.00',platformFee:'0.00',payoutEstimate:'1000.00',payoutStatus:'ready'},payoutBatchSummary:{eligibleRowCount:1,eligibleNetAmount:'1000.00',blockedRowCount:0,latestBatch:null},records:[]};data=paymentHistoryFixture(v,Array.from({length:101},(_,i)=>payout(v,i)),ready as any,Object.fromEntries(u.searchParams),v==='vendor-a'?'Vendor A':'Vendor B');}
  else if(refund)data=adjustmentHistoryFixture(v,Array.from({length:251},(_,i)=>adjustment(v,i)),Object.fromEntries(u.searchParams),v==='vendor-a'?'Vendor A':'Vendor B');
  else{const offsets=u.searchParams.get('view')==='offsets',all=Array.from({length:101},(_,i)=>offsets?{id:'r03-offset-'+v+'-'+String(i).padStart(3,'0'),createdAt:'2026-07-01T09:00:00Z',payoutBatchId:'payout-'+i,payoutBatchStatus:'PAID',offsetAmountMinor:100,remainingDebtAfterEventMinor:10000-i*100}:event(v,i)),q=u.searchParams.get('q')??'',matching=all.filter(e=>!q||[e.id,e.payoutBatchId,...('sourceReference'in e?[e.sourceReference,e.orderNumber,e.shopifyOrderId,e.refundReference]:[])].some(r=>typeof r==='string'&&r.toLowerCase().includes(q))),offset=Number(u.searchParams.get('cursor')??0);data={scope:{vendorId:v,audience:shared.integrated.role==='admin'?'ADMIN':'VENDOR'},asOf:new Date().toISOString(),summary,page:{requestCursor:u.searchParams.get('cursor'),nextCursor:offset+50<matching.length?String(offset+50):null,totalRecords:101,matchingCount:matching.length,query:{q}},...(offsets?{offsets:matching.slice(offset,offset+50)}:{events:matching.slice(offset,offset+50)})};}
  seen.push({path:p+u.search,vendor:v,rows:payment?data.items.length+Number(Boolean(data.ready)):refund?data.records.length:debt&&u.searchParams.get('view')==='events'?data.events.length:data.offsets.length});return route.fulfill({json:data});
 });return {...shared,r03State:state,r03Requests:seen};
}

test('R03B Admin full payment and Adjustment pages Ready counting retry older exact selection and scope change',async({page,context,baseURL},info)=>{
 const {r03State:state,r03Requests:requests,allRequests,errors}=await installR03Fixtures(page,baseURL!);await page.goto('/admin/finance/payment-preparation');await chooseIntegratedVendor(page,'Vendor A');const work=page.getByRole('region',{name:'Selected Vendor payment working area'});await expect(work).toContainText('102 matching / 102 authorized');expect(await work.locator('.payment-preparation-table [role="button"]').count()).toBe(50);await expect(work).toContainText('Preparation estimate');await expect(work.getByLabel('Payment preparation detail panel')).toContainText('Estimate only, not a complete payment quote');await expect(work.getByLabel('Payment preparation detail panel')).not.toContainText('Missing payment evidence');state.fail=true;await work.getByRole('button',{name:'Next',exact:true}).click();await expect(work).toContainText('confirmed page remains visible');await work.getByRole('button',{name:'Retry page'}).click();await expect(work).not.toContainText('Preparation estimate');await work.getByRole('button',{name:'Next',exact:true}).click();await expect(work.locator('.payment-preparation-table [role="button"]')).toHaveCount(2);await expect(work.getByRole('button',{name:'Next',exact:true})).toBeDisabled();await work.locator('.payment-preparation-table [role="button"]').last().click();await expect.poll(()=>allRequests.filter(r=>r.path.includes('/admin/payout-batches/r03-payout-vendor-a-100')).length).toBeGreaterThan(0);await work.getByRole('button',{name:'Mark for Review',exact:true}).click();await switchPaymentContextDuringConfirmation(page,context,'vendor-b');await expect(work).toContainText('Vendor B');
 await page.goto('/admin/finance/refund-adjustments');const refund=page.getByRole('region',{name:'Selected Vendor refund working area'});await expect(refund).toContainText('251 matching / 251 authorized');await refund.getByPlaceholder('Vendor, order, refund').fill('9250');await expect(refund).toContainText('1 matching / 251 authorized');await expect(refund).toContainText('Order #9250');await page.setViewportSize({width:390,height:844});await page.screenshot({path:evidence?`${evidence}/r03b-admin-refund-narrow.png`:info.outputPath('refund-narrow.png'),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);expect(allRequests.filter(r=>r.method!=='GET')).toHaveLength(0);expect(errors).toEqual([]);if(evidence)writeFileSync(`${evidence}/r03b-admin-network.json`,JSON.stringify({requests,allRequests,errors,syntheticHTTPOnly:true},null,2));
});
for(const role of ['admin','vendor']as const)test(`R03B ${role} independent Debt event and Vendor-wide offset traversal reference search detail`,async({page,baseURL},info)=>{
 const {integrated,r03Requests:requests,allRequests,errors}=await installR03Fixtures(page,baseURL!);integrated.role=role;await page.goto('/finance');if(role==='admin')await chooseIntegratedVendor(page,'Vendor A');await page.getByRole('tab',{name:'Transactions',exact:true}).click();const area=page.getByRole('region',{name:'Complete Debt and offset history'}),offsets=page.getByRole('region',{name:'Vendor-wide offset history'}),events=area.locator(':scope > [aria-label="History pagination"]');await expect(area).toContainText('101 matching / 101 authorized');await events.getByRole('button',{name:'Next',exact:true}).click();await expect.poll(()=>requests.filter(r=>r.path.includes('view=events')&&r.path.includes('cursor=50')).length).toBeGreaterThan(0);await offsets.getByRole('button',{name:'Next',exact:true}).click();await expect.poll(()=>requests.filter(r=>r.path.includes('view=offsets')&&r.path.includes('cursor=50')).length).toBeGreaterThan(0);await area.getByRole('textbox',{name:'Search Debt references'}).fill('r03-event-vendor-a-100');await expect(events).toContainText('1 matching / 101 authorized');await expect.poll(()=>allRequests.filter(r=>r.path.includes('/vendor-debt-history/r03-event-vendor-a-100')).length).toBeGreaterThan(0);await expect(area).toContainText('UNKNOWN');await offsets.getByRole('textbox',{name:'Search offset references'}).fill('r03-offset-vendor-a-100');await expect(offsets).toContainText('1 matching / 101 authorized');await page.setViewportSize({width:390,height:844});await page.screenshot({path:evidence?`${evidence}/r03b-${role}-debt-narrow.png`:info.outputPath('debt-narrow.png'),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);expect(allRequests.filter(r=>r.method!=='GET')).toHaveLength(0);expect(errors).toEqual([]);if(evidence)writeFileSync(`${evidence}/r03b-${role}-debt-network.json`,JSON.stringify({requests,allRequests,errors,syntheticHTTPOnly:true},null,2));
});

test('R04B recorded inspection complete rows exact scope and historical evidence',async({page,context,baseURL},info)=>{
 const {allRequests,errors}=await installIntegratedFinanceFixtures(page,baseURL!);
 await page.route('**/api/admin/finance/settlement-approvals/approval-*',async route=>{
  const path=new URL(route.request().url()).pathname;if(path.endsWith('/readiness')||path.endsWith('/cancellation-eligibility'))return route.fallback();
  if(route.request().method()!=='GET')return route.fallback();const id=path.split('/').at(-1)!,v=id.includes('vendor-b')?'vendor-b':'vendor-a';
  await route.fulfill({json:{ok:true,writesPerformed:false,id,vendorId:v,status:'draft',createdAt:'2026-06-10T09:00:00Z',approvedAt:null,cancelledAt:null,approvedBy:null,cancelledBy:null,notes:null,periodStart:null,periodEnd:null,currency:'TRY',grossSalesMinor:123456,refundTotalMinor:0,commissionMinor:12345,commissionVatMinor:2469,netPayableMinor:108642,sourceSnapshotJson:{},lines:Array.from({length:350},(_,i)=>({id:`inspect-line-${v}-${i}`,financeLedgerEntryId:`inspect-ledger-${v}-${i}`,lineType:'SALE',amountMinor:123456,commissionMinor:12345,commissionVatMinor:2469,payableImpactMinor:108642,sourceSnapshotJson:{},storedSettlementStatus:null,derivedSettlementStatus:'unknown',payoutStatus:null,eligibilityDecision:'included',eligibilityReason:'Eligibility explanation unavailable.'}))}});
 });
 await page.goto('/admin/finance/settlement-approvals?approvalId=approval-vendor-a');await chooseIntegratedVendor(page,'Vendor A');await expect.poll(()=>allRequests.filter(r=>r.path==='/api/admin/finance/settlement-approvals/approval-vendor-a').length).toBeGreaterThan(0);
 const section=page.getByRole('group',{name:'Recorded Financial Inspection',exact:true});await expect(section).toBeVisible();await section.locator('summary').click();await expect(section).toContainText('350 returned lines');const rows=section.locator('[data-recorded-line]');await expect(rows).toHaveCount(350);
 const ids=await rows.evaluateAll(xs=>xs.map(x=>x.getAttribute('data-recorded-line')));expect(ids).toEqual(Array.from({length:350},(_,i)=>`inspect-line-vendor-a-${i}`));await expect(section).toContainText('not current eligibility');await expect(section).toContainText('provenance');await expect(section).toContainText('TRY 1,086.42');await page.screenshot({path:`${evidence}/r04b-after-expanded.png`,fullPage:true});await section.locator('summary').click();await expect(rows.first()).not.toBeVisible();await section.locator('summary').click();await expect(rows.first()).toBeVisible();await page.setViewportSize({width:390,height:844});await rows.first().scrollIntoViewIfNeeded();await page.screenshot({path:`${evidence}/r04b-after-narrow-card.png`,fullPage:false});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await chooseIntegratedVendor(page,'Vendor B');await expect(page.getByText('inspect-ledger-vendor-a-349',{exact:true})).toHaveCount(0);
 await page.goto('/admin/finance/settlement-approvals?approvalId=approval-vendor-b');const b=page.getByRole('group',{name:'Recorded Financial Inspection',exact:true});await expect(b).toBeVisible();await expect(b).not.toHaveAttribute('open');await b.locator('summary').click();await expect(b).toContainText('inspect-ledger-vendor-b-349');await chooseIntegratedVendor(page,'Vendor A');await page.goto('/admin/finance/settlement-approvals?approvalId=approval-vendor-a');const a=page.getByRole('group',{name:'Recorded Financial Inspection',exact:true});await expect(a).toBeVisible();await expect(a).not.toHaveAttribute('open');await a.locator('summary').click();await expect(a).not.toContainText('inspect-ledger-vendor-b-349');
 const other=await context.newPage();await other.route('**/scope-signal',route=>route.fulfill({body:'<!doctype html><title>Local signal</title>',contentType:'text/html'}));await other.goto('/scope-signal');await other.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-user'));await expect(a).toHaveCount(0);await other.close();await expect(page.getByRole('button',{name:'Preview Settlement',exact:true})).toHaveCount(0);await expect(page.getByText('Advanced Details',{exact:true})).toHaveCount(0);expect(allRequests.filter(r=>r.method!=='GET')).toHaveLength(0);expect(allRequests.some(r=>r.path.endsWith('/audit'))).toBe(false);expect(errors).toEqual([]);if(evidence)writeFileSync(`${evidence}/r04b-network.json`,JSON.stringify({allRequests,errors,syntheticHTTPOnly:true},null,2));
});

// R04C: real frontend transport, intercepted local HTTP, no financial writers.
test('R04C financial review complete reasons guidance and isolated delayed responses',async({page,baseURL},info)=>{
  const {readFileSync}=await import('node:fs');
  const dir=evidence;
  const before=false;
  const source=JSON.parse(readFileSync(fixturePath('pg16-75-reasons.json'),'utf8'));
  const original=JSON.parse(readFileSync(fixturePath('pg16-original-reproduction.json'),'utf8')).result;
  let mode='required';let release!:()=>void;let reached!:()=>void;
  let gate:Promise<void>|null=null;let started:Promise<void>|null=null;
  const requests:Array<{path:string;method:string;status:number}>=[];const errors:string[]=[];const consoleMessages:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')consoleMessages.push(m.text());});
  await page.addInitScript(()=>{
    localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({email:'r04c@example.test',name:'R04C Admin',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));
    localStorage.setItem('vendor-dashboard.current-vendor-id','vendor-a');
  });
  await page.route(new URL(baseURL!).origin+'/api/**',async route=>{
    const request=route.request(),u=new URL(request.url());let body:unknown={};let status=200;
    if(request.method()!=='GET'){requests.push({path:u.pathname,method:request.method(),status:403});return route.fulfill({status:403,json:{message:'Mutations intercepted'}});}
    if(u.pathname==='/api/auth/me')body={user:{id:'r04c-admin',email:'r04c@example.test',name:'R04C Admin',role:'admin',status:'active',vendorAccess:[]}};
    else if(u.pathname==='/api/admin/vendors')body={vendors:[{vendorId:'vendor-a',vendorName:'Vendor A',statusLabel:'Active'}],hasMore:false,nextCursor:null,generatedAt:'2026-12-15T00:00:00Z',filters:{search:null,status:'all',limit:50}};
    else if(u.pathname==='/api/admin/vendors/vendor-a/status')body={vendorId:'vendor-a',vendorName:'Vendor A',status:'active',restricted:false,restrictionReason:null};
    else if(u.pathname==='/api/admin/reconciliation/canonical/summary')body={lastRun:null};
    else if(u.pathname==='/api/health')body={ok:true,status:'ok',service:'synthetic-local',timestamp:'2026-12-15T00:00:00Z',dbReachable:true,migrationsReachable:true};
    else if(u.pathname==='/api/admin/observability/summary')body={health:'ok',generatedAt:'2026-12-15T00:00:00Z',windows:[],retryPressure:{retryScheduled:0,retrying:0,deadLetterReady:0,permanentlyFailed:0,pressureScore:0},reconciliation:{pending:0,processing:0,completed24h:0,failed24h:0,scheduled:0,staleStateCount:0},webhookHealth:{received:0,processing:0,processed24h:0,failed24h:0,successRate24h:null},staleStates:{stuckReceived:0,fulfillmentSyncFailures:0,missingPayload:0,staleAllocations:0,scheduledReconciliationJobs:0,total:0},notes:[]};
    else if(/\/admin\/diagnostics\/orders\/.+\/state$/.test(u.pathname)){
      const captured=mode;
      if(captured==='delayed'&&gate){reached();await gate;}
      if(captured==='error'){status=503;body={message:'Complete review snapshot unavailable'};}
      else if(before)body=original;
      else {const data=structuredClone(source);if(captured==='clear'||u.pathname.includes('other')){data.financeState.financeReviewRequired=false;data.financeState.reviewReasons=[];data.projectionExplanation.finance={label:'Current ledger state',reasons:[]};}if(u.pathname.includes('other'))data.orderIdentity.orderNumber='#other';if(captured==='legacy'){delete data.financeState.reviewEvaluation;delete data.financeState.reviewReasons;}body=data;}
    }else if(u.pathname.endsWith('/webhooks'))body={summary:{total:0,received:0,processed:0,failed:0,duplicates:0,needsAttention:0},events:[]};
    else if(u.pathname.endsWith('/sync-events'))body={items:[]};
    else if(u.pathname.endsWith('/reconciliation'))body={summary:{stuckReceived:0,processingReviewRequiredCount:0,failedWebhooks:0,fulfillmentSyncFailures:0,missingPayload:0,staleAllocations:0,scheduledReconciliationJobs:0,missingShopifyOrders:0,total:0},items:[]};
    else {status=404;body={message:'Unrelated diagnostics fixture unavailable'};}
    requests.push({path:u.pathname,method:request.method(),status});await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  });
  const inspect=async(number:string)=>{await page.getByLabel('Order number',{exact:true}).fill(number);await page.getByRole('button',{name:'Inspect',exact:true}).click();};
  await page.goto('/admin/diagnostics');await inspect('r04c');
  if(before){await expect(page.getByText('Not required',{exact:true})).toBeVisible();await page.getByText('Finance and payment safety',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:`${dir}/browser-before.png`});}
  else {
    await expect(page.getByText('Financial review: Required',{exact:true})).toBeVisible();
    const reasons=page.getByLabel('Complete financial review reasons');await expect(reasons.getByRole('heading')).toHaveCount(75);await expect(reasons.getByText('Reason 74',{exact:true})).toBeVisible();
    await expect(page.getByText('Complete persisted history navigation is separate from current-state summaries and financial review reasons.',{exact:true})).toBeVisible();await expect(page.getByRole('region',{name:'General signal history',exact:true})).toBeVisible();
    await page.getByText('Finance and payment safety',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:`${dir}/browser-required.png`});
    await page.setViewportSize({width:390,height:844});await reasons.getByRole('heading').first().scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.screenshot({path:`${dir}/browser-narrow.png`});await page.setViewportSize({width:1280,height:900});
    mode='clear';await inspect('clear');await expect(page.getByText('Financial review: Not required',{exact:true})).toBeVisible();await expect(page.getByText('No applicable financial review conditions detected. This does not constitute payment approval.',{exact:true})).toBeVisible();await page.screenshot({path:`${dir}/browser-clear.png`});
    mode='legacy';await inspect('legacy');await expect(page.getByText('Financial review: Unable to verify',{exact:true})).toBeVisible();await page.screenshot({path:`${dir}/browser-unavailable-contract.png`});
    mode='error';await inspect('error');await expect(page.getByText(/Financial review: Unable to verify. Complete review snapshot unavailable/)).toBeVisible();await expect(page.getByLabel('Complete financial review reasons')).toHaveCount(0);await page.screenshot({path:`${dir}/browser-error.png`});
    mode='delayed';gate=new Promise<void>(r=>release=r);started=new Promise<void>(r=>reached=r);await inspect('delayed');await started;
    await expect(page.getByText('Inspecting order state',{exact:true})).toBeVisible();
    // Existing Inspect button prevents submission while loading; use navigation to abandon this request.
    await page.goto('/admin/diagnostics');mode='clear';await inspect('other');await expect(page.getByText('Financial review: Not required',{exact:true})).toBeVisible();release();await expect(page.getByText('Financial review: Required',{exact:true})).toHaveCount(0);await expect(page.getByRole('heading',{name:'#other',exact:true})).toBeVisible();await page.screenshot({path:`${dir}/browser-isolated.png`});
  }
  expect(requests.filter(x=>x.method!=='GET')).toEqual([]);expect(errors).toEqual([]);
  writeFileSync(`${dir}/browser-${before?'before':'after'}-network.json`,JSON.stringify({requests,pageErrors:errors,consoleMessages,syntheticHTTP:true},null,2));
});

// R04D keeps existing production metadata page size20; synthetic transport uses verified period identities.
test('R04D complete period discovery retry older selection and Vendor isolation',async({page,baseURL},info)=>{
 const {readFileSync}=await import('node:fs');const dir=evidence;
 const periods=JSON.parse(readFileSync(fixturePath('pg16-601-final-traversal.json'),'utf8')).actual as Array<{value:string;label:string}>;
 const {allRequests,errors}=await installIntegratedFinanceFixtures(page,baseURL!);
 const trace:Array<{vendor:string;cursor:string|null;keys:string[];status:number}>=[];
 let fail=true,delay=false,release!:()=>void,reached!:()=>void;let gate:Promise<void>|null=null,started:Promise<void>|null=null;
 await page.route('**/api/admin/finance/settlement-approvals/periods?*',async route=>{
  const u=new URL(route.request().url()),v=u.searchParams.get('vendorId')!,cursor=u.searchParams.get('cursor');
  expect(u.searchParams.get('limit')).toBe('20');
  if(cursor&&fail){fail=false;trace.push({vendor:v,cursor,keys:[],status:503});return route.fulfill({status:503,json:{message:'Synthetic period continuation unavailable'}});}
  if(cursor&&v==='vendor-b'&&delay&&gate){reached();await gate;}
  const offset=cursor?Number(cursor):0;const rows=periods.slice(offset,offset+20).map(p=>v==='vendor-b'?{value:'B-'+p.value,label:'Vendor B '+p.label}:p);const next=offset+20<periods.length?String(offset+20):null;
  trace.push({vendor:v,cursor,keys:rows.map(x=>x.value),status:200});return route.fulfill({json:{ok:true,writesPerformed:false,vendorId:v,periods:rows,hasMore:Boolean(next),nextCursor:next}});
 });
 await page.route('**/api/admin/finance/settlement-approvals?*',async route=>{
  const u=new URL(route.request().url()),v=u.searchParams.get('vendorId')!,key=u.searchParams.get('periodKey');
  if(!key)return route.fallback();
  return route.fulfill({json:{ok:true,writesPerformed:false,vendorId:v,approvals:[{
    id:'approval-'+v,vendorId:v,status:'draft',currency:'TRY',createdAt:'2030-01-01T00:00:00Z',approvedAt:null,
    grossSalesMinor:100000,netPayableMinor:88000,lineCount:1,scheduledPeriodEnd:key+'T00:00:00Z',
  }],hasMore:false,nextCursor:null}});
 });
 const choosePeriodVendor=async(name:string)=>{await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:new RegExp(name)}).click();};
 await page.goto('/admin/finance/settlement-approvals');await choosePeriodVendor('Vendor A');
 const select=page.getByRole('combobox',{name:'Settlement Period',exact:true});await expect(select.locator('option')).toHaveCount(21);
 await page.getByRole('button',{name:'Load More Periods',exact:true}).click();await expect(page.getByRole('alert')).toContainText('Synthetic period continuation unavailable');await page.screenshot({path:`${dir}/periods-retry.png`,fullPage:true});
 await page.getByRole('button',{name:'Retry periods',exact:true}).click();await expect(select.locator('option')).toHaveCount(41);
 await page.getByRole('button',{name:'Load More Periods',exact:true}).click();await expect(select.locator('option')).toHaveCount(61);
 await page.getByRole('button',{name:'Load More Periods',exact:true}).click();await expect(select.locator('option')).toHaveCount(62);await expect(page.getByRole('button',{name:'Load More Periods',exact:true})).toHaveCount(0);
 const values=await select.locator('option').evaluateAll(nodes=>nodes.map(n=>(n as HTMLOptionElement).value));expect(new Set(values).size).toBe(62);expect(values.slice(1)).toEqual(periods.map(x=>JSON.stringify([x.value])));
 const older=periods.at(-1)!;await select.selectOption(JSON.stringify([older.value]));await expect.poll(()=>allRequests.filter(x=>{const u=new URL('http://local'+x.path);return u.pathname==='/api/admin/finance/settlement-approvals'&&u.searchParams.get('periodKey')===older.value;}).length).toBeGreaterThan(0);await expect(select).toHaveValue(JSON.stringify([older.value]));await expect(page.locator('.settlement-review-table')).toContainText(older.label);
 await page.screenshot({path:`${dir}/periods-complete-older-selected.png`,fullPage:true});
 expect(allRequests.filter(x=>{const u=new URL('http://local'+x.path);return u.pathname==='/api/admin/finance/settlement-approvals'&&u.searchParams.has('cursor');})).toHaveLength(0);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.screenshot({path:`${dir}/periods-narrow.png`,fullPage:true});await page.setViewportSize({width:1280,height:900});
 await choosePeriodVendor('Vendor B');await expect(select.locator('option')).toHaveCount(21);expect(await select.locator('option').evaluateAll(nodes=>nodes.slice(1).every(n=>(n as HTMLOptionElement).value.includes('B-')))).toBe(true);
 delay=true;gate=new Promise<void>(r=>release=r);started=new Promise<void>(r=>reached=r);await page.getByRole('button',{name:'Load More Periods',exact:true}).click();await started;await expect(page.getByText('Loading settlement periods...',{exact:true})).toBeVisible();
 await choosePeriodVendor('Vendor A');await expect(select.locator('option')).toHaveCount(21);release();await expect(select.locator('option')).toHaveCount(21);expect(await select.locator('option').evaluateAll(nodes=>nodes.every(n=>!(n as HTMLOptionElement).value.includes('B-')))).toBe(true);await page.screenshot({path:`${dir}/periods-delayed-isolation.png`,fullPage:true});
 expect(errors).toEqual([]);expect(allRequests.filter(x=>x.method!=='GET')).toHaveLength(0);writeFileSync(`${dir}/browser-network.json`,JSON.stringify({trace,allRequests,errors,syntheticHTTP:true,productionPageSize:20,metadataIndependentOfRecordPagination:true},null,2));
});

// R04F: existing Order workspace, actual frontend transport, all mutations intercepted.
test('R04F scoped Order financial discovery and preserved legacy alias boundary',async({page,context,baseURL},info)=>{
 const {readFileSync}=await import('node:fs');const dir=evidence;const before=false;const fixture=JSON.parse(readFileSync(fixturePath('browser-order-fixture.json'),'utf8'));
 const requests:any[]=[],errors:string[]=[],consoleErrors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
 let mode='normal',release!:()=>void,reached!:()=>void;let gate:Promise<void>|null=null;
 const dto=(id:string)=>({...fixture.order,id,sourceShopifyOrderId:id==='r04f-b-order'?'r04f-b':fixture.order.sourceShopifyOrderId,sourceShopifyOrderNumber:id==='r04f-b-order'?'#B':'#1028',totalAmount:'4999.00',createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',lineItems:[],lineItemCount:0,refundRecordCount:0,customerName:null,assignmentHistory:[],shipmentExecution:null,newOutboundEligibility:null});
 const record=(id:string)=>({id,type:'sale',amount:'88.00',status:'pending',payoutStatus:'pending',description:'Verified older Order financial record',relatedOrderId:'verified-local-order-id',relatedOrderNumber:'#FROZEN',relatedReturnId:null,relatedRefundId:null,createdAt:'2024-01-01T00:00:00Z',settlement:null,payoutBatch:null,settlementRefundAdjustments:[]});
 const legacy={summary:{grossSales:'8800.00',refunds:'0.00',netRevenue:'8800.00',platformFee:'0.00',payoutEstimate:'8800.00'},profile:{vendorId:'sporjinal'},records:Array.from({length:100},(_,i)=>({...record('newer-'+i),relatedOrderId:'other-local',relatedOrderNumber:'#OTHER'}))};
 await page.addInitScript(()=>{localStorage.setItem('vendor-dashboard.token','synthetic-r04f');localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({email:'r04f@example.test',name:'Admin',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));localStorage.setItem('vendor-dashboard.current-vendor-id','sporjinal');});
 await page.route(new URL(baseURL!).origin+'/api/**',async route=>{
  const request=route.request(),u=new URL(request.url()),vendor=request.headers()['x-vendor-id'];let body:any={},status=200;requests.push({path:u.pathname+u.search,method:request.method(),vendor});
  if(request.method()!=='GET')return route.fulfill({status:403,json:{message:'Mutations intercepted'}});
  if(u.pathname==='/api/auth/me')body={user:{id:'r04f-admin',email:'r04f@example.test',name:'Admin',role:'admin',status:'active',vendorAccess:[]}};
  else if(u.pathname==='/api/admin/vendors')body={vendors:['sporjinal','yalispor'].map(v=>({vendorId:v,vendorName:v,statusLabel:'Active'})),hasMore:false,nextCursor:null,generatedAt:'2026-12-16T00:00:00Z',filters:{search:null,status:'all',limit:50}};
  else if(/\/api\/admin\/vendors\/[^/]+\/status$/.test(u.pathname)){const v=u.pathname.split('/')[4];body={vendorId:v,vendorName:v,status:'active',restricted:false,restrictionReason:null};}
  else if(u.pathname.startsWith('/api/orders/')){if(vendor==='yalispor'){status=404;body={message:'Foreign Order'};}else body=dto(u.pathname.split('/').at(-1)!);}
  else if(u.pathname==='/api/finance')body=legacy;
  else if(u.pathname==='/api/finance/transactions'){
   const source=u.searchParams.get('sourceShopifyOrderId'),cursor=u.searchParams.get('cursor'),captured=mode;
   if(source&&captured==='delay'&&gate){reached();await gate;}
   if(u.searchParams.has('legacyReferences'))body={vendorId:'sporjinal',records:[record('r04f-old-last')],hasNextPage:false,nextCursor:null};
   else if(!source)body={vendorId:'sporjinal',records:legacy.records,hasNextPage:false,nextCursor:null};
   else if(captured==='error'){status=503;body={message:'Scoped finance unavailable'};}
   else if(captured==='empty')body={vendorId:'sporjinal',records:[],hasNextPage:false,nextCursor:null};
   else if(source==='r04f-b')body={vendorId:'sporjinal',records:[record('r04f-b-ledger')],hasNextPage:false,nextCursor:null};
   else if(!cursor)body={vendorId:'sporjinal',records:[record('r04f-old-first')],hasNextPage:true,nextCursor:'exact-order-next'};
   else body={vendorId:'sporjinal',records:[record('r04f-old-last')],hasNextPage:false,nextCursor:null};
  }else if(u.pathname.startsWith('/api/finance/transactions/'))body={vendorId:'sporjinal',record:record(u.pathname.split('/').at(-1)!)};
  else if(u.pathname==='/api/returns'||u.pathname.includes('/support'))body=[];
  else if(u.pathname.includes('provider-config'))body={provider:'kargonomi',supportedProviders:['kargonomi'],executionReady:false,missing:[],warnings:[]};
  else if(u.pathname.includes('shipping-config')||u.pathname==='/api/shipping/config')body={providerSelectionContract:'explicit-v1',vendorId:'sporjinal',preferredProvider:'kargonomi',shippingEnabled:false,defaultDesi:null,cargoIntegrationId:null,defaultWarehouseId:null,shippingVatPercent:'20.00',warehouses:[],providerMetadata:{},source:'unconfigured',updatedAt:null};
  else {status=404;body={message:'Unrelated synthetic endpoint unavailable'};}
  await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
 });
 const orderPath='/orders/'+fixture.order.id;
 await page.goto(orderPath);await expect(page.getByRole('heading',{name:'Order #1028',exact:true})).toBeVisible();
 if(before){await expect.poll(()=>requests.filter(x=>x.path==='/api/finance').length).toBeGreaterThan(0);expect(await page.locator('a[href="/finance?ledgerId=r04f-old-last"]').count()).toBe(0);await page.screenshot({path:dir+'/browser-original-order.png',fullPage:true});}
 else{
  await expect(page.locator('a[href="/finance?ledgerId=r04f-old-last"]:visible').first()).toBeVisible();expect(requests.filter(x=>x.path==='/api/finance')).toHaveLength(0);expect(requests.some(x=>x.path.includes('cursor=exact-order-next'))).toBe(true);await page.screenshot({path:dir+'/browser-complete-order.png',fullPage:true});
  await page.locator('a[href="/finance?ledgerId=r04f-old-last"]:visible').first().click();await expect(page).toHaveURL(/ledgerId=r04f-old-last/);await expect(page.getByRole('heading',{name:'Order #FROZEN'})).toBeVisible();await page.screenshot({path:dir+'/browser-exact-ledger-navigation.png',fullPage:true});
  mode='error';await page.goto(orderPath);await expect(page.getByText('Related finance unavailable',{exact:true})).toBeVisible();await page.screenshot({path:dir+'/browser-related-error.png',fullPage:true});
  mode='empty';await page.reload();await expect(page.getByRole('heading',{name:'Order #1028',exact:true})).toBeVisible();await expect(page.locator('a[href="/finance?ledgerId=r04f-old-last"]')).toHaveCount(0);await page.screenshot({path:dir+'/browser-related-empty.png',fullPage:true});
  mode='delay';gate=new Promise<void>(r=>release=r);const started=new Promise<void>(r=>reached=r);await page.reload();await started;await expect(page.locator('a[href="/finance?ledgerId=r04f-old-last"]')).toHaveCount(0);await page.screenshot({path:dir+'/browser-related-loading.png',fullPage:true});
  mode='normal';await page.goto('/orders/r04f-b-order');await expect(page.locator('a[href="/finance?ledgerId=r04f-b-ledger"]:visible').first()).toBeVisible();release();gate=null;await expect(page.locator('a[href="/finance?ledgerId=r04f-old-last"]')).toHaveCount(0);await page.screenshot({path:dir+'/browser-delayed-order-isolation.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:dir+'/browser-order-narrow.png',fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  const sibling=await context.newPage();await sibling.goto(new URL('/favicon.svg',baseURL).href);await sibling.evaluate(()=>localStorage.setItem('vendor-dashboard.current-vendor-id','yalispor'));await expect.poll(()=>requests.some(x=>x.path.includes('/yalispor/status'))).toBe(true);await expect(page.locator('a[href="/finance?ledgerId=r04f-b-ledger"]')).toHaveCount(0);await sibling.close();await page.screenshot({path:dir+'/browser-cross-tab-isolation.png',fullPage:true});
 }
 // R04F2 now resolves the legacy alias through complete discovery, preserving R04F Order behavior.
 if(!before){await page.evaluate(()=>localStorage.setItem('vendor-dashboard.current-vendor-id','sporjinal'));}
 mode='normal';await page.goto('/finance?shopifyOrderId=verified-local-order-id');if(before)await expect(page.getByText('Linked transaction unavailable',{exact:true})).toBeVisible();else await expect(page.getByRole('heading',{name:'Order #FROZEN'})).toBeVisible();await page.screenshot({path:dir+`/browser-${before?'original':'retained'}-alias-limit.png`,fullPage:true});
 expect(errors).toEqual([]);writeFileSync(dir+`/browser-${before?'original':'corrected'}-network.json`,JSON.stringify({requests,pageErrors:errors,consoleErrors,evidenceType:'Synthetic intercepted HTTP through actual frontend transport;not database financial proof'},null,2));
});

test('R04F2 complete legacy candidates and explicit canonical selection',async({page,context,baseURL})=>{
 const dir=evidence;const before=false;
 const network:any[]=[],errors:string[]=[],consoleErrors:string[]=[];let release!:()=>void,started!:()=>void;
 let delayed:Promise<void>|null=null;
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
 const record=(id:string,label='#OLD',type='sale')=>({id,type,amount:'88.00',status:'pending',payoutStatus:'pending',description:'Verified legacy reference candidate',relatedOrderId:'older-local',relatedOrderNumber:label,relatedReturnId:null,relatedRefundId:null,createdAt:'2024-01-01T00:00:00Z',settlement:null,payoutBatch:null,settlementRefundAdjustments:[]});
 const legacy={summary:{grossSales:'8800.00',refunds:'0.00',netRevenue:'8800.00',platformFee:'0.00',payoutEstimate:'8800.00'},profile:{vendorId:'sporjinal'},records:Array.from({length:100},(_,i)=>({...record('newer-'+i,'#NEW'),relatedOrderId:'unrelated'}))};
 await page.addInitScript(()=>{localStorage.setItem('vendor-dashboard.token','synthetic-r04f2');localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({email:'r04f2@example.test',name:'Admin',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));localStorage.setItem('vendor-dashboard.current-vendor-id','sporjinal');});
 await page.route(new URL(baseURL!).origin+'/api/**',async route=>{
  const r=route.request(),u=new URL(r.url()),vendor=r.headers()['x-vendor-id'];network.push({path:u.pathname+u.search,method:r.method(),vendor});let body:any={},status=200;
  if(r.method()!=='GET')return route.fulfill({status:403,json:{message:'Mutations intercepted'}});
  if(u.pathname==='/api/auth/me')body={user:{id:'r04f2-admin',email:'r04f2@example.test',name:'Admin',role:'admin',status:'active',vendorAccess:[]}};
  else if(u.pathname==='/api/admin/vendors')body={vendors:['sporjinal','yalispor'].map(v=>({vendorId:v,vendorName:v,statusLabel:'Active'})),hasMore:false,nextCursor:null,generatedAt:'2026-12-17T00:00:00Z',filters:{search:null,status:'all',limit:50}};
  else if(/\/api\/admin\/vendors\/[^/]+\/status$/.test(u.pathname)){const v=u.pathname.split('/')[4];body={vendorId:v,vendorName:v,status:'active',restricted:false,restrictionReason:null};}
  else if(u.pathname==='/api/finance')body=legacy;
  else if(u.pathname==='/api/finance/transactions'){
   const aliases=u.searchParams.get('legacyReferences'),cursor=u.searchParams.get('cursor');
   if(!aliases)body={vendorId:vendor,records:legacy.records,hasNextPage:false,nextCursor:null};
   else {
    const parsed=JSON.parse(aliases),value=parsed[0].value;
    if(value==='delayed'&&delayed){started();await delayed;}
    if(value==='failure'){status=503;body={message:'Reference verification unavailable'};}
    else if(value==='incomplete'&&cursor){status=503;body={message:'Later candidate page failed'};}
    else if(value==='none'||vendor==='yalispor')body={vendorId:vendor,records:[],hasNextPage:false,nextCursor:null};
    else if(value==='many'||parsed.length>1)body={vendorId:vendor,records:cursor?[record('candidate-b','#MANY','fee')]:[record('candidate-a','#MANY')],hasNextPage:!cursor,nextCursor:cursor?null:'candidate-next'};
    else if(value==='incomplete')body={vendorId:vendor,records:[{...record('partial'),relatedOrderId:'incomplete'}],hasNextPage:true,nextCursor:'later'};
    else body={vendorId:vendor,records:[{...record(value==='delayed'?'stale-old':'older-exact'),relatedOrderId:value}],hasNextPage:false,nextCursor:null};
   }
  }else if(u.pathname.startsWith('/api/finance/transactions/')){const id=u.pathname.split('/').at(-1)!;body={vendorId:vendor,record:record(id,id.startsWith('candidate')?'#MANY':'#OLD',id==='candidate-b'?'fee':'sale')};}
  else if(u.pathname.includes('/support')||u.pathname==='/api/returns')body=[];
  else {status=404;body={message:'Unrelated synthetic endpoint unavailable'};}
  await route.fulfill({status,json:body});
 });
 await page.goto('/finance?orderId=older-local');
 if(before){
  await expect(page.getByText('Linked transaction unavailable',{exact:true})).toBeVisible();await page.screenshot({path:dir+'/browser-before-older-unavailable.png',fullPage:true});
  await page.goto('/finance?order=NEW');await expect(page.getByRole('heading',{name:'Order #NEW'})).toBeVisible();expect(await page.getByRole('region',{name:'Choose financial record'}).count()).toBe(0);await page.screenshot({path:dir+'/browser-before-first-ambiguous.png',fullPage:true});
 }else{
  await expect(page.getByRole('heading',{name:'Order #OLD'})).toBeVisible();expect(network.some(x=>x.path.includes('/transactions/older-exact'))).toBe(true);await page.screenshot({path:dir+'/browser-after-unique-older.png',fullPage:true});
  await page.goto('/finance?order=many');await expect(page.getByRole('region',{name:'Choose financial record'})).toBeVisible();await expect(page.getByRole('button',{name:'Open candidate-b',exact:true})).toBeVisible();expect(network.some(x=>x.path.includes('cursor=candidate-next'))).toBe(true);await page.screenshot({path:dir+'/browser-after-ambiguous.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:dir+'/browser-ambiguity-narrow.png',fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.getByRole('button',{name:'Open candidate-b',exact:true}).click();await expect(page).toHaveURL(/ledgerId=candidate-b/);await expect(page.getByRole('heading',{name:'Order #MANY'})).toBeVisible();expect(network.some(x=>x.path.includes('/transactions/candidate-b'))).toBe(true);await page.screenshot({path:dir+'/browser-explicit-canonical-detail.png',fullPage:true});
  await page.goto('/finance?order=many&refundId=501');await expect(page.getByRole('region',{name:'Choose financial record'})).toBeVisible();await page.getByRole('button',{name:'Dismiss reference'}).click();await expect(page).not.toHaveURL(/refundId|order=/);await expect(page.getByRole('region',{name:'Choose financial record'})).toHaveCount(0);
  await page.goto('/finance?orderId=none');await expect(page.getByText('Linked transaction unavailable',{exact:true})).toBeVisible();await page.screenshot({path:dir+'/browser-no-match.png',fullPage:true});
  await page.goto('/finance?orderId=failure');await expect(page.getByText('Financial reference verification failed',{exact:true})).toBeVisible();await page.screenshot({path:dir+'/browser-verification-error.png',fullPage:true});
  await page.goto('/finance?orderId=incomplete');await expect(page.getByText('Financial reference verification failed',{exact:true})).toBeVisible();expect(network.some(x=>x.path.includes('/transactions/partial'))).toBe(false);await page.screenshot({path:dir+'/browser-incomplete-not-unique.png',fullPage:true});
  delayed=new Promise<void>(r=>release=r);const reached=new Promise<void>(r=>started=r);await page.goto('/finance?orderId=delayed');await reached;await expect(page.getByText('Checking financial reference',{exact:true})).toBeVisible();await page.screenshot({path:dir+'/browser-verifying.png',fullPage:true});
  await page.goto('/finance?orderId=older-local');await expect(page.getByRole('heading',{name:'Order #OLD'})).toBeVisible();release();delayed=null;expect(network.some(x=>x.path.includes('/transactions/stale-old'))).toBe(false);
  const sibling=await context.newPage();await sibling.goto(new URL('/favicon.svg',baseURL).href);await sibling.evaluate(()=>localStorage.setItem('vendor-dashboard.current-vendor-id','yalispor'));await expect(page.getByRole('heading',{name:'Order #OLD'})).toHaveCount(0);await expect.poll(()=>network.some(x=>x.vendor==='yalispor'&&x.path.includes('legacyReferences'))).toBe(true);await sibling.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-vendor-id'));await expect(page.getByRole('heading',{name:'Order #OLD'})).toHaveCount(0);await sibling.close();await page.screenshot({path:dir+'/browser-context-cleared.png',fullPage:true});
 }
 expect(errors).toEqual([]);expect(network.filter(x=>x.method!=='GET')).toEqual([]);
 writeFileSync(dir+`/browser-${before?'before':'after'}-network.json`,JSON.stringify({network,pageErrors:errors,consoleErrors,evidenceType:'Actual frontend transport with synthetic HTTP, all mutations intercepted'},null,2));
});

test('R04G2 complete recorded history, independent children and existing financial detail',async({page,context,baseURL})=>{
 const dir=evidence;const{readFileSync}=await import('node:fs');const latest=JSON.parse(readFileSync(fixturePath('browser-before-job-fixture.json'),'utf8')),financial=JSON.parse(readFileSync(fixturePath('browser-financial-detail-fixtures.json'),'utf8'));
 const requests:any[]=[],errors:string[]=[],consoleErrors:string[]=[];let mode='normal',release!:()=>void,reached!:()=>void;let gate:Promise<void>|null=null;
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
 const run=(id:string)=>({id,runDate:'2024-01-01',status:id==='older-recorded-failure'?'FAILED':'COMPLETED',writesPerformed:true,startedAt:'2024-01-02T00:00:00Z',finishedAt:'2024-01-02T00:01:00Z',recordedCounters:{createdDrafts:150,skipped:149,blocked:1}});
 const runs=[...Array.from({length:50},(_,i)=>run('recent-job-'+i)),run('older-recorded-failure')];
 const sid=(i:number)=>i===0?financial.own.id:i===1?financial.foreign.id:'recorded-settlement-'+i+(i===149?'-'+'x'.repeat(150):'');
 const pg=(all:any[],offset=0)=>({readOnly:true,asOf:'2026-12-17T00:00:00Z',records:all.slice(offset,offset+50),coverage:{available:true,totalRecords:all.length,knownRecords:all.length,returnedRecords:all.slice(offset,offset+50).length,pageSize:50,hasNextPage:offset+50<all.length,nextCursor:offset+50<all.length?String(offset+50):null}});
 await page.addInitScript(()=>{if(localStorage.getItem('vendor-dashboard.token'))return;localStorage.setItem('vendor-dashboard.token','synthetic-r04g2');localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({email:'g-admin@example.test',name:'Admin',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));localStorage.removeItem('vendor-dashboard.current-vendor-id');});
 await page.route(new URL(baseURL!).origin+'/api/**',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname;requests.push({path:p+u.search,method:req.method(),vendor:req.headers()['x-vendor-id']??null});let body:any={},status=200;
  if(req.method()!=='GET')return route.fulfill({status:403,json:{message:'Mutations prohibited'}});
  if(p==='/api/auth/me')body={user:{id:'g-admin',email:'g-admin@example.test',name:'Admin',role:'admin',status:'active',vendorAccess:[]}};
  else if(p==='/api/admin/vendors')body={vendors:[{vendorId:'g-a',vendorName:'Vendor A',statusLabel:'Active'},{vendorId:'g-b',vendorName:'Vendor B',statusLabel:'Active'}],hasMore:false,nextCursor:null,generatedAt:'2026-12-17T00:00:00Z',filters:{search:null,status:'all',limit:50}};
  else if(/\/api\/admin\/vendors\/[^/]+\/status$/.test(p)){const v=p.split('/')[4];body={vendorId:v,vendorName:v==='g-a'?'Vendor A':'Vendor B',status:'active',restricted:false,restrictionReason:null};}
  else if(p.endsWith('/auto-draft-job-status'))body=latest;
  else if(p.endsWith('/auto-draft-job-runs')){if(mode==='error'){status=503;body={message:'Recorded history temporarily unavailable'};}else body=pg(mode==='empty'?[]:runs,Number(u.searchParams.get('cursor')??0));}
  else if(p.includes('/auto-draft-job-runs/')){
   const id=decodeURIComponent(p.split('/')[6]);
   if(p.endsWith('/evidence')){const kind=u.searchParams.get('kind')!,offset=Number(u.searchParams.get('cursor')??0);const all=Array.from({length:150},(_,i)=>kind==='outcomes'?{position:i,vendorId:i%2?'g-b':'g-a',state:i===149?'FAILED':'SKIPPED',reason:i===149?'Recorded failure beyond original100':'Recorded skipped outcome '+i}:kind==='references'?{position:i,vendorId:i%2?'g-b':'g-a',settlementApprovalId:sid(i),evidence:'MATCHED'}:{position:i,vendorId:i%2?'g-b':'g-a',settlementApprovalId:sid(i),status:'DRAFT',lineCount:i===0?21:0,cycleAligned:true,jobProvenance:'MATCHED_METADATA'});body={...pg(all,offset),jobRunId:id,kind};}
   else{if(id==='slow-job'&&gate){reached();await gate;}body={readOnly:true,asOf:'2026-12-17T00:00:00Z',run:run(id),jobError:id==='slow-job'?'Obsolete delayed evidence':id==='older-recorded-failure'?'Older recorded failure '+'RecordedLongReference'.repeat(12):'Current recorded execution',counts:{outcomes:150,references:150,settlements:150},notes:['FAILED does not prove that no Settlement committed.','Recorded counters do not prove complete financial membership.']};}
  }
  else if(p.endsWith('/settlement-schedules/dry-run'))body={ok:true,writesPerformed:false,runDate:u.searchParams.get('runDate'),periodEnd:u.searchParams.get('runDate')+'T23:59:59.999Z',summary:{vendorsChecked:0,dueVendors:0,autoDraftEligibleVendors:0,totalEligibleLineCount:0,totalNetPayableMinor:0},vendors:[],notes:[]};
  else if(p==='/api/health/db')body={ok:true,status:'ok'};
  else if(p.endsWith('/settlement-approvals/periods'))body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),periods:[],hasMore:false,nextCursor:null};
  else if(p.endsWith('/settlement-approvals/workflow-counts'))body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),counts:{all:0,needs_review:0,ready_for_approval:0,refund_review:0,vendor_hold:0,approved:0,paid:0}};
  else if(p==='/api/admin/finance/settlement-approvals')body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),approvals:[],hasMore:false,nextCursor:null};
  else if(p==='/api/admin/finance/settlement-approvals/'+financial.own.id)body=financial.own;
  else if(p==='/api/admin/finance/settlement-approvals/'+financial.foreign.id)body=financial.foreign;
  else{status=404;body={message:'Unrelated synthetic endpoint unavailable'};}await route.fulfill({status,json:body});
 });
 await page.goto('/admin/finance/settlement-schedules');const system=page.getByRole('region',{name:'System-wide scheduled job inspection'}),history=page.getByRole('region',{name:'Recorded job history'});
 await expect(system).toContainText('Latest recorded status');await expect(history.getByRole('button',{name:/^Inspect recent-job-/})).toHaveCount(50);await history.getByRole('navigation',{name:'Recorded job history pages'}).getByRole('button',{name:'Next',exact:true}).click();await expect(history.getByRole('button',{name:'Inspect older-recorded-failure'})).toBeVisible();await history.getByRole('button',{name:'Inspect older-recorded-failure'}).click();const selected=page.getByRole('region',{name:'Selected recorded execution'});await expect(selected).toContainText('Recorded job error: Older recorded failure');await selected.getByRole('heading',{name:/Selected recorded execution/}).scrollIntoViewIfNeeded();await page.screenshot({path:dir+'/after-selected-older-execution.png',fullPage:false});
 const outcomes=page.getByRole('region',{name:'Vendor outcomes'}),refs=page.getByRole('region',{name:'Created metadata references'}),settlements=page.getByRole('region',{name:'Related Settlements'});
 for(const area of [outcomes,refs,settlements])await expect(area.locator('li')).toHaveCount(50);
 for(let i=0;i<2;i++){await outcomes.getByRole('button',{name:'Next',exact:true}).click();await expect(outcomes.locator('li')).toHaveCount(50);}await expect(outcomes).toContainText('Recorded failure beyond original100');expect(requests.filter(x=>x.path.includes('kind=references&cursor=')).length).toBe(0);await outcomes.screenshot({path:dir+'/after-outcome-page3.png'});
 for(const area of [refs,settlements])for(let i=0;i<2;i++){await area.getByRole('button',{name:'Next',exact:true}).click();await expect(area.locator('li')).toHaveCount(50);}await expect(settlements).toContainText('recorded-settlement-149');await expect(settlements.getByRole('button',{name:'Next',exact:true})).toBeDisabled();await refs.screenshot({path:dir+'/after-reference-page3.png'});
 await system.getByText('Source-line evidence',{exact:true}).click();await expect(system).toContainText('Abbreviated summary.');await page.setViewportSize({width:390,height:844});await system.getByText('Additional source lines not shown.',{exact:true}).scrollIntoViewIfNeeded();const width=await page.evaluate(()=>({viewport:innerWidth,content:document.documentElement.scrollWidth}));expect(width.content).toBeLessThanOrEqual(width.viewport);await page.screenshot({path:dir+'/after-expanded-disclosure-narrow.png',fullPage:false});await settlements.locator('li').last().scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:dir+'/after-history-narrow.png',fullPage:false});writeFileSync(dir+'/narrow-measurement.json',JSON.stringify(width));await page.setViewportSize({width:1280,height:900});
 mode='error';await history.getByRole('button',{name:'Refresh recorded history'}).click();await expect(history.getByText('Recorded job history unavailable',{exact:true})).toBeVisible();expect(await history.getByText('No recorded JobRuns on this page.').count()).toBe(0);mode='empty';await history.getByRole('button',{name:'Retry',exact:true}).click();await expect(history.getByText('No recorded JobRuns on this page.',{exact:true})).toBeVisible();await page.screenshot({path:dir+'/after-history-empty.png',fullPage:false});mode='normal';await history.getByRole('button',{name:'Refresh recorded history'}).click();await expect(history.getByRole('button',{name:'Inspect recent-job-0'})).toBeVisible();
 gate=new Promise<void>(r=>release=r);const started=new Promise<void>(r=>reached=r);await history.getByRole('textbox',{name:'Exact JobRun ID'}).fill('slow-job');await history.getByRole('button',{name:'Inspect recorded JobRun',exact:true}).click();await started;await expect(selected).toContainText('Loading recorded execution');await history.getByRole('button',{name:'Inspect recent-job-0'}).click();await expect(selected).toContainText('Current recorded execution');release();gate=null;await expect(system.getByText('Obsolete delayed evidence',{exact:false})).toHaveCount(0);
 const choose=async(name:string)=>{await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:new RegExp(name)}).click();};await choose('Vendor A');await expect(page.getByRole('region',{name:'Selected Vendor scheduled working area'})).toContainText('Vendor A');await expect(selected).toContainText('recent-job-0');
 await history.getByRole('textbox',{name:'Exact JobRun ID'}).fill('older-recorded-failure');await history.getByRole('button',{name:'Inspect recorded JobRun',exact:true}).click();await expect(selected).toContainText('Older recorded failure');await settlements.getByRole('link',{name:'Open Settlement'}).first().click();await expect(page).toHaveURL(new RegExp('approvalId='+financial.own.id));const inspection=page.getByRole('group',{name:'Recorded Financial Inspection',exact:true});await expect(inspection).toBeVisible();await inspection.locator('summary').click();await expect(inspection.locator('[data-recorded-line]')).toHaveCount(21);await inspection.screenshot({path:dir+'/after-existing-complete-21-lines.png'});
 await page.goto('/admin/finance/settlement-schedules');await page.getByRole('textbox',{name:'Exact JobRun ID'}).fill('older-recorded-failure');await page.getByRole('button',{name:'Inspect recorded JobRun',exact:true}).click();await page.getByRole('region',{name:'Related Settlements'}).getByRole('link',{name:'Open Settlement'}).nth(1).click();await expect(page.getByText(/requested settlement belongs to a different Vendor/)).toBeVisible();expect(await page.evaluate(()=>localStorage.getItem('vendor-dashboard.current-vendor-id'))).toBe('g-a');await page.screenshot({path:dir+'/after-manual-vendor-switch-required.png',fullPage:false});
 expect(requests.filter(x=>x.method!=='GET')).toEqual([]);expect(requests.filter(x=>x.path.includes('/auto-draft-job-runs')).every(x=>x.vendor===null)).toBe(true);expect(errors).toEqual([]);writeFileSync(dir+'/browser-after-network.json',JSON.stringify({requests,pageErrors:errors,consoleErrors,evidenceType:'Actual frontend transport with contract-compatible synthetic HTTP;full financial detail fixtures exported from actual read-only DB reader;not scheduler/financial writer proof'},null,2));
});

import{readFileSync as r04h2ReadFileSync}from'node:fs';


test('R04H2 complete Recovery history and evidence presentation',async({page,baseURL})=>{const dir=evidence;const f=JSON.parse(r04h2ReadFileSync(fixturePath('pg16-corrected-browser-fixtures.json'),'utf8')),v=f.success.attempts[0].vendorId;const network:any[]=[],errors:string[]=[],consoleErrors:string[]=[];let mode='success',eventsPage=0;let release!:()=>void,reached!:()=>void;let gate:Promise<void>|null=null;
page.on('pageerror',x=>errors.push(x.message));page.on('console',x=>{if(x.type()==='error')consoleErrors.push(x.text())});await page.addInitScript(()=>{if(localStorage.getItem('vendor-dashboard.token'))return;localStorage.setItem('vendor-dashboard.token','synthetic-r04h');localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({name:'Admin',email:'h-admin@example.test',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));localStorage.removeItem('vendor-dashboard.current-vendor-id');});
await page.route(new URL(baseURL!).origin+'/api/**',async route=>{const r=route.request(),u=new URL(r.url()),p=u.pathname;network.push({method:r.method(),url:p+u.search,vendor:r.headers()['x-vendor-id']??null});let body:any={},status=200;if(r.method()!=='GET')return route.fulfill({status:403,json:{message:'Mutations prohibited'}});
if(p==='/api/auth/me')body={user:{id:'h-admin',email:'h-admin@example.test',name:'Admin',role:'admin',status:'active',vendorAccess:[]}};
else if(p==='/api/admin/vendors')body={vendors:[{vendorId:v,vendorName:'Recovery Vendor',statusLabel:'Active'},{vendorId:'pop-350',vendorName:'Large history Vendor',statusLabel:'Active'}],hasMore:false,nextCursor:null,generatedAt:'2026-12-18T00:00:00Z',filters:{search:null,status:'all',limit:50}};
else if(/\/api\/admin\/vendors\/[^/]+\/status$/.test(p)){const id=p.split('/')[4];body={vendorId:id,vendorName:id===v?'Recovery Vendor':'Large history Vendor',status:'active',restricted:false,restrictionReason:null};}
else if(p.endsWith('/settlement-approvals/periods'))body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),periods:[],hasMore:false,nextCursor:null};
else if(p.endsWith('/settlement-approvals/workflow-counts'))body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),counts:{all:0,needs_review:0,ready_for_approval:0,refund_review:0,vendor_hold:0,approved:0,paid:0}};
else if(p==='/api/admin/finance/settlement-approvals')body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),approvals:[],hasMore:false,nextCursor:null};
else if(p.endsWith('/settlement-auto-approval-operational-errors'))body={ok:true,writesPerformed:false,operationalErrors:[],nextCursor:null};
else if(p.endsWith('/settlement-auto-approval-attempts')){if(mode==='loading'&&gate){reached();await gate;}if(mode==='error'){status=503;body={message:'Synthetic read failure'};}else body=mode==='empty'?{ok:true,writesPerformed:false,attempts:[],nextCursor:null}:u.searchParams.get('vendorId')==='pop-350'?(u.searchParams.has('cursor')?f.wideNext:f.wide):f.success;}
else if(p.includes('/settlement-auto-approval-attempts/')&&p.endsWith('/events')){eventsPage++;body={...f.events,events:eventsPage===1?f.events.events.slice(0,2):f.events.events.slice(2),nextCursor:eventsPage===1?'synthetic-event-continuation':null};}
else{status=404;body={message:'Unrelated audit endpoint unavailable'};}await route.fulfill({status,json:body});});
await page.goto('/admin/finance/settlement-approvals');await expect(page.getByRole('button',{name:'Review automatic approval history'})).toHaveCount(0);await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:/Recovery Vendor/}).click();const history=page.getByRole('region',{name:'Automatic approval history',exact:true});await expect(history).toBeVisible();await page.screenshot({path:dir+'/after-recovery-location.png',fullPage:true});
await history.getByRole('button',{name:'Review automatic approval history'}).click();await expect(history).toContainText('CONFIRMED_AUTOMATIC_SUCCESS');await expect(history).toContainText('All applicable persisted evidence evaluated.');await history.getByText('Recovery evidence',{exact:true}).click();await expect(history).toContainText('Live ownership and current financial eligibility are checked only by recovery execution.');await history.screenshot({path:dir+'/after-confirmed-recovery-evidence.png'});expect(await history.getByRole('button',{name:/recover|retry|execute/i}).count()).toBe(0);
await history.getByRole('button',{name:/View \d+ events/}).click();const eventHistory=page.getByRole('region',{name:'Attempt event history'});await eventHistory.getByRole('button',{name:'More events'}).click();await expect(eventHistory.locator('li')).toHaveCount(50);await expect(eventHistory.getByRole('button',{name:'More events'})).toHaveCount(0);await eventHistory.screenshot({path:dir+'/after-event-history.png'});
await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:/Large history Vendor/}).click();await history.getByRole('button',{name:'Review automatic approval history'}).click();await expect(history).toContainText('Financial restriction recorded');await history.getByText('Recovery evidence',{exact:true}).first().click();await expect(history).toContainText('COMPLETE');await expect(history).toContainText('UNRESOLVED');await page.screenshot({path:dir+'/after-incomplete-recovery.png',fullPage:true});await expect(history.getByRole('button',{name:'Older attempts'})).toBeVisible();await history.getByRole('button',{name:'Older attempts'}).click();await expect(history.locator('tbody').first().locator('tr')).toHaveCount(50); // Actual exported next page;unique raw traversal separately proven on PostgreSQL.
await page.setViewportSize({width:390,height:844});await page.screenshot({path:dir+'/after-recovery-narrow.png',fullPage:false});
for(const state of ['empty','error','loading']){await history.getByRole('button',{name:'Hide automatic approval history'}).click();mode=state;if(state==='loading')gate=new Promise<void>(r=>release=r);const signal=state==='loading'?new Promise<void>(r=>reached=r):null;await history.getByRole('button',{name:'Review automatic approval history'}).click();if(signal)await signal;await expect(history).toContainText(state==='empty'?'No automatic approval attempts match these filters.':state==='error'?'Automatic approval attempts could not be loaded.':'Loading automatic approval attempts');await page.screenshot({path:dir+'/after-recovery-'+state+'.png',fullPage:true});if(state==='loading'){mode='empty';release();gate=null;await expect(history).toContainText('No automatic approval attempts match these filters.');}}
expect(errors).toEqual([]);expect(network.filter(x=>x.method!=='GET')).toEqual([]);writeFileSync(dir+'/browser-network.json',JSON.stringify({network,pageErrors:errors,consoleErrors,evidenceType:'Actual unchanged application with synthetic contract-compatible HTTP;success and incomplete DTOs exported from actual readonly PG readers. Three actual events split across two synthetic HTTP pages verify navigation;actual PG independently proves full unique traversal.',mutations:0},null,2));});


test('R04H2 null and failed verification remove stale output',async({page,baseURL})=>{const dir=evidence;const f=JSON.parse(r04h2ReadFileSync(fixturePath('pg16-corrected-browser-fixtures.json'),'utf8')),v=f.success.attempts[0].vendorId;const network:any[]=[],errors:string[]=[],consoleErrors:string[]=[];let mode='success',eventsPage=0;let release!:()=>void,reached!:()=>void;let gate:Promise<void>|null=null;
page.on('pageerror',x=>errors.push(x.message));page.on('console',x=>{if(x.type()==='error')consoleErrors.push(x.text())});await page.addInitScript(()=>{if(localStorage.getItem('vendor-dashboard.token'))return;localStorage.setItem('vendor-dashboard.token','synthetic-r04h');localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({name:'Admin',email:'h-admin@example.test',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));localStorage.removeItem('vendor-dashboard.current-vendor-id');});
await page.route(new URL(baseURL!).origin+'/api/**',async route=>{const r=route.request(),u=new URL(r.url()),p=u.pathname;network.push({method:r.method(),url:p+u.search,vendor:r.headers()['x-vendor-id']??null});let body:any={},status=200;if(r.method()!=='GET')return route.fulfill({status:403,json:{message:'Mutations prohibited'}});
if(p==='/api/auth/me')body={user:{id:'h-admin',email:'h-admin@example.test',name:'Admin',role:'admin',status:'active',vendorAccess:[]}};
else if(p==='/api/admin/vendors')body={vendors:[{vendorId:v,vendorName:'Recovery Vendor',statusLabel:'Active'},{vendorId:'pop-350',vendorName:'Large history Vendor',statusLabel:'Active'}],hasMore:false,nextCursor:null,generatedAt:'2026-12-18T00:00:00Z',filters:{search:null,status:'all',limit:50}};
else if(/\/api\/admin\/vendors\/[^/]+\/status$/.test(p)){const id=p.split('/')[4];body={vendorId:id,vendorName:id===v?'Recovery Vendor':'Large history Vendor',status:'active',restricted:false,restrictionReason:null};}
else if(p.endsWith('/settlement-approvals/periods'))body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),periods:[],hasMore:false,nextCursor:null};
else if(p.endsWith('/settlement-approvals/workflow-counts'))body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),counts:{all:0,needs_review:0,ready_for_approval:0,refund_review:0,vendor_hold:0,approved:0,paid:0}};
else if(p==='/api/admin/finance/settlement-approvals')body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),approvals:[],hasMore:false,nextCursor:null};
else if(p.endsWith('/settlement-auto-approval-operational-errors'))body={ok:true,writesPerformed:false,operationalErrors:[],nextCursor:null};
else if(p.endsWith('/settlement-auto-approval-attempts')){if(mode==='loading'&&gate){reached();await gate;}if(mode==='error'){status=503;body={message:'Synthetic read failure'};}else body=mode==='empty'?{ok:true,writesPerformed:false,attempts:[],nextCursor:null}:u.searchParams.get('vendorId')==='pop-350'?(u.searchParams.has('cursor')?f.wideNext:f.wide):f.success;}
else if(p.includes('/settlement-auto-approval-attempts/')&&p.endsWith('/events')){if(mode==='null-gate'&&gate){reached();await gate;}if(mode==='event-error'){status=503;body={message:'Synthetic failed verification'};}else body={...f.events,attempt:{...f.events.attempt,recovery:null},events:[],nextCursor:null};}
else{status=404;body={message:'Unrelated audit endpoint unavailable'};}await route.fulfill({status,json:body});});

await page.goto('/admin/finance/settlement-approvals');await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:/Recovery Vendor/}).click();const history=page.getByRole('region',{name:'Automatic approval history',exact:true});await history.getByRole('button',{name:'Review automatic approval history'}).click();await expect(history).toContainText('CONFIRMED_AUTOMATIC_SUCCESS');mode='null-gate';gate=new Promise<void>(r=>release=r);const signal=new Promise<void>(r=>reached=r);await history.getByRole('button',{name:/View \d+ events/}).click();await signal;await expect(history).not.toContainText('CONFIRMED_AUTOMATIC_SUCCESS');await expect(history).toContainText('Recovery details unavailable.');await history.screenshot({path:dir+'/after-verification-loading.png'});release();gate=null;await expect(history).toContainText('Recovery details unavailable.');await history.screenshot({path:dir+'/after-null-detail-clears-summary.png'});await history.getByRole('button',{name:'Hide automatic approval history'}).click();mode='success';await history.getByRole('button',{name:'Review automatic approval history'}).click();await expect(history).toContainText('CONFIRMED_AUTOMATIC_SUCCESS');mode='event-error';await history.getByRole('button',{name:/View \d+ events/}).click();await expect(history).toContainText('Attempt history could not be loaded.');await expect(history).not.toContainText('CONFIRMED_AUTOMATIC_SUCCESS');await history.screenshot({path:dir+'/after-failed-verification.png'});expect(errors).toEqual([]);expect(network.filter(x=>x.method!=='GET')).toEqual([]);writeFileSync(dir+'/browser-after-null-network.json',JSON.stringify({network,pageErrors:errors,consoleErrors,oldSummaryRemovedWhilePendingAndAfterNullAndFailure:true},null,2));});

test('R04H2 delayed exact evidence cannot survive Vendor and cross-tab invalidation',async({page,context,baseURL})=>{const dir=evidence;const f=JSON.parse(r04h2ReadFileSync(fixturePath('pg16-corrected-browser-fixtures.json'),'utf8')),v=f.success.attempts[0].vendorId;const network:any[]=[],errors:string[]=[],consoleErrors:string[]=[];let mode='success',eventsPage=0;let release!:()=>void,reached!:()=>void;let gate:Promise<void>|null=null;
page.on('pageerror',x=>errors.push(x.message));page.on('console',x=>{if(x.type()==='error')consoleErrors.push(x.text())});await page.addInitScript(()=>{if(localStorage.getItem('vendor-dashboard.token'))return;localStorage.setItem('vendor-dashboard.token','synthetic-r04h');localStorage.setItem('vendor-dashboard.current-user',JSON.stringify({name:'Admin',email:'h-admin@example.test',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));localStorage.removeItem('vendor-dashboard.current-vendor-id');});
await page.route(new URL(baseURL!).origin+'/api/**',async route=>{const r=route.request(),u=new URL(r.url()),p=u.pathname;network.push({method:r.method(),url:p+u.search,vendor:r.headers()['x-vendor-id']??null});let body:any={},status=200;if(r.method()!=='GET')return route.fulfill({status:403,json:{message:'Mutations prohibited'}});
if(p==='/api/auth/me')body={user:{id:'h-admin',email:'h-admin@example.test',name:'Admin',role:'admin',status:'active',vendorAccess:[]}};
else if(p==='/api/admin/vendors')body={vendors:[{vendorId:v,vendorName:'Recovery Vendor',statusLabel:'Active'},{vendorId:'pop-350',vendorName:'Large history Vendor',statusLabel:'Active'}],hasMore:false,nextCursor:null,generatedAt:'2026-12-18T00:00:00Z',filters:{search:null,status:'all',limit:50}};
else if(/\/api\/admin\/vendors\/[^/]+\/status$/.test(p)){const id=p.split('/')[4];body={vendorId:id,vendorName:id===v?'Recovery Vendor':'Large history Vendor',status:'active',restricted:false,restrictionReason:null};}
else if(p.endsWith('/settlement-approvals/periods'))body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),periods:[],hasMore:false,nextCursor:null};
else if(p.endsWith('/settlement-approvals/workflow-counts'))body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),counts:{all:0,needs_review:0,ready_for_approval:0,refund_review:0,vendor_hold:0,approved:0,paid:0}};
else if(p==='/api/admin/finance/settlement-approvals')body={ok:true,writesPerformed:false,vendorId:u.searchParams.get('vendorId'),approvals:[],hasMore:false,nextCursor:null};
else if(p.endsWith('/settlement-auto-approval-operational-errors'))body={ok:true,writesPerformed:false,operationalErrors:[],nextCursor:null};
else if(p.endsWith('/settlement-auto-approval-attempts')){if(mode==='loading'&&gate){reached();await gate;}if(mode==='error'){status=503;body={message:'Synthetic read failure'};}else body=mode==='empty'?{ok:true,writesPerformed:false,attempts:[],nextCursor:null}:u.searchParams.get('vendorId')==='pop-350'?(u.searchParams.has('cursor')?f.wideNext:f.wide):f.success;}
else if(p.includes('/settlement-auto-approval-attempts/')&&p.endsWith('/events')){if(mode==='null-gate'&&gate){reached();await gate;}if(mode==='event-error'){status=503;body={message:'Synthetic failed verification'};}else body={...f.events,attempt:{...f.events.attempt,recovery:null},events:[],nextCursor:null};}
else{status=404;body={message:'Unrelated audit endpoint unavailable'};}await route.fulfill({status,json:body});});


await page.goto('/admin/finance/settlement-approvals');await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:/Recovery Vendor/}).click();const history=page.getByRole('region',{name:'Automatic approval history',exact:true});await history.getByRole('button',{name:'Review automatic approval history'}).click();await expect(history).toContainText('CONFIRMED_AUTOMATIC_SUCCESS');mode='null-gate';gate=new Promise<void>(r=>release=r);const signal=new Promise<void>(r=>reached=r);await history.getByRole('button',{name:/View \d+ events/}).click();await signal;await expect(history).not.toContainText('CONFIRMED_AUTOMATIC_SUCCESS');await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:/Large history Vendor/}).click();await history.getByRole('button',{name:'Review automatic approval history'}).click();await expect(history).toContainText('Financial restriction recorded');release();gate=null;await expect(history).not.toContainText('CONFIRMED_AUTOMATIC_SUCCESS');await history.screenshot({path:dir+'/after-delayed-vendor-isolation.png'});const other=await context.newPage();await other.route('**/scope-signal',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Scope signal</title>'}));await other.goto('/scope-signal');await other.evaluate(()=>localStorage.removeItem('vendor-dashboard.current-vendor-id'));await expect(history).toHaveCount(0);await page.screenshot({path:dir+'/after-cross-tab-invalidation.png',fullPage:true});await other.close();expect(errors).toEqual([]);expect(network.filter(x=>x.method!=='GET')).toEqual([]);writeFileSync(dir+'/browser-delayed-network.json',JSON.stringify({network,pageErrors:errors,consoleErrors,delayedOldResponseRejected:true,crossTabRemovedHistory:true},null,2));});

// R04I6B: same synthetic long-error/reference strings as the retained R04I5 reproduction.
// Real layout measurements, not class-name assertions; every API is intercepted.
for (const width of [360, 390, 430, 768, 1280]) test(`R04I6B Diagnostics complete long text stays inside ${width}px viewport`, async ({page, baseURL}, info) => {
  const marker = 'R04I4_SYNTHETIC_NOT_A_REAL_CREDENTIAL';
  const profiles = [
    ['original-long-error', 'Synthetic upstream error '+marker+' '+'.'.repeat(1500)],
    ['ordinary', 'Synthetic processing failed; inspect the related webhook.'],
    ['original-long-reference', 'Synthetic reference: '+'0123456789abcdef'.repeat(16)],
    ['spaced-description', 'Synthetic operational explanation with spaces. '.repeat(60)],
    ['unbroken-id', 'synthetic-id-'+'a'.repeat(1024)],
    ['uuid-reference', '12345678-1234-1234-1234-123456789abc'.repeat(12)],
    ['technical-url', 'https://synthetic.example.test/reference/'+'0123456789abcdef'.repeat(48)+'?evidence=synthetic'],
    ['multiline', 'Synthetic first line\n'+'X'.repeat(700)+'\nSynthetic final line'],
    ['multiple-long-values', 'Long related reference '+'12345678-1234-1234-1234-123456789abc'.repeat(16)],
    ['empty', ''],
  ];
  let description = profiles[0][1], title = 'Webhook ingestion needs attention', type = 'webhook_ingestion_failure';
  const network: Array<{method:string;path:string}> = [], measurements: unknown[] = [], errors:string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('vendor-dashboard.session-token', 'synthetic-r04i6b');
    localStorage.setItem('vendor-dashboard.current-user', JSON.stringify({name:'Synthetic Admin',email:'layout@example.test',role:'admin',vendorAccess:[],vendorDetails:[],canSwitchVendors:false,defaultVendorId:''}));
    localStorage.removeItem('vendor-dashboard.current-vendor-id');
  });
  await page.route(new URL(baseURL!).origin+'/api/**', async route => {
    const request = route.request(), u = new URL(request.url()), p = u.pathname;
    network.push({method:request.method(),path:p+u.search});
    if (request.method() !== 'GET') throw Error('Layout regression must not mutate');
    let body:unknown = {};
    if (p === '/api/auth/me') body = {user:{id:'r04i6b-admin',email:'layout@example.test',name:'Synthetic Admin',role:'admin',status:'active',vendorAccess:[]}};
    else if (p === '/api/admin/vendors') body = {vendors:[],hasMore:false,nextCursor:null,generatedAt:'2026-12-19T00:00:00Z',filters:{search:null,status:'all',limit:50}};
    else if (p === '/api/health') body = {ok:true,status:'ok',service:'guarded-layout',timestamp:'2026-12-19T00:00:00Z',dbReachable:true,migrationsReachable:true};
    else if (p.endsWith('/canonical/summary')) body = {lastRun:null};
    else if (p.endsWith('/observability/summary')) body = {health:'ok',generatedAt:'2026-12-19T00:00:00Z',windows:[],retryPressure:{retryScheduled:0,retrying:0,deadLetterReady:0,permanentlyFailed:0,pressureScore:0},reconciliation:{pending:0,processing:0,completed24h:0,failed24h:0,scheduled:0,staleStateCount:0},webhookHealth:{received:0,processing:0,processed24h:0,failed24h:0,successRate24h:null},staleStates:{stuckReceived:0,fulfillmentSyncFailures:0,missingPayload:0,staleAllocations:0,scheduledReconciliationJobs:0,total:0},notes:[]};
    else if (p.endsWith('/webhooks')) body = {summary:{total:0,received:0,processed:0,failed:0,duplicates:0,needsAttention:0},events:[],coverage:{matchingCount:0,returnedCount:0,offset:0,pageSize:100,hasMore:false},topics:[]};
    else if (p.endsWith('/sync-events')) body = {items:[0,1].map(i=>({id:'synthetic-layout-'+i,type,severity:'warning',title,description,relatedWebhookEventId:null,relatedShopifyOrderId:null,relatedAllocationId:null,status:'FAILED',createdAt:'2026-12-19T09:21:51.759Z'}))};
    else if (p.endsWith('/processing-review/history')) body = {records:[],offset:0,pageSize:50,matchingCount:0,hasMore:false,status:u.searchParams.get('status')??'ALL',signalId:u.searchParams.get('signalId')};
    else if (p.endsWith('/reconciliation/history')) body = {items:[],offset:0,pageSize:50,matchingCount:0,hasMore:false};
    else if (p.endsWith('/reconciliation')) body = {summary:{stuckReceived:0,processingReviewRequiredCount:0,failedWebhooks:0,fulfillmentSyncFailures:0,missingPayload:0,staleAllocations:0,scheduledReconciliationJobs:0,missingShopifyOrders:0,total:0},items:[]};
    else throw Error('Unexpected layout-test endpoint: '+p);
    await route.fulfill({json:body});
  });
  await page.setViewportSize({width,height:900});
  try {
    for (const [profile, text] of profiles) {
      description = text;
      title = profile === 'multiple-long-values' ? 'Synthetic title '+'f'.repeat(256) : 'Webhook ingestion needs attention';
      type = profile === 'multiple-long-values' ? 'synthetic-reference-'+'b'.repeat(256) : 'webhook_ingestion_failure';
      await page.goto('/admin/diagnostics');
      await expect(page.getByRole('heading',{name:'Order State Inspector'})).toBeVisible();
      const rows = page.locator('.op-event-row').filter({hasText:title});
      await expect(rows).toHaveCount(2);
      const message = rows.first().locator(':scope > div > p');
      expect(await message.textContent()).toBe(text);
      await rows.first().scrollIntoViewIfNeeded();
      const measured = await message.evaluate(e => {
        const row = e.closest('.op-event-row')!, parent=e.parentElement!, range=document.createRange();range.selectNodeContents(e);
        const b=parent.getBoundingClientRect();const s=getComputedStyle(e);
        return {viewport:innerWidth,document:document.documentElement.scrollWidth,rowWidth:row.getBoundingClientRect().width,textContainerWidth:b.width,text:e.textContent,overflowX:s.overflowX,overflowWrap:s.overflowWrap,whiteSpace:s.whiteSpace,lineRects:[...range.getClientRects()].map(r=>({left:r.left,right:r.right,width:r.width})),containerLeft:b.left,containerRight:b.right};
      });
      measurements.push({profile,...measured});
      expect(measured.document).toBeLessThanOrEqual(width+1); // <=1px only for browser subpixel rounding.
      expect(measured.overflowX).toBe('visible');
      expect(measured.text).toBe(text);
      for (const r of measured.lineRects) { expect(r.left).toBeGreaterThanOrEqual(measured.containerLeft-1); expect(r.right).toBeLessThanOrEqual(measured.containerRight+1); }
      if (profile === 'ordinary' || profile.startsWith('original-')) await page.screenshot({path:info.outputPath(profile+'.png')});
    }
    expect(errors).toEqual([]);
    expect(network.filter(r=>r.method!=='GET')).toHaveLength(0);
  } finally {
    await info.attach('layout-measurements-and-network',{body:JSON.stringify({measurements,network,errors,syntheticHTTP:true},null,2),contentType:'application/json'});
  }
});

test('WP5 Vendor Payments complete navigation states exact links failures session and narrow layout',async({page,baseURL},info)=>{
 const {vendorPaymentRegistryFixture,paymentEvidenceFixture,settlementDetailFixture,financialSourceRegistryFixture,financialSourceFixture}=await import('../support/finance-position-ui-fixtures');const {registryRequest}=await import('../../src/lib/api/contracts');const requests:Array<{path:string;method:string;vendor:string|null}>=[],errors:string[]=[];let mode='normal',release!:()=>void,gate:Promise<void>|null=null;page.on('pageerror',e=>errors.push(e.message));
 await page.route(new URL(baseURL!).origin+'/api/**',async route=>{const req=route.request(),u=new URL(req.url()),v=req.headers()['x-vendor-id']??'vendor-a';requests.push({path:u.pathname+u.search,method:req.method(),vendor:req.headers()['x-vendor-id']??null});if(req.method()!=='GET')throw Error('WP5 read-only browser attempted mutation');let body:unknown;
 if(u.pathname==='/api/auth/me')body={user:{id:'wp5-vendor',name:'Synthetic Vendor',email:'synthetic@example.test',role:'vendor',status:'active',vendorAccess:[{vendorId:'vendor-a',vendorName:'Vendor A',status:'active'}]}};
 else if(u.pathname==='/api/finance/position')body=positionFixture({audience:'VENDOR',vendorId:v});
 else if(u.pathname==='/api/finance/settlements'){const d=settlementDetailFixture(v),row={settlementId:d.settlementId,vendorId:v,currency:d.currency,status:d.status,createdAt:d.createdAt,approvedAt:d.approvedAt,cancelledAt:d.cancelledAt,contract:d.contract,currentAuthority:d.currentAuthority,verification:d.verification,reason:d.reason,totals:d.totals};body={version:1,asOf:d.asOf,vendorId:v,readOnly:true,page:{requestCursor:null,nextCursor:null,totalRecords:1,matchingCount:1,query:registryRequest('settlements',Object.fromEntries(u.searchParams)).query},coverage:{limit:50,returned:1,hasMore:false,complete:true},settlements:[row]};}
 else if(u.pathname.startsWith('/api/finance/settlements/'))body=settlementDetailFixture(v);
 else if(u.pathname==='/api/finance/obligations'||u.pathname.startsWith('/api/finance/obligations/')){const d=financialSourceFixture(v,'VENDOR','VENDOR_DEBT');d.reference.id='debt-'+v;d.amounts.reference.id='debt-'+v;const registry=financialSourceRegistryFixture(v,'VENDOR');registry.sources=[d];body=u.pathname==='/api/finance/obligations'?registry:d;}
 else if(u.pathname==='/api/finance/payments'){if(mode==='loading'&&gate)await gate;if(mode==='error')return route.fulfill({status:503,contentType:'application/json',body:'{"message":"Synthetic payments unavailable"}'});body=vendorPaymentRegistryFixture(v,'VENDOR',Object.fromEntries(u.searchParams),mode==='empty'?0:51);}
 else if(u.pathname.startsWith('/api/finance/payments/')){const id=decodeURIComponent(u.pathname.split('/').pop()!);if(id.includes('foreign'))return route.fulfill({status:404,contentType:'application/json',body:'{"message":"Payment unavailable"}'});const i=Number(id.split('-').pop());const detail=paymentEvidenceFixture(v,'VENDOR',['DRAFT','REVIEW','PAID','CANCELLED','CASHLESS_COMPLETED'][i%5]??'PAID',id);if(i===2)detail.paymentReference='SYNTHETIC-EFT-'+('LONGREFERENCE'.repeat(16));body=detail;}
 else return route.fulfill({status:404,contentType:'application/json',body:'{"message":"Unexpected guarded fixture"}'});return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});});
 const shot=async(name:string)=>page.screenshot({path:info.outputPath(name+'.png'),fullPage:false});await page.goto('/finance');for(const name of ['Overview','Transactions','Settlements','Payments','Adjustments & Debt'])await expect(page.getByRole('tab',{name,exact:true})).toBeVisible();await page.getByRole('tab',{name:'Payments',exact:true}).click();await expect(page.getByText('51 matching / 51 authorized · 50 per page')).toBeVisible();await shot('wp5-vendor-registry');
 for(const [index,name]of [[0,'draft'],[1,'review'],[2,'paid'],[3,'cancelled'],[4,'cashless']] as const){await page.getByRole('button',{name:`payment-vendor-a-000${index}`,exact:true}).click();const d=page.getByRole('region',{name:'Exact payment detail'});await expect(d).toBeVisible();await expect(d.getByText('Applicable approved authority')).toBeVisible();await expect(d.getByText('Commission VAT',{exact:true})).toBeVisible();await expect(d.getByRole('link',{name:'Settlement settlement-vendor-a'})).toHaveAttribute('href','/finance?settlementId=settlement-vendor-a');await expect(d.getByRole('button',{name:/Mark Paid|Cancel|EFT/})).toHaveCount(0);await expect(d.getByText(/IBAN|synthetic-admin/)).toHaveCount(0);await d.evaluate(el=>el.scrollIntoView({block:'start'}));await shot('wp5-vendor-'+name);}
 await page.getByLabel('Recorded paid from',{exact:true}).fill('2026-03-01');await page.getByLabel('Recorded paid through',{exact:true}).fill('2026-03-31');await page.getByRole('button',{name:'Apply paid period'}).click();await expect(page.getByText('10 matching / 51 authorized · 50 per page')).toBeVisible();await expect(page.getByRole('button',{name:'payment-vendor-a-0000',exact:true})).toHaveCount(0);await shot('wp6-vendor-paid-period');
 await page.getByRole('combobox',{name:/Payment status/}).selectOption('REVIEW');await expect(page.getByText('No authorized payments match these filters.')).toBeVisible();await page.getByRole('button',{name:'Clear paid period'}).click();await expect(page.getByRole('button',{name:'payment-vendor-a-0001',exact:true})).toBeVisible();await page.getByRole('combobox',{name:/Payment status/}).selectOption('all');await expect(page.getByText('51 matching / 51 authorized · 50 per page')).toBeVisible();
 // Combined navigation: exact related evidence is independent of the payment date/page.
 await page.getByLabel('Recorded paid from',{exact:true}).fill('2026-03-01');await page.getByLabel('Recorded paid through',{exact:true}).fill('2026-03-31');await page.getByRole('button',{name:'Apply paid period'}).click();await expect(page.getByText('10 matching / 51 authorized · 50 per page')).toBeVisible();await page.getByRole('button',{name:'payment-vendor-a-0002',exact:true}).click();await page.getByRole('region',{name:'Exact payment detail'}).getByRole('link',{name:'Settlement settlement-vendor-a',exact:true}).click();await expect(page.getByRole('region',{name:'Order-based Settlement details'})).toBeVisible();await shot('combined-payment-related-settlement');await page.getByRole('tab',{name:'Payments',exact:true}).click();await expect(page.getByText('51 matching / 51 authorized · 50 per page')).toBeVisible();await expect(page.getByLabel('Recorded paid from',{exact:true})).toHaveValue('');
 await page.getByRole('button',{name:'payment-vendor-a-0002',exact:true}).click();const sourceRef=paymentEvidenceFixture('vendor-a','VENDOR','PAID','payment-vendor-a-0002').sources[0].reference;await page.getByRole('region',{name:'Exact payment detail'}).getByText('Financial source evidence',{exact:true}).click();await page.getByRole('region',{name:'Exact payment detail'}).getByRole('link',{name:sourceRef.type+' · '+sourceRef.id,exact:true}).click();await expect(page.getByRole('region',{name:'Exact financial source detail'})).toBeVisible();await shot('combined-payment-related-source');await page.getByRole('tab',{name:'Overview',exact:true}).click();await expect(page.getByRole('region',{name:'Yetkili finansal genel görünüm'})).toBeVisible();await page.getByRole('tab',{name:'Payments',exact:true}).click();await expect(page.getByText('51 matching / 51 authorized · 50 per page')).toBeVisible();
 await page.getByRole('button',{name:'Next',exact:true}).click();await expect(page.getByRole('button',{name:'payment-vendor-a-0050'})).toBeVisible();await page.goto('/finance?paymentId=payment-vendor-a-0002');await expect(page.getByRole('region',{name:'Exact payment detail'})).toContainText('payment-vendor-a-0002');await page.setViewportSize({width:390,height:844});await page.getByRole('region',{name:'Exact payment detail'}).evaluate(el=>el.scrollIntoView({block:'start'}));await shot('wp5-vendor-narrow');const dimensions=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);
 await page.goto('/finance?paymentId=foreign-payment');await expect(page.getByText('Payment detail unavailable',{exact:true})).toBeVisible();await shot('wp5-vendor-foreign');mode='error';await page.goto('/finance?paymentId=payment-vendor-a-0002');await expect(page.getByText('Payments unavailable',{exact:true})).toBeVisible();mode='empty';await page.getByRole('button',{name:'Retry',exact:true}).click();await expect(page.getByText('No authorized payments match these filters.')).toBeVisible();mode='loading';gate=new Promise(r=>release=r);await page.reload();await expect(page.getByText('Loading payments',{exact:true})).toBeVisible();await shot('wp5-vendor-loading');mode='normal';release();await expect(page.getByRole('button',{name:'payment-vendor-a-0000'})).toBeVisible();expect(errors).toEqual([]);writeFileSync(info.outputPath('wp5-vendor-network.json'),JSON.stringify({requests,errors,dimensions,evidence:'Synthetic HTTP through real transport; PostgreSQL authority separate'},null,2));
});

test('WP5 Admin existing Payment Preparation evidence banking timeline and Vendor switching',async({page,baseURL},info)=>{
 const {paymentEvidenceFixture}=await import('../support/finance-position-ui-fixtures');const f=await installPaymentFixtures(page,baseURL!);const requests:string[]=[],errors:string[]=[];let release!:()=>void,gate:Promise<void>|null=null;page.on('pageerror',e=>errors.push(e.message));
 await page.route(new URL(baseURL!).origin+'/api/finance/payments/*',async route=>{if(route.request().method()!=='GET')throw Error('Payment evidence mutation forbidden');const u=new URL(route.request().url()),id=decodeURIComponent(u.pathname.split('/').pop()!),v=route.request().headers()['x-vendor-id']!;requests.push(v+':'+id);if(gate&&v==='vendor-a')await gate;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(paymentEvidenceFixture(v,'ADMIN',id.split('-')[1]?.toUpperCase()??'PAID',id))});});

 await page.route(new URL(baseURL!).origin+'/api/admin/payout-batches**',async route=>{
  const u=new URL(route.request().url()),v=u.searchParams.get('vendorId')??route.request().headers()['x-vendor-id']??'vendor-a';if(route.request().method()!=='GET')throw Error('WP5 inspection must not mutate');
  const rows=['PAID','DRAFT','REVIEW','CANCELLED','CASHLESS_COMPLETED'].map(status=>{const d=paymentEvidenceFixture(v,'ADMIN',status,'wp5-'+status.toLowerCase()+'-'+v);return {id:d.id,vendorId:v,status:status.toLowerCase(),currency:'TRY',grossAmount:'1200.00',commissionAmount:'160.00',commissionVatAmount:'40.00',shippingDeductionAmount:'0.00',refundAmount:'0.00',netAmount:status==='CASHLESS_COMPLETED'?'0.00':'900.00',r1OffsetAmount:'100.00',createdByUserId:'synthetic-admin',paidAt:d.paidAt,paidByUserId:status==='PAID'?'synthetic-admin':null,paymentReference:d.paymentReference,internalNote:null,createdAt:d.createdAt,updatedAt:d.updatedAt,lineCount:1};});
  const ready={summary:{grossSales:'0.00',refunds:'0.00',netRevenue:'0.00',platformFee:'0.00',payoutEstimate:'0.00',payoutStatus:'ready'},payoutBatchSummary:{eligibleRowCount:0,eligibleNetAmount:'0.00',blockedRowCount:0,latestBatch:null},records:[]};
  const data=u.pathname==='/api/admin/payout-batches'?paymentHistoryFixture(v,rows as any,ready as any,Object.fromEntries(u.searchParams),v==='vendor-a'?'Vendor A':'Vendor B'):rows.find(r=>r.id===decodeURIComponent(u.pathname.split('/').pop()!));return route.fulfill({status:data?200:404,contentType:'application/json',body:JSON.stringify(data??{message:'Unavailable'})});
 });
 const choose=async(name:string)=>{await page.getByRole('button',{name:/Select vendor:/}).click();await page.getByRole('option',{name:new RegExp(name)}).click();};const shot=async(name:string)=>page.screenshot({path:info.outputPath(name+'.png'),fullPage:true});await page.goto('/admin/finance/payment-preparation');await choose('Vendor A');await expect(page.getByLabel('Payment preparation queue')).toBeVisible();await shot('wp5-admin-list');await expect(page.getByText('Preparation month (UTC)',{exact:true}).first()).toBeVisible();await page.getByPlaceholder('Vendor, payment, issue').fill('wp5-paid-vendor-a');await expect(page.locator('.payment-preparation-table .op-table-row[role="button"]')).toHaveCount(1);await shot('wp6-admin-exact-search');await page.getByPlaceholder('Vendor, payment, issue').fill('');await page.locator('.payment-preparation-table .op-table-row[role="button"]').filter({hasText:'Paid'}).first().click();const panel=page.getByLabel('Payment preparation detail panel');await expect(panel.getByText('Applicable approved authority')).toBeVisible();await expect(panel.getByText('Commission VAT',{exact:true})).toBeVisible();await expect(panel.getByRole('link',{name:'Settlement settlement-vendor-a'})).toHaveAttribute('href','/admin/finance/settlement-approvals?approvalId=settlement-vendor-a');await panel.getByText('Applicable approved authority').scrollIntoViewIfNeeded();await shot('wp5-admin-paid-evidence');await panel.getByText('Banking evidence · Admin inspection').click();await expect(panel.getByText('Captured destination',{exact:true})).toBeVisible();await expect(panel.getByText('Current Vendor profile',{exact:true})).toBeVisible();await panel.getByText('Captured destination',{exact:true}).scrollIntoViewIfNeeded();await shot('wp5-admin-banking');await expect(panel.getByText('REVIEW commencement')).toBeVisible();await expect(panel.getByText('Historical date unavailable').first()).toBeVisible();await panel.getByText('Timeline',{exact:true}).scrollIntoViewIfNeeded();await shot('wp5-admin-timeline');
 gate=new Promise(r=>release=r);await page.reload();await expect(page.getByLabel('Payment preparation queue')).toBeVisible();await page.locator('.payment-preparation-table .op-table-row[role="button"]').filter({hasText:'Paid'}).first().click();await choose('Vendor B');release();gate=null;await expect(page.getByText('Selected Vendor:',{exact:false})).toContainText('vendor-b');await expect(panel.getByText('Settlement settlement-vendor-a')).toHaveCount(0);await page.setViewportSize({width:390,height:844});await page.locator('.payment-preparation-table .op-table-row[role="button"]').filter({hasText:'Paid'}).first().click();await expect(panel.getByText('Applicable approved authority')).toBeVisible();await shot('wp5-admin-narrow');const dimensions=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);expect(errors).toEqual([]);expect(f.paymentRequests.filter(x=>x.method!=='GET')).toHaveLength(0);await page.goto('/finance?paymentId=wp5-paid-vendor-b');await expect(page.getByRole('tab',{name:'Payments',exact:true})).toHaveCount(0);await expect(page.getByRole('link',{name:'Open existing Admin Payment Preparation'})).toHaveAttribute('href','/admin/finance/payment-preparation?paymentId=wp5-paid-vendor-b');writeFileSync(info.outputPath('wp5-admin-network.json'),JSON.stringify({requests,errors,dimensions,mutations:[]},null,2));
});


test('WP6 Admin and Vendor record-created periods preserve complete exact inspection and context',async({page,baseURL},info)=>{
 const f=await installIntegratedFinanceFixtures(page,baseURL!);const requests:Array<{vendor:string|null;query:Record<string,string>}>=[];
 const recent=new Date().toISOString(),old='2000-01-01T10:00:00.000Z';
 await page.route(new URL(baseURL!).origin+'/api/finance/transactions**',async route=>{const req=route.request(),u=new URL(req.url()),vendor=req.headers()['x-vendor-id'];if(req.method()!=='GET')throw Error('WP6 inspection mutation forbidden');requests.push({vendor,query:Object.fromEntries(u.searchParams)});let records=[{id:'wp6-current-'+vendor,type:'sale',amount:'400.00',status:'pending',description:'Synthetic current',relatedOrderNumber:'70101',createdAt:recent},{id:'wp6-old-'+vendor,type:'refund',amount:'88.00',status:'pending',description:'Synthetic older',relatedOrderNumber:'70102',createdAt:old}];records=records.filter(r=>(!u.searchParams.get('createdFrom')||r.createdAt>=u.searchParams.get('createdFrom')!)&&(!u.searchParams.get('createdBefore')||r.createdAt<u.searchParams.get('createdBefore')!));await route.fulfill({contentType:'application/json',body:JSON.stringify({vendorId:vendor,records,hasNextPage:false,nextCursor:null})});});
 for(const role of ['admin','vendor']){f.integrated.role=role;await page.goto('/finance');if(role==='admin')await chooseIntegratedVendor(page,'Vendor A');await page.getByRole('tab',{name:'Transactions',exact:true}).click();const table=page.locator('.finance-op-table');const period=page.getByRole('combobox',{name:'Financial record created period'});await expect(period).toHaveValue('all');await expect(table.getByText('#70102',{exact:true})).toBeVisible();await period.selectOption('month');await expect(table.getByText('#70102',{exact:true})).toHaveCount(0);await expect(table.getByText('#70101',{exact:true})).toBeVisible();expect(requests.at(-1)?.query.createdFrom).toBeTruthy();expect(requests.at(-1)?.query.createdBefore).toBeTruthy();await period.selectOption('week');await expect(table.getByText('#70101',{exact:true})).toBeVisible();await page.screenshot({path:info.outputPath('wp6-'+role+'-record-period.png'),fullPage:true});await page.getByRole('button',{name:'Reset',exact:true}).click();await expect(period).toHaveValue('all');await expect(table.getByText('#70102',{exact:true})).toBeVisible();await page.setViewportSize({width:390,height:844});await period.scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('wp6-'+role+'-390.png'),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);await page.setViewportSize({width:1280,height:900});}
 expect(f.errors).toEqual([]);expect(f.allRequests.filter(r=>r.method!=='GET')).toHaveLength(0);await info.attach('wp6-date-network',{body:JSON.stringify({requests,evidence:'Synthetic HTTP; PostgreSQL reader acceptance is separate'},null,2),contentType:'application/json'});
});
