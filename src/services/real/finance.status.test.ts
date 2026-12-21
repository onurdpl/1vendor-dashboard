import { describe, expect, it, vi } from 'vitest';
import { __financeStatusMapping } from './finance';

describe('finance status mapping', () => {
  it('maps hold records to Recorded instead of Failed', () => {
    expect(__financeStatusMapping.mapRecordStatusLabel('hold')).toBe('Recorded');
    expect(__financeStatusMapping.mapTransactionStatus('hold')).toBe('Recorded');
  });

  it('keeps actual failed statuses as Failed', () => {
    expect(__financeStatusMapping.mapRecordStatusLabel('failed')).toBe('Failed');
    expect(__financeStatusMapping.mapRecordStatusLabel('error')).toBe('Failed');
    expect(__financeStatusMapping.mapTransactionStatus('failed')).toBe('Failed');
  });

  it('keeps completed and reconciled semantics', () => {
    expect(__financeStatusMapping.mapRecordStatusLabel('processed')).toBe('Completed');
    expect(__financeStatusMapping.mapRecordStatusLabel('reconciled')).toBe('Reconciled');
  });
});


describe('WP3B actual Settlement transport scope',()=>{
 it('uses explicit Vendor header options and exact encoded resource identity without arbitrary query scope',async()=>{
  const {apiClient}=await import('../../lib/api-client');const {getSettlementDetail,getSettlementRegistry}=await import('./finance');const {settlementDetailFixture}=await import('../../../tests/support/finance-position-ui-fixtures');const d=settlementDetailFixture();const {registryRequest}=await import('../../lib/api/contracts');const request=registryRequest('settlements');const get=vi.spyOn(apiClient,'get').mockResolvedValueOnce({version:1,vendorId:d.vendorId,settlements:[d],coverage:{limit:50,returned:1,hasMore:false,complete:true},page:{requestCursor:null,nextCursor:null,totalRecords:1,matchingCount:1,query:request.query}}).mockResolvedValueOnce(d);try{await getSettlementRegistry(d.vendorId);await getSettlementDetail(d.vendorId,d.settlementId);expect(get).toHaveBeenNthCalledWith(1,'/finance/settlements?'+request.params,{vendorId:d.vendorId,signal:undefined});expect(get).toHaveBeenNthCalledWith(2,'/finance/settlements/'+d.settlementId,{vendorId:d.vendorId,signal:undefined});}finally{get.mockRestore();}
 });
 it('rejects foreign detail and propagates real transport errors without a mock fallback',async()=>{
  const {apiClient}=await import('../../lib/api-client');const {getSettlementDetail}=await import('./finance');const {settlementDetailFixture}=await import('../../../tests/support/finance-position-ui-fixtures');const get=vi.spyOn(apiClient,'get').mockResolvedValueOnce(settlementDetailFixture('vendor-b')).mockRejectedValueOnce(Error('real transport failed'));try{await expect(getSettlementDetail('vendor-a','settlement-vendor-a')).rejects.toThrow('scope mismatch');await expect(getSettlementDetail('vendor-a','settlement-vendor-a')).rejects.toThrow('real transport failed');expect(get).toHaveBeenCalledTimes(2);}finally{get.mockRestore();}
 });
});


