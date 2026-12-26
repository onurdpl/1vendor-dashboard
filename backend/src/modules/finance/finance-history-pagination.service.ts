import type {FinanceHistoryKind,FinanceHistoryScope,FinanceHistoryPage} from './finance.types.js';
/** Resource-local R03 display protocol. No writer, balance, eligibility or financial ownership logic. */
export class FinanceHistoryQueryError extends Error {}
const invalid=():never=>{throw new FinanceHistoryQueryError('Invalid history query or cursor context.');};
/** Canonical UTC inspection interval; never financial execution authority. */
export function financeHistoryInterval(from:unknown,before:unknown){
 const value=(v:unknown)=>{if(v===undefined||v==='')return undefined;if(typeof v!=='string'||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)return invalid();return v;};
 const start=value(from),end=value(before);if(start&&end&&start>=end)return invalid();return {from:start,before:end};
}
export function historyQuery(kind:FinanceHistoryKind,input:unknown,scope:FinanceHistoryScope){
 if(!input||typeof input!=='object'||Array.isArray(input))return invalid();const raw=input as Record<string,unknown>;if(raw.cursor!==undefined&&raw.cursor==='')return invalid();
 const defaults:Record<string,string>=kind==='payments'?{q:'',status:'all'}:kind==='payouts'?{q:'',status:'all',workflow:'all',period:'all',highValueOnly:'false',labelTimeZone:''}:kind==='adjustments'?{q:'',status:'all',workflow:'all',periodStart:'',periodEnd:'',highValueOnly:'false'}:{q:''};
 const allowed=[...Object.keys(defaults),'pagination','cursor',...(kind==='payments'?['paidFrom','paidBefore']:kind.startsWith('debt-')?['view']:['vendorId'])];
 if(Object.keys(raw).some(k=>!allowed.includes(k))||Object.values(raw).some(v=>typeof v!=='string')||raw.pagination!=='keyset')return invalid();
 if(kind.startsWith('debt-')){if(raw.view!==(kind==='debt-events'?'events':'offsets'))return invalid();}else if(kind!=='payments'&&raw.vendorId!==scope.vendorId)return invalid();
 const query={...defaults};for(const k of Object.keys(defaults))if(raw[k]!==undefined)query[k]=String(raw[k]);query.q=query.q.trim().toLowerCase();if(query.q.length>512)return invalid();
 if(kind==='payments'){const interval=financeHistoryInterval(raw.paidFrom,raw.paidBefore);if(interval.from)query.paidFrom=interval.from;if(interval.before)query.paidBefore=interval.before;}
 if('highValueOnly'in query&&!['true','false'].includes(query.highValueOnly))return invalid();
 if(kind==='payments'&&!['all','DRAFT','REVIEW','PAID','CANCELLED','CASHLESS_COMPLETED','APPROVED','EXECUTION_PENDING','PAID_PLACEHOLDER'].includes(query.status))return invalid();
 if(kind==='payouts'){
  if(!['all','ready_to_prepare','draft','review','approved','execution_pending','paid','cashless_completed','paid_placeholder','cancelled'].includes(query.status)||!['all','ready_to_prepare','draft','review','approved','paid','cashless_completed','cancelled'].includes(query.workflow)||!['all','current','unknown'].includes(query.period)&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(query.period))return invalid();
  try{if(!query.labelTimeZone) return invalid();new Intl.DateTimeFormat('en-US',{timeZone:query.labelTimeZone}).format(new Date(0));}catch{return invalid();}
 }
 if(kind==='adjustments'){
  if(!['all','pending','partially_applied','applied','blocked','cancelled'].includes(query.status)||!['all','needs_review','partially_applied','applied','blocked','cancelled'].includes(query.workflow))return invalid();
  for(const k of ['periodStart','periodEnd'])if(query[k]&&(!/^\d{4}-\d{2}-\d{2}$/.test(query[k])||!Number.isFinite(Date.parse(query[k]))||new Date(query[k]).toISOString().slice(0,10)!==query[k]))return invalid();
  if(query.periodStart&&query.periodEnd&&query.periodStart>query.periodEnd)return invalid();
 }
 const binding={...scope,kind,pageSize:50,query};const stable=(v:unknown)=>JSON.stringify(v);let position:{createdAt:string;id:string}|null=null;const requestCursor=raw.cursor===undefined?null:String(raw.cursor);
 if(requestCursor){try{if(requestCursor.length>32768||!/^[A-Za-z0-9_-]+$/.test(requestCursor))return invalid();const text=Buffer.from(requestCursor,'base64url').toString('utf8');if(Buffer.from(text).toString('base64url')!==requestCursor)return invalid();const token=JSON.parse(text);if(!token||Object.keys(token).sort().join(',')!=='binding,position,v'||token.v!==1||stable(token.binding)!==stable(binding)||!token.position||Object.keys(token.position).sort().join(',')!=='createdAt,id'||typeof token.position.id!=='string'||!token.position.id||typeof token.position.createdAt!=='string'||!Number.isFinite(Date.parse(token.position.createdAt))||new Date(token.position.createdAt).toISOString()!==token.position.createdAt)return invalid();position=token.position;}catch{return invalid();}}
 return {query,position,requestCursor,encode:(position:{createdAt:string;id:string})=>Buffer.from(JSON.stringify({v:1,binding,position})).toString('base64url')};
}
export const historyCompare=(a:{createdAt:string;id:string},b:{createdAt:string;id:string})=>a.createdAt===b.createdAt?(a.id===b.id?0:a.id>b.id?-1:1):a.createdAt>b.createdAt?-1:1;
export function historyWindow<T extends {createdAt:string;id:string}>(all:T[],matching:T[],protocol:ReturnType<typeof historyQuery>,firstExtra=0){
 const ordered=matching.slice().sort(historyCompare),after=protocol.position?ordered.filter(x=>historyCompare(x,protocol.position!)>0):ordered,capacity=50-(!protocol.requestCursor?firstExtra:0),rows=after.slice(0,capacity),last=rows.at(-1),hasMore=after.length>capacity;
 const page:FinanceHistoryPage={requestCursor:protocol.requestCursor,nextCursor:hasMore&&last?protocol.encode({createdAt:last.createdAt,id:last.id}):null,totalRecords:all.length,matchingCount:matching.length,query:protocol.query};return {rows,page};
}
export const referenceMatch=(q:string,refs:unknown[])=>!q||refs.some(x=>typeof x==='string'&&x.toLowerCase().includes(q));
