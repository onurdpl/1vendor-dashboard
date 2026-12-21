import type {FinancePositionResponse,FinancePositionScope,FinancePositionAmount} from './api/contracts';

/** Scope checks supplement backend authorization; they never grant access. */
export function assertFinancePositionScope(data:FinancePositionResponse,scope:FinancePositionScope):FinancePositionResponse {
  if(!data||data.version!==1||data.readOnly!==true||data.executionPermission!==false||data.timezone!=='Europe/Istanbul'||
    data.scope?.audience!==scope.audience||data.scope.vendorId!==scope.vendorId||!Number.isFinite(Date.parse(data.asOf))||
    !Array.isArray(data.amounts)||!Array.isArray(data.settlements)||!Array.isArray(data.sources)||!Array.isArray(data.payments)||!Array.isArray(data.pipeline)||
    !data.coverage||!Number.isSafeInteger(data.coverage.vendors)||data.coverage.vendors<0)
    throw new Error('Finance position response does not match the requested scope.');
  const amounts=(rows:FinancePositionAmount[])=>{
    const keys=new Set<string>();
    for(const a of rows){const key=JSON.stringify([a.currency,a.contract,a.position]);
      if(keys.has(key)||typeof a.knownSubtotalMinor!=='string'||!/^\-?\d+$/.test(a.knownSubtotalMinor)||!(a.totalMinor===null||typeof a.totalMinor==='string'&&/^\-?\d+$/.test(a.totalMinor))||
        !['VERIFIED','UNKNOWN','ESTIMATE'].includes(a.verification)||!Number.isSafeInteger(a.records)||!Number.isSafeInteger(a.unknownRecords)||
        a.unknownRecords<0||a.records<a.unknownRecords||((a.verification==='UNKNOWN'||a.unknownRecords>0)&&a.totalMinor!==null))
        throw new Error('Finance position monetary coverage is invalid.');
      keys.add(key);
    }
  };
  amounts(data.amounts);
  if(scope.vendorId&&[...data.settlements,...data.sources,...data.payments,...data.pipeline].some(r=>r.vendorId!==scope.vendorId))
    throw new Error('Finance position contains a foreign financial owner.');
  if(scope.audience==='VENDOR'){
    if('vendorBreakdown' in data)throw new Error('Restricted Finance response.');
  }else{
    if(!Array.isArray(data.vendorBreakdown)||data.vendorBreakdown.length!==data.coverage.vendors)
      throw new Error('Admin Finance Vendor breakdown is unavailable.');
    const vendors=new Set<string>();
    for(const row of data.vendorBreakdown){
      if(!row.vendorId||typeof row.vendorName!=='string'||vendors.has(row.vendorId)||(scope.vendorId&&row.vendorId!==scope.vendorId)||!Array.isArray(row.amounts)||row.coverage?.vendors!==1)
        throw new Error('Admin Finance Vendor breakdown scope is invalid.');
      vendors.add(row.vendorId);amounts(row.amounts);
    }
  }
  for(const p of data.payments)if(typeof p.amountMinor!=='string'||!/^\-?\d+$/.test(p.amountMinor))throw new Error('Finance payment amount is invalid.');
  return data;
}