describe('R04F scoped complete Order financial retrieval', () => {
 it('traverses existing reference pages without a total cap or dashboard fallback',async()=>{
  const {runtimeServices}=await import('../runtime-services');const {getOrderFinanceRecords}=await import('../../lib/api/finance');
  const call=vi.spyOn(runtimeServices.finance,'transactions');const row=(id:string)=>({id} as never);
  call.mockResolvedValueOnce({vendorId:'own',records:[row('old-a')],hasNextPage:true,nextCursor:'next'}).mockResolvedValueOnce({vendorId:'own',records:[row('old-b')],hasNextPage:false,nextCursor:null});
  try{const result=await getOrderFinanceRecords({vendorId:'own',sourceShopifyOrderId:'gid://shopify/Order/exact',audience:'admin'});expect(result.records.map(x=>x.id)).toEqual(['old-a','old-b']);expect(call).toHaveBeenCalledTimes(2);for(const request of call.mock.calls)expect(request[1]).toMatchObject({reference:{type:'sourceShopifyOrderId',id:'gid://shopify/Order/exact'}});expect(call.mock.calls[1][1]).toMatchObject({cursor:'next'});}finally{call.mockRestore();}
 });
 it('rejects foreign scope,invalid continuation,duplicate records and failed later pages without partial success',async()=>{
  const {runtimeServices}=await import('../runtime-services');const {getOrderFinanceRecords}=await import('../../lib/api/finance');const call=vi.spyOn(runtimeServices.finance,'transactions');const options={vendorId:'own',sourceShopifyOrderId:'exact',audience:'admin' as const};
  try{call.mockResolvedValueOnce({vendorId:'foreign',records:[],hasNextPage:false,nextCursor:null});await expect(getOrderFinanceRecords(options)).rejects.toThrow('scope mismatch');
   call.mockResolvedValueOnce({vendorId:'own',records:[],hasNextPage:true,nextCursor:null});await expect(getOrderFinanceRecords(options)).rejects.toThrow('continuation');
   call.mockResolvedValueOnce({vendorId:'own',records:[{id:'one'} as never],hasNextPage:true,nextCursor:'next'}).mockResolvedValueOnce({vendorId:'own',records:[{id:'one'} as never],hasNextPage:false,nextCursor:null});await expect(getOrderFinanceRecords(options)).rejects.toThrow('repeated');
   call.mockResolvedValueOnce({vendorId:'own',records:[{id:'one'} as never],hasNextPage:true,nextCursor:'next'}).mockRejectedValueOnce(Error('Later page failed'));await expect(getOrderFinanceRecords(options)).rejects.toThrow('Later page failed');
  }finally{call.mockRestore();}
 });
 it('does not request unverified empty scope or continue an aborted Order request',async()=>{
  const {runtimeServices}=await import('../runtime-services');const {getOrderFinanceRecords}=await import('../../lib/api/finance');const call=vi.spyOn(runtimeServices.finance,'transactions');try{
   await expect(getOrderFinanceRecords({vendorId:'',sourceShopifyOrderId:'exact',audience:'admin'})).rejects.toThrow('scope');
   const controller=new AbortController();controller.abort();await expect(getOrderFinanceRecords({vendorId:'own',sourceShopifyOrderId:'exact',audience:'admin',signal:controller.signal})).rejects.toMatchObject({name:'AbortError'});expect(call).not.toHaveBeenCalled();
  }finally{call.mockRestore();}
 });
});

describe('R04F2 complete legacy reference discovery',()=>{
 it('traverses candidate pages without exposing unrelated history or selecting a first match',async()=>{
  const {runtimeServices}=await import('../runtime-services');const {getFinanceReferenceCandidates}=await import('../../lib/api/finance');
  const call=vi.spyOn(runtimeServices.finance,'transactions');const row=(id:string)=>({id,shopifyOrderId:'local-order'} as never);
  call.mockResolvedValueOnce({vendorId:'own',records:[row('a')],hasNextPage:true,nextCursor:'next'}).mockResolvedValueOnce({vendorId:'own',records:[row('b')],hasNextPage:false,nextCursor:null});
  try{const aliases=[{type:'shopifyOrder' as const,value:'local-order'}];const result=await getFinanceReferenceCandidates({vendorId:'own',aliases,audience:'admin'});expect(result.records.map(x=>x.id)).toEqual(['a','b']);expect(call).toHaveBeenNthCalledWith(2,'own',expect.objectContaining({legacyReferences:aliases,cursor:'next'}));}finally{call.mockRestore();}
 });
 it.each(['foreign','continuation','duplicate','unrelated','later-error','repeated-cursor','invalid-end'] as const)('rejects %s without successful partial candidates',async mode=>{
  const {runtimeServices}=await import('../runtime-services');const {getFinanceReferenceCandidates}=await import('../../lib/api/finance');const call=vi.spyOn(runtimeServices.finance,'transactions');const row={id:'a',shopifyOrderNumber:'101'} as never;
  const page={vendorId:'own',records:[row],hasNextPage:true,nextCursor:'next'};
  if(mode==='foreign')call.mockResolvedValueOnce({...page,vendorId:'foreign'});
  if(mode==='continuation')call.mockResolvedValueOnce({...page,nextCursor:null});
  if(mode==='duplicate')call.mockResolvedValueOnce(page).mockResolvedValueOnce({...page,hasNextPage:false,nextCursor:null});
  if(mode==='unrelated')call.mockResolvedValueOnce({...page,records:[{id:'foreign-relation',shopifyOrderNumber:'other'} as never]});
  if(mode==='later-error')call.mockResolvedValueOnce(page).mockRejectedValueOnce(Error('Later page failed'));
  if(mode==='repeated-cursor')call.mockResolvedValueOnce(page).mockResolvedValueOnce({...page,records:[]});
  if(mode==='invalid-end')call.mockResolvedValueOnce({...page,hasNextPage:false});
  try{await expect(getFinanceReferenceCandidates({vendorId:'own',aliases:[{type:'order',value:'101'}],audience:'admin'})).rejects.toThrow();}finally{call.mockRestore();}
 });
 it('rejects empty scope and aborted requests before transport',async()=>{
  const{runtimeServices}=await import('../runtime-services');const{getFinanceReferenceCandidates}=await import('../../lib/api/finance');const call=vi.spyOn(runtimeServices.finance,'transactions');const controller=new AbortController();controller.abort();try{await expect(getFinanceReferenceCandidates({vendorId:'',aliases:[],audience:'admin'})).rejects.toThrow();await expect(getFinanceReferenceCandidates({vendorId:'own',aliases:[{type:'order',value:'101'}],audience:'admin',signal:controller.signal})).rejects.toMatchObject({name:'AbortError'});expect(call).not.toHaveBeenCalled();}finally{call.mockRestore();}
 });
 it('preserves authenticated explicit Vendor transport and encodes aliases independently of typed references',async()=>{
  const {apiClient}=await import('../../lib/api-client');const{getFinanceTransactions}=await import('./finance');const get=vi.spyOn(apiClient,'get').mockResolvedValue({vendorId:'own',records:[],hasNextPage:false,nextCursor:null});const aliases=[{type:'order' as const,value:'101'},{type:'refund' as const,value:'501'}];try{await getFinanceTransactions({vendorId:'own',legacyReferences:aliases});const [path,options]=get.mock.calls[0];expect(JSON.parse(new URL(String(path),'http://local').searchParams.get('legacyReferences')!)).toEqual(aliases);expect(options).toMatchObject({vendorId:'own'});}finally{get.mockRestore();}
 });
});

