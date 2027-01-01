import {useEffect,useState} from 'react';
import {useQueryResource} from '../../hooks/useQueryResource';
import {queryKeys} from '../../lib/api/queryKeys';
import {getFinancialSources,getFinancialSource,getSettlementDetail} from '../../lib/api/finance';
import type {RegistryKind,RegistryQuery,RegistryPage,FinancialSourceRegistry,FinancialSourceHistoryDetail,FinancialSourceType} from '../../lib/api/contracts';
import {SectionErrorRetry,SectionSkeleton} from '../../components/OperationalPrimitives';
import {formatFinanceMinor,formatFinanceTimestamp} from '../../lib/financePositionPresentation';
import {registryRequest} from '../../lib/api/contracts';
import {SettlementOrderSummary} from './SettlementOrderSummary';
/** Read-only projection. The owner remounts this panel on verified session/context generation. */
export function FinancialSourceHistory({vendorId,ownerKey,enabled,audience,initialReference}:{vendorId:string;ownerKey:string;enabled:boolean;audience:'ADMIN'|'VENDOR';initialReference?:{type:string;id:string}}){
 const [selected,setSelected]=useState<{type:FinancialSourceType;id:string}|null>(null);
 const [settlementId,setSettlementId]=useState<string|null>(null);
 const registry=useRegistryNavigation('sources',audience,vendorId,ownerKey,enabled,(query,signal)=>getFinancialSources(vendorId,audience,{query,signal}));
 useEffect(()=>{setSelected(initialReference&&['REFUND_ADJUSTMENT','VENDOR_DEBT','CORRECTION_CREDIT','CORRECTION_DEDUCTION','DIRECT_REFUND'].includes(initialReference.type)?{type:initialReference.type as FinancialSourceType,id:initialReference.id}:null);setSettlementId(null);},[registry.query,ownerKey,vendorId,initialReference?.type,initialReference?.id]);
 const detail=useQueryResource(queryKeys.finance.sources(audience,vendorId,ownerKey,selected?.type??'inactive',selected?.id??'inactive'),({signal})=>getFinancialSource(vendorId,audience,selected!.type,selected!.id,{signal}),{enabled:enabled&&Boolean(selected),placeholderData:()=>undefined});
 const related=useQueryResource(queryKeys.finance.settlements(audience,vendorId,ownerKey+':source-related',settlementId??'inactive'),({signal})=>getSettlementDetail(vendorId,settlementId!,{signal}),{enabled:enabled&&Boolean(settlementId),placeholderData:()=>undefined});
 if(!enabled)return <p role="status">Verified Vendor selection required for financial source history.</p>;
 const mismatch=(d:{scope:{vendorId:string;audience:string}})=>d.scope.vendorId!==vendorId||d.scope.audience!==audience;
 if(registry.data&&mismatch(registry.data)||detail.data&&(mismatch(detail.data)||detail.data.reference.id!==selected?.id||detail.data.reference.type!==selected?.type)||related.data&&(related.data.vendorId!==vendorId||related.data.settlementId!==settlementId))return <p role="alert">Financial source scope mismatch. Select the applicable Vendor manually.</p>;
 const sourceRow=(s:FinancialSourceRegistry['sources'][number])=><tr key={`${s.reference.type}:${s.reference.id}`}><td><button type="button" className="button button-secondary" onClick={()=>{setSelected(s.reference);setSettlementId(null);}}>{s.reference.type} · {s.reference.id}</button><p>{s.direction==='CREDIT'?'Positive Credit':'Obligation'}</p></td><td>{formatFinanceMinor(s.amounts.originalMinor,s.currency)}</td><td>{formatFinanceTimestamp(s.establishedAt)}</td><td>{formatFinanceMinor(s.outstandingMinor,s.currency)}</td><td>{formatFinanceMinor(s.amounts.availableMinor,s.currency)}</td><td>{s.amounts.verification}<p>{s.amounts.reason}</p></td></tr>;
 return <section aria-label="Financial source history" className="op-panel-section" style={{minWidth:0,overflowWrap:'anywhere'}}><h2>Adjustments &amp; Debt · {vendorId}</h2><p>Read-only original financial sources. Applications and claims describe each source; they are not additional obligations. Approved financial ownership and finalized applications do not by themselves establish payment. Positive Credits are separate from obligations.</p>
 <RegistryControls registry={registry} kind="sources"/>
 {registry.error&&!registry.data?<SectionErrorRetry title="Financial sources unavailable" description={registry.error} onRetry={()=>void registry.refetch()}/>:!registry.data?<SectionSkeleton title="Loading financial sources" description="Waiting for authoritative source evidence."/>:<><p>Showing {registry.data.coverage.returned} of {registry.data.page.matchingCount} matching original sources; {registry.data.page.totalRecords} authorized sources. 50 records per page. {registry.data.coverage.hasMore?'Additional sources exist. This is not complete financial history.':'Current registry coverage.'} As of {formatFinanceTimestamp(registry.data.asOf)}.</p>{!registry.data.sources.length?<p>No financial sources in this scope.</p>:<div style={{overflowX:'auto'}}><table style={{minWidth:760}}><thead><tr><th>Exact source</th><th>Original</th><th>Established</th><th>Outstanding</th><th>Available</th><th>Verification</th></tr></thead><tbody>{registry.data.sources.map(sourceRow)}</tbody></table></div>}</>}
 {selected&&(detail.error?<SectionErrorRetry title="Source detail unavailable" description={detail.error} onRetry={()=>void detail.refetch()}/>:!detail.data?<SectionSkeleton title="Loading exact source history" description="Reading complete linked authority."/>:<SourceDetail detail={detail.data} onSettlement={setSettlementId}/>)}
 {settlementId&&(related.error?<SectionErrorRetry title="Related Settlement unavailable" description={related.error} onRetry={()=>void related.refetch()}/>:related.data?<SettlementOrderSummary detail={related.data}/>:<SectionSkeleton title="Loading related Settlement" description="Verifying exact financial ownership."/>)}
 </section>;
}
function SourceDetail({detail:d,onSettlement}:{detail:FinancialSourceHistoryDetail;onSettlement:(id:string)=>void}){
 const fields:Array<[string,string|null]>=[['Original',d.amounts.originalMinor],['Historical applied total',d.amounts.legacyAppliedMinor],['Historical reserved',d.amounts.legacyReservedMinor],['Historical Settlement provisional',d.amounts.legacySettlementProvisionalMinor],['Historical Settlement finalized',d.amounts.legacySettlementFinalizedMinor],['Approved Deduction coverage',d.amounts.approvedCoverageMinor],['Target provisional',d.amounts.targetProvisionalMinor],['Target finalized',d.amounts.targetFinalizedMinor],['Historical released',d.amounts.legacyReleasedMinor],['Target released',d.amounts.targetReleasedMinor],['Outstanding',d.outstandingMinor],['Available',d.amounts.availableMinor],['Known attributable applied subtotal',d.knownAttributableAppliedMinor]];
 return <section aria-label="Exact financial source detail"><h3>{d.reference.type} · {d.reference.id}</h3><p>Lifecycle: {d.lifecycle??'UNKNOWN'} · Verification: {d.amounts.verification} · {d.amounts.reason}</p><dl>{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{formatFinanceMinor(value,d.currency)}</dd></div>)}</dl><p>Historical Settlement provisional and finalized amounts are included in the historical applied total. A known subtotal is not a complete amount when verification is unavailable. Reserved and provisional ownership can make available capacity lower than outstanding. Released records do not consume current capacity.</p>
 <h4>Originating financial evidence</h4><p>Order: {d.origin.orderNumber??'UNKNOWN'} · Local Order identity: {d.origin.localOrderId??'UNKNOWN'} · Association: {d.origin.verification}</p>{d.origin.localOrderId&&<a href={`/finance?localOrderId=${encodeURIComponent(d.origin.localOrderId)}`}>View exact originating Order transactions</a>}<p>Refund: {d.origin.refundRecordId??'UNKNOWN'} · Correction: {d.origin.correctionAuthorityId??'Not established'}</p>
 <h4>Application, claim and related-record history</h4><p>All {d.historyCoverage.records} linked records loaded. {d.historyCoverage.attributionComplete?'Attribution verified.':'Complete attribution is unavailable; UNKNOWN is preserved.'} Consuming Settlements are separate from the originating Order. Their later sale Orders do not become this source’s origin.</p>
 <ul>{d.history.map(e=><li key={`${e.recordType}:${e.id}`}><strong>{e.recordType}</strong> · {e.id} · {e.status??'UNKNOWN'} · {formatFinanceMinor(e.amountMinor,d.currency)} · {formatFinanceTimestamp(e.at)}{e.corroborating&&<p>Corroborating reference — not additional consumption.</p>}{e.finalizedAt&&<p>Finalized: {formatFinanceTimestamp(e.finalizedAt)}</p>}{e.releasedAt&&<p>Released: {formatFinanceTimestamp(e.releasedAt)}</p>}{e.settlement&&<p><button type="button" onClick={()=>onSettlement(e.settlement!.id)}>Settlement {e.settlement.id}</button> · {e.settlement.status}{d.scope.audience==='ADMIN'&&<> · <a href={`/admin/finance/settlement-approvals?approvalId=${encodeURIComponent(e.settlement.id)}`}>Open existing Approval workspace</a></>}</p>}{e.payout&&<p><a href={`${d.scope.audience==='ADMIN'?'/admin/finance/payment-preparation':'/finance'}?paymentId=${encodeURIComponent(e.payout.id)}`}>Payout {e.payout.id}</a> · {e.payout.status} · Paid: {formatFinanceTimestamp(e.payout.paidAt)}</p>}</li>)}</ul></section>;
}

