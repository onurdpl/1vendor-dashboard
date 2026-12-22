import {formatCurrency} from '../../services/real/formatting';
import type {ReactNode} from 'react';
import {getDebtHistoryPage,getDebtHistoryEvent} from '../../lib/api/finance';
import type {DebtEventHistoryPage,DebtOffsetHistoryPage,VendorDebtHistory,VendorDebtHistoryEvent} from '../../lib/api/contracts';
import {useEffect,useState} from 'react';
import {useQueryResource} from '../../hooks/useQueryResource';
import {queryKeys} from '../../lib/api/queryKeys';
import type {FinanceHistoryPage,HistoryReadQuery} from '../../lib/api/contracts';
/** Only F03/F04/F05 navigation; separate from R02B and financial action authority. */
export function useFinanceHistory<T extends {page:FinanceHistoryPage}>(kind:string,audience:string,vendorId:string,owner:string,query:HistoryReadQuery,load:(q:HistoryReadQuery,signal:AbortSignal)=>Promise<T>,enabled=true){
 const key=JSON.stringify([kind,audience,vendorId,owner,query]);type State={key:string;stack:Array<string|null>;index:number;target:{cursor:string|null;index:number}|null;confirmed:T|null};
 const [state,setState]=useState<State>({key,stack:[null],index:0,target:null,confirmed:null});const current:State=state.key===key?state:{key,stack:[null],index:0,target:null,confirmed:null};
 const cursor=current.target?current.target.cursor:current.stack[current.index],resource=useQueryResource(queryKeys.finance.history(kind,audience,vendorId,owner,query,cursor),({signal})=>load({...query,...(cursor?{cursor}:{})},signal),{enabled,placeholderData:()=>undefined,retry:false});
 useEffect(()=>{if(state.key!==key){setState({key,stack:[null],index:0,target:null,confirmed:null});return;}if(resource.data)setState(s=>{if(s.key!==key||(s.target?s.target.cursor:s.stack[s.index])!==cursor)return s;const index=s.target?.index??s.index;if(!s.target&&s.confirmed===resource.data)return s;return {...s,index,stack:s.target?[...s.stack.slice(0,index),cursor]:s.stack,target:null,confirmed:resource.data};});},[resource.data,key,cursor,state.key]);
 return {...resource,data:resource.data??current.confirmed,isError:Boolean(resource.error&&!current.confirmed),index:current.index,
 next:()=>{if(resource.data?.page.nextCursor&&!resource.isFetching)setState({...current,target:{cursor:resource.data.page.nextCursor,index:current.index+1}});},
 previous:()=>{if(current.index>0&&!resource.isFetching)setState({...current,target:{cursor:current.stack[current.index-1],index:current.index-1}});},
 refresh:()=>{setState({key,stack:[null],index:0,target:null,confirmed:null});if(!cursor)void resource.refetch();},
 canNext:!resource.error&&!resource.isFetching&&Boolean(resource.data?.page.nextCursor),canPrevious:!resource.isFetching&&current.index>0};
}
export function FinanceHistoryNavigation({history:h}:{history:{data:{page:FinanceHistoryPage}|null;index:number;isFetching:boolean;error:string|null;canNext:boolean;canPrevious:boolean;next:()=>void;previous:()=>void;refresh:()=>void;refetch:()=>unknown}}){return <div aria-label="History pagination"><button type="button" disabled={!h.canPrevious} onClick={h.previous}>Previous</button><button type="button" disabled={!h.canNext} onClick={h.next}>Next</button><button type="button" disabled={h.isFetching} onClick={h.refresh}>Refresh history</button><p role="status">{h.isFetching?'Loading history page…':h.data?`${h.data.page.matchingCount} matching / ${h.data.page.totalRecords} authorized · 50 per page`:''}</p>{h.error&&h.data&&<p role="alert">Page request failed; the confirmed page remains visible. {h.error} <button type="button" onClick={()=>void h.refetch()}>Retry page</button></p>}<p>Live history: refresh for new records ahead of this position or records moved by updates.</p></div>;}

export function DebtHistoryWorkspace({vendorId,audience,owner,enabled,render}:{vendorId:string;audience:'ADMIN'|'VENDOR';owner:string;enabled:boolean;render:(data:{history:VendorDebtHistory|null;loading:boolean;error:string|null;selectedEvent:VendorDebtHistoryEvent|null;onSelectEvent:(id:string)=>void})=>ReactNode}){
 const [search,setSearch]=useState(''),[offsetSearch,setOffsetSearch]=useState(''),[selected,setSelected]=useState<string|null>(null);
 const events=useFinanceHistory('debt-events',audience,vendorId,owner,{q:search.trim().toLowerCase()},(query,signal)=>getDebtHistoryPage(vendorId,audience,'events',query,signal)as Promise<DebtEventHistoryPage>,enabled);
 const offsets=useFinanceHistory('debt-offsets',audience,vendorId,owner,{q:offsetSearch.trim().toLowerCase()},(query,signal)=>getDebtHistoryPage(vendorId,audience,'offsets',query,signal)as Promise<DebtOffsetHistoryPage>,enabled);
 const id=selected??events.data?.events[0]?.id??null;
 const detail=useQueryResource(queryKeys.finance.historyDetail('debt-event',audience,vendorId,owner,id??'inactive'),({signal})=>getDebtHistoryEvent(vendorId,id!,signal),{enabled:enabled&&Boolean(id),placeholderData:()=>undefined});
 useEffect(()=>setSelected(null),[events.data?.page.requestCursor,search,owner,vendorId]);
 if(!enabled)return null;
 const history:VendorDebtHistory|null=events.data?{ok:true,writesPerformed:false,vendorId,currency:'TRY',summary:events.data.summary,events:events.data.events.map(e=>({...e,offsetHistory:[]}))}:null;
 return <section aria-label="Complete Debt and offset history" style={{minWidth:0,overflowWrap:'anywhere'}}><label>Search Debt references<input value={search} onChange={e=>setSearch(e.target.value)}/></label><FinanceHistoryNavigation history={events}/>
 <div style={{maxWidth:'100%',overflowX:'auto'}}>{render({history,loading:events.isFetching,error:events.error&&!events.data?events.error:null,selectedEvent:detail.data&&detail.data.event.id===id?{...detail.data.event,offsetHistory:[]}:null,onSelectEvent:setSelected})}</div>
 {detail.error&&<p role="alert">Exact Debt event unavailable: {detail.error}<button type="button" onClick={()=>void detail.refetch()}>Retry event detail</button></p>}
 <section aria-label="Vendor-wide offset history"><h3>Vendor-wide offset history</h3><p>This stream is separate from individual Debt attribution. Aggregate offsets do not establish which individual Debt was consumed; unavailable attribution remains UNKNOWN.</p><label>Search offset references<input value={offsetSearch} onChange={e=>setOffsetSearch(e.target.value)}/></label><FinanceHistoryNavigation history={offsets}/>{offsets.error&&!offsets.data?<p role="alert">Offset history unavailable. <button type="button" onClick={()=>void offsets.refetch()}>Retry offsets</button></p>:offsets.data?.offsets.length?<ul>{offsets.data.offsets.map(o=><li key={o.id}>{o.id} · {o.payoutBatchId??'Payout UNKNOWN'} · {formatCurrency((o.offsetAmountMinor/100).toFixed(2),'TRY')} · Remaining after event: {formatCurrency((o.remainingDebtAfterEventMinor/100).toFixed(2),'TRY')}</li>)}</ul>:!offsets.isFetching?<p>No matching offsets.</p>:null}</section></section>;
}