describe('R04G2 global read-only inspection transport',()=>{
 const page={readOnly:true,asOf:'2024-01-01',records:[],coverage:{available:true,totalRecords:0,knownRecords:0,returnedRecords:0,pageSize:50,hasNextPage:false,nextCursor:null}};
 it('omits incidental Vendor scope and preserves exact job/branch/cursor identity',async()=>{
  const{apiClient}=await import('../../lib/api-client');const{getScheduledJobHistory,getScheduledJobHistoryDetail,getScheduledJobEvidence}=await import('./finance');const get=vi.spyOn(apiClient,'get').mockResolvedValueOnce(page).mockResolvedValueOnce({readOnly:true,run:{id:'exact-job'}}).mockResolvedValueOnce({...page,jobRunId:'exact-job',kind:'references'});try{await getScheduledJobHistory({cursor:'next'});await getScheduledJobHistoryDetail('exact-job');await getScheduledJobEvidence('exact-job','references',{cursor:'child'});expect(get).toHaveBeenNthCalledWith(1,'/admin/finance/settlement-schedules/auto-draft-job-runs?cursor=next',{skipVendorContext:true,signal:undefined});expect(get).toHaveBeenNthCalledWith(3,'/admin/finance/settlement-schedules/auto-draft-job-runs/exact-job/evidence?kind=references&cursor=child',{skipVendorContext:true,signal:undefined});}finally{get.mockRestore();}
 });
 it('rejects a foreign JobRun or branch response instead of rendering it',async()=>{
  const{apiClient}=await import('../../lib/api-client');const{getScheduledJobHistoryDetail,getScheduledJobEvidence}=await import('./finance');const get=vi.spyOn(apiClient,'get').mockResolvedValueOnce({readOnly:true,run:{id:'other'}}).mockResolvedValueOnce({...page,jobRunId:'exact',kind:'outcomes'});try{await expect(getScheduledJobHistoryDetail('exact')).rejects.toThrow('identity mismatch');await expect(getScheduledJobEvidence('exact','references')).rejects.toThrow('identity mismatch');}finally{get.mockRestore();}
 });
 it('rejects invalid coverage and propagates real failures without mock empty data',async()=>{
  const{apiClient}=await import('../../lib/api-client');const{getScheduledJobHistory}=await import('./finance');const get=vi.spyOn(apiClient,'get').mockResolvedValueOnce({...page,coverage:{...page.coverage,pageSize:100}}).mockRejectedValueOnce(Error('Real inspection failed'));try{await expect(getScheduledJobHistory()).rejects.toThrow('verified');await expect(getScheduledJobHistory()).rejects.toThrow('Real inspection failed');}finally{get.mockRestore();}
 });
});

it('R04G2 transports known partial outcomes without inventing a complete zero',async()=>{
 const{apiClient}=await import('../../lib/api-client');const{getScheduledJobEvidence}=await import('./finance');const response={readOnly:true,asOf:'2024-01-01',jobRunId:'exact',kind:'outcomes',records:[{position:0,vendorId:'own',state:'FAILED',reason:'Preserved verified failure'}],coverage:{available:false,totalRecords:null,knownRecords:1,returnedRecords:1,pageSize:50,hasNextPage:false,nextCursor:null}};const get=vi.spyOn(apiClient,'get').mockResolvedValue(response);try{const result=await getScheduledJobEvidence('exact','outcomes');expect(result.records).toHaveLength(1);expect(result.coverage.totalRecords).toBeNull();}finally{get.mockRestore();}
});