/** Local registry navigation only; financial totals and exact detail never depend on these pages. */
export function useRegistryNavigation<T extends {page:RegistryPage}>(kind:RegistryKind,audience:'ADMIN'|'VENDOR',vendorId:string,ownerKey:string,enabled:boolean,load:(query:RegistryQuery&{cursor?:string},signal:AbortSignal)=>Promise<T>){
 const identity=JSON.stringify([audience,vendorId,ownerKey]);
 type State={identity:string;query:RegistryQuery;stack:Array<string|null>;index:number;requested:{cursor:string|null;index:number}|null;confirmed:T|null};
 const [state,setState]=useState<State>({identity,query:{},stack:[null],index:0,requested:null,confirmed:null});
 const current:State=state.identity===identity?state:{identity,query:{},stack:[null],index:0,requested:null,confirmed:null};
 const cursor=current.requested?current.requested.cursor:current.stack[current.index]??null,request=registryRequest(kind,{...current.query,...(cursor?{cursor}:{})});
 const resource=useQueryResource(queryKeys.finance.registry(kind,audience,vendorId,ownerKey,request.query,cursor),({signal})=>load({...current.query,...(cursor?{cursor}:{})},signal),{enabled,placeholderData:()=>undefined,retry:false});
 useEffect(()=>{if(resource.data)setState(s=>{
  if(s.identity!==identity||JSON.stringify(s.query)!==JSON.stringify(current.query))return s;
  const expected=s.requested?s.requested.cursor:s.stack[s.index]??null;if(expected!==cursor)return s;
  const index=s.requested?.index??s.index,stack=s.requested?[...s.stack.slice(0,index),cursor]:s.stack;
  if(s.confirmed===resource.data&&!s.requested)return s;
  return {...s,stack,index,requested:null,confirmed:resource.data};
 });},[resource.data,identity,current.query,cursor]);
 const data=resource.data??current.confirmed;
 const apply=(query:RegistryQuery)=>setState({identity,query,stack:[null],index:0,requested:null,confirmed:null});
 return {...resource,data,query:current.query,index:current.index,apply,
  next:()=>{if(resource.data?.page.nextCursor&&!resource.isFetching)setState({...current,requested:{cursor:resource.data.page.nextCursor,index:current.index+1}});},
  previous:()=>{if(current.index>0&&!resource.isFetching)setState({...current,requested:{cursor:current.stack[current.index-1],index:current.index-1}});},
  refresh:()=>{setState({...current,stack:[null],index:0,requested:null,confirmed:null});if(cursor===null)void resource.refetch();},
  canNext:!resource.error&&Boolean(resource.data?.page.nextCursor)&&!resource.isFetching,
  canPrevious:current.index>0&&!resource.isFetching,
 };
}
type RegistryControlState={query:RegistryQuery;index:number;isFetching:boolean;error:string|null;data:{page:RegistryPage}|null;canNext:boolean;canPrevious:boolean;apply:(q:RegistryQuery)=>void;next:()=>void;previous:()=>void;refresh:()=>void;refetch:()=>unknown};
export function RegistryControls({registry:r,kind}:{registry:RegistryControlState;kind:RegistryKind}){
 const [draft,setDraft]=useState<RegistryQuery>(r.query);
 useEffect(()=>setDraft(r.query),[r.query]);
 const field=(key:keyof RegistryQuery,label:string,values?:string[])=> <label key={key} style={{display:'inline-flex',flexDirection:'column',margin:4}}>{label}{values?<select aria-label={label} value={String(draft[key]??'')} onChange={e=>setDraft({...draft,[key]:e.target.value||undefined})}><option value="">All</option>{values.map(v=><option key={v}>{v}</option>)}</select>:<input aria-label={label} value={String(draft[key]??'')} onChange={e=>setDraft({...draft,[key]:e.target.value||undefined})}/>}</label>;
 return <div aria-label={`${kind} registry navigation`}><form onSubmit={e=>{e.preventDefault();r.apply(draft);}} style={{display:'flex',flexWrap:'wrap',alignItems:'end'}}>
 {field('q','Search all authorized references')}{field('currency','Currency')}{field('verification','Verification',['VERIFIED','UNKNOWN'])}
 {field('datePresence','Date presence',['known','unknown'])}{field('from','From UTC (inclusive ISO)')}{field('before','Before UTC (exclusive ISO)')}
 {kind==='settlements'?<>{field('status','Settlement status',['DRAFT','APPROVED','CANCELLED'])}{field('contract','Financial contract',['HISTORICAL','SETTLEMENT_SOURCES_V1','UNKNOWN'])}{field('dateField','Date field',['createdAt','approvedAt','cancelledAt'])}</>:<>{field('type','Source type',['REFUND_ADJUSTMENT','VENDOR_DEBT','CORRECTION_CREDIT','CORRECTION_DEDUCTION','DIRECT_REFUND'])}{field('lifecycle','Exact lifecycle')}{field('lifecycleMissing','Missing lifecycle',['true','false'])}</>}
 <button type="submit" disabled={r.isFetching}>Apply</button><button type="button" disabled={r.isFetching} onClick={()=>{setDraft({});r.apply({});}}>Clear</button></form>
 <button type="button" onClick={r.previous} disabled={!r.canPrevious}>Previous</button><button type="button" onClick={r.next} disabled={!r.canNext}>Next</button><button type="button" onClick={r.refresh} disabled={r.isFetching}>Refresh</button>
 <p role="status">{r.isFetching?'Loading page…':r.data?`${r.data.page.matchingCount} matching / ${r.data.page.totalRecords} authorized records · 50 per page`:''}</p>
 {r.error&&r.data&&<div role="alert">Page request failed. The confirmed page remains visible. {r.error}<button type="button" onClick={()=>void r.refetch()}>Retry page</button></div>}
 <p>Live results: refresh to see new records ahead of the current position. Changes between requests can move records; no frozen cross-page snapshot is implied.</p></div>;
}
