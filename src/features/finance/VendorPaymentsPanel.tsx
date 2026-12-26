import {useEffect,useState} from 'react';
import {MetadataGroup,MetadataRow,SectionErrorRetry,SectionSkeleton} from '../../components/OperationalPrimitives';
import {useQueryResource} from '../../hooks/useQueryResource';
import {queryKeys} from '../../lib/api/queryKeys';
import {getPaymentRegistry,getPaymentEvidence} from '../../lib/api/finance';
import type {PaymentEvidence} from '../../lib/api/contracts';
import {formatFinanceMinor,formatFinanceTimestamp,financePaidCalendarRange} from '../../lib/financePositionPresentation';
import {useFinanceHistory,FinanceHistoryNavigation} from './FinanceHistoryPagination';
const time=(s:string|null|undefined)=>s?formatFinanceTimestamp(s):'Historical date unavailable';
export function PaymentEvidenceAmounts({detail:d}:{detail:PaymentEvidence}){
 const money=(x:string|null)=>formatFinanceMinor(x,d.currency);
 return <MetadataGroup title="Payment authority"><MetadataRow label="Applicable approved authority" value={money(d.amounts.approvedMinor)}/>
 <MetadataRow label="Frozen / executable at preparation" value={money(d.amounts.frozenMinor)}/>
 <MetadataRow label="Recorded payment" value={d.status==='CASHLESS_COMPLETED'?'No EFT — cashless completion':money(d.amounts.recordedMinor)}/>
 <MetadataRow label="Approved amount evidence" value={d.coverage.approvedAmount}/><MetadataRow label="Referenced source authority" value={d.coverage.referencedSourceAuthority}/>{d.coverage.reasons.map(r=><p key={r}>{r}</p>)}<p>Prepared authority is not a recorded payment. Recorded evidence is not independent bank confirmation.</p></MetadataGroup>;
}
export function PaymentEvidenceRelationships({detail:d}:{detail:PaymentEvidence}){
 const admin=d.scope.audience==='ADMIN',finance='/finance';
 const settlement=(id:string)=>admin?'/admin/finance/settlement-approvals?approvalId='+encodeURIComponent(id):finance+'?settlementId='+encodeURIComponent(id);
 const source=(type:string,id:string)=>(admin?'/admin/finance/refund-adjustments':finance)+'?sourceType='+encodeURIComponent(type)+'&sourceId='+encodeURIComponent(id);
 const payment=(id:string)=>(admin?'/admin/finance/payment-preparation':finance)+'?paymentId='+encodeURIComponent(id);
 return <section className="op-panel-section" style={{minWidth:0,overflowWrap:'anywhere'}}><h4>Related Records</h4>
 <p>{d.members.length} selected ledger lines · {d.settlements.length} distinct Settlements · membership {d.coverage.membership}</p>
 {d.settlements.map(s=><p key={s.id}><a href={settlement(s.id)}>Settlement {s.id}</a> · {s.status} · {s.contract}{!s.currentAuthority?' · Historical authority':''}</p>)}
 <details><summary>Exact selected membership</summary>{d.members.map(m=><p key={m.id}>{m.id} · Ledger {m.ledgerId} · Settlement line {m.settlementLineId??'UNKNOWN'} · {formatFinanceMinor(m.amountMinor,d.currency)}</p>)}</details>
 <details><summary>Financial source evidence</summary><p>Claims and applications describe existing authority; they are not additional deductions. Settlement applications are not allocated to later sale Orders.</p>
 {d.sources.length?d.sources.map(s=><p key={s.representation+':'+s.recordId}><a href={source(s.reference.type,s.reference.id)}>{s.reference.type} · {s.reference.id}</a> · {s.representation} · {s.recordId} · Recorded {s.status} · {formatFinanceMinor(s.amountMinor,d.currency)} · Source authority {s.authorityVerification}{s.authorityReason?` · ${s.authorityReason}`:''}</p>):<p>No exact source reference retained for this payment. Aggregate historical attribution may remain UNKNOWN.</p>}</details>
 {d.offsets.length>0&&<details><summary>Recorded Debt offset evidence</summary><p>These are existing offset records, not additional deductions. Historical aggregate offsets do not establish individual source allocation.</p>{d.offsets.map(o=><p key={o.id}>{o.id} · {o.representation} · {formatFinanceMinor(o.amountMinor,d.currency)} · Source {o.sourceReference?.id??'UNKNOWN'}</p>)}</details>}
 {d.relatedAttempts.length>0&&<details><summary>Related payment attempts</summary><p>Related by exact Settlement membership; not a successor or reversal claim.</p>{d.relatedAttempts.map(p=><p key={p.id+':'+p.settlementId}><a href={payment(p.id)}>{p.id}</a> · {p.status} · Settlement {p.settlementId}</p>)}</details>}</section>;
}
export function PaymentEvidenceTimeline({detail:d}:{detail:PaymentEvidence}){
 const l=d.lifecycle;
 return <section className="op-panel-section"><h4>Timeline</h4><p>Finance timestamps · Europe/Istanbul</p><ul className="settlement-review-timeline">
 <li><strong>Payment created</strong><span>{time(l.createdAt)}</span></li>
 {['REVIEW','APPROVED','EXECUTION_PENDING','PAID'].includes(d.status)&&<li><strong>REVIEW commencement</strong><span>Historical date unavailable</span></li>}
 {['APPROVED','EXECUTION_PENDING','PAID'].includes(d.status)&&<li><strong>Payout approval transition</strong><span>Historical date unavailable</span></li>}
 {l.destinationCapturedAt&&<li><strong>Destination captured</strong><span>{time(l.destinationCapturedAt)}</span></li>}
 {d.status==='PAID'&&<li><strong>Recorded paid date</strong><span>{time(l.paidAt)}</span><small>Payment reference: {d.paymentReference??'UNKNOWN'}</small></li>}
 {l.recordedAt&&<li><strong>Payment recording / attestation</strong><span>{time(l.recordedAt)}</span></li>}
 {l.eftExecutedAt&&<li><strong>Admin-declared EFT execution</strong><span>{time(l.eftExecutedAt)}</span><small>{l.eftDeclaredAt} · Not independent bank confirmation</small></li>}
 {d.status==='CANCELLED'&&<li><strong>Cancellation / release evidence</strong><span>{time(l.releasedAt)}</span><small>Cancellation does not reopen FINALIZED financial applications.</small></li>}
 {d.status==='CASHLESS_COMPLETED'&&<li><strong>Cashless completed — no EFT</strong><span>{time(l.cashlessCompletedAt)}</span></li>}
 <li><strong>Last updated</strong><span>{time(d.updatedAt)}</span></li></ul></section>;
}
export function PaymentBankEvidence({detail:d}:{detail:PaymentEvidence}){
 if(!d.admin)return null;const a=d.admin,c=a.captured,n=a.current;
 return <details className="op-panel-section" style={{overflowWrap:'anywhere'}}><summary>Banking evidence · Admin inspection</summary><p>Captured payment destination is separate from the current Vendor profile. Neither is bank confirmation.</p>
 <MetadataGroup title="Captured destination"><MetadataRow label="IBAN" value={c?.iban??'UNKNOWN — no historical destination retained'}/><MetadataRow label="Beneficiary" value={c?.beneficiary??'UNKNOWN'}/><MetadataRow label="Captured profile / version" value={c?`${c.profileId} / ${c.version}`:'UNKNOWN'}/><MetadataRow label="Recorded by / at" value={c?`${c.recordedBy} · ${time(c.recordedAt)}`:'UNKNOWN'}/><MetadataRow label="Captured by / at" value={c?`${c.capturedBy} · ${time(c.capturedAt)}`:'UNKNOWN'}/></MetadataGroup>
 <MetadataGroup title="Current Vendor profile"><MetadataRow label="Current IBAN" value={n?.iban??'UNKNOWN'}/><MetadataRow label="Current beneficiary" value={n?.beneficiary??'UNKNOWN'}/><MetadataRow label="Current profile / version" value={n?`${n.profileId} / ${n.version}`:'UNKNOWN'}/><MetadataRow label="Current declaration" value={n?`${n.recordedBy??'UNKNOWN'} · ${time(n.recordedAt)}`:'UNKNOWN'}/><MetadataRow label="Effective destination comparison" value={a.destinationComparison}/><p>A version change alone is not a destination mismatch. Current information cannot fill missing history.</p><a href={'/admin/vendors/'+encodeURIComponent(d.vendorId)+'#vendor-profile-audit-history'}>Existing Vendor profile and configuration history</a></MetadataGroup>
 <MetadataRow label="Declared EFT amount" value={formatFinanceMinor(a.eftAmountMinor,d.currency)}/><MetadataRow label="Paid recording actor" value={a.paidBy??'UNKNOWN'}/><MetadataRow label="Attestation actor" value={a.attestedBy??'UNKNOWN'}/>
 {a.cancellation&&<p>No-EFT confirmation: {String(a.cancellation.confirmedEftNotSent)} · {a.cancellation.actorId??'UNKNOWN'} · {a.cancellation.reason??'No reason retained'}</p>}
 {a.sentEftReconciliation&&<p>Recorded sent-EFT reconciliation attestation: {formatFinanceMinor(a.sentEftReconciliation.amountMinor,a.sentEftReconciliation.currency)} · {a.sentEftReconciliation.actorId} · {time(a.sentEftReconciliation.attestedAt)}</p>}</details>;
}
export function VendorPaymentsPanel({vendorId,ownerKey,enabled,audience,initialPaymentId}:{vendorId:string;ownerKey:string;enabled:boolean;audience:'ADMIN'|'VENDOR';initialPaymentId?:string}){
 const [search,setSearch]=useState(''),[status,setStatus]=useState('all'),[id,setId]=useState<string|null>(initialPaymentId??null);
 const [fromDay,setFromDay]=useState(''),[throughDay,setThroughDay]=useState(''),[paidRange,setPaidRange]=useState<{paidFrom?:string;paidBefore?:string}>({}),[rangeError,setRangeError]=useState(''),[paidPeriodLabel,setPaidPeriodLabel]=useState('');
 useEffect(()=>setId(initialPaymentId??null),[initialPaymentId,ownerKey,vendorId]);
 const history=useFinanceHistory('payments',audience,vendorId,ownerKey,{q:search.trim().toLowerCase(),status,...paidRange},(q,signal)=>getPaymentRegistry(vendorId,audience,q,signal),enabled);
 const exact=useQueryResource(queryKeys.finance.historyDetail('payment-evidence',audience,vendorId,ownerKey,id??'inactive'),({signal})=>getPaymentEvidence(vendorId,audience,id!,signal),{enabled:enabled&&Boolean(id),placeholderData:()=>undefined});
 const d=exact.data;if(!enabled)return <p>Verified Vendor context required.</p>;
 if(d&&(d.id!==id||d.vendorId!==vendorId||d.scope.audience!==audience))return <p role="alert">Payment scope mismatch. Select the applicable Vendor manually.</p>;
 return <section aria-label="Vendor Payments" style={{minWidth:0,overflowWrap:'anywhere'}}><h2>Payments</h2><p>Read-only payment units. DRAFT and REVIEW are prepared records, not completed payments.</p>
 <label>Search payment IDs and references<input value={search} onChange={e=>{setSearch(e.target.value);setId(null);}}/></label><label>Payment status<select value={status} onChange={e=>{setStatus(e.target.value);setId(null);}}><option value="all">All</option>{['DRAFT','REVIEW','PAID','CANCELLED','CASHLESS_COMPLETED'].map(s=><option key={s}>{s}</option>)}</select></label>
 <fieldset style={{minWidth:0,display:'flex',flexWrap:'wrap',gap:12}}><legend>Recorded paid period · Europe/Istanbul</legend>
 <label>Recorded paid from<input type="date" value={fromDay} onChange={e=>setFromDay(e.target.value)}/></label>
 <label>Recorded paid through<input type="date" value={throughDay} onChange={e=>setThroughDay(e.target.value)}/></label>
 <button type="button" className="button button-secondary" onClick={()=>{try{setPaidRange(financePaidCalendarRange(fromDay,throughDay));setPaidPeriodLabel(`${fromDay||'Open start'} through ${throughDay||'Open end'} · Europe/Istanbul`);setRangeError('');setId(null);}catch(e){setRangeError(e instanceof Error?e.message:'Invalid recorded paid period.');}}}>Apply paid period</button>
 <button type="button" className="button button-secondary" onClick={()=>{setFromDay('');setThroughDay('');setPaidRange({});setPaidPeriodLabel('');setRangeError('');setId(null);}}>Clear paid period</button></fieldset>
 {rangeError&&<p role="alert">{rangeError}</p>}
 {(paidRange.paidFrom||paidRange.paidBefore)&&<p role="status">Recorded paid period active · {paidPeriodLabel} · PAID records with retained paid dates only. Status and search also apply. Clear the paid period to inspect prepared, cancelled, cashless or missing-date history.</p>}
 <FinanceHistoryNavigation history={history}/>{history.error&&!history.data?<SectionErrorRetry title="Payments unavailable" description={history.error} onRetry={()=>void history.refetch()}/>:!history.data?<SectionSkeleton title="Loading payments" description="Waiting for authorized financial evidence."/>:!history.data.items.length?<p>No authorized payments match these filters.</p>:<div style={{overflowX:'auto'}}><table style={{minWidth:680}}><thead><tr><th>Exact payment</th><th>Status</th><th>Frozen amount / currency</th><th>Created</th><th>Recorded paid date</th></tr></thead><tbody>{history.data.items.map(p=><tr key={p.id}><td><button className="button button-secondary" type="button" onClick={()=>setId(p.id)}>{p.id}</button></td><td>{p.status}{p.status==='CASHLESS_COMPLETED'?' — No EFT':''}</td><td>{formatFinanceMinor(p.amountMinor,p.currency)}</td><td>{time(p.createdAt)}</td><td>{time(p.paidAt)}</td></tr>)}</tbody></table></div>}
 {id&&(exact.error?<SectionErrorRetry title="Payment detail unavailable" description={exact.error} onRetry={()=>void exact.refetch()}/>:!d?<SectionSkeleton title="Loading exact payment" description="Verifying payment identity and scope."/>:<section aria-label="Exact payment detail"><h3>{d.id} · {d.status} · {d.currency}</h3><p>As of {time(d.asOf)}</p><PaymentEvidenceAmounts detail={d}/><MetadataGroup title="Frozen monetary components">{[['Sales',d.amounts.grossMinor],['Commission',d.amounts.commissionMinor],['Commission VAT',d.amounts.commissionVatMinor],['Shipping',d.amounts.shippingMinor],['Refund',d.amounts.refundMinor],['Correction Credit',d.amounts.creditMinor],['Correction Deduction',d.amounts.deductionMinor],['R1 offset',d.amounts.r1OffsetMinor]].map(([label,value])=><MetadataRow key={label} label={label} value={formatFinanceMinor(value,d.currency)}/>)}</MetadataGroup><PaymentEvidenceRelationships detail={d}/><PaymentEvidenceTimeline detail={d}/></section>)}
 <p>Zero-net Settlement closure without a Payout remains in Settlements. <a href="/vendor/profile">Existing own-bank self-view</a></p></section>;
}
