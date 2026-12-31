import type {SettlementOrderDetail,SettlementQuantity} from '../../lib/api/contracts';
import {formatFinanceMinor,formatFinanceTimestamp} from '../../lib/financePositionPresentation';
function Quantity({value}:{value:SettlementQuantity}){
 if(value.verification==='NOT_APPLICABLE')return <>Not applicable</>;
 if(value.verification==='UNKNOWN')return <>UNKNOWN <small>Known partial quantity: {value.knownSubtotal}; {value.unknownRecords} of {value.records} selected SALE sources unproven.</small></>;
 return <>{value.total} <small>Verified quantity</small></>;
}
/** Backend financial rows only. No product allocation or client-side financial totals. */
export function SettlementOrderSummary({detail,audience='VENDOR'}:{detail:SettlementOrderDetail;audience?:'ADMIN'|'VENDOR'}){
 const money=(amount:string|null)=>formatFinanceMinor(amount,detail.currency);
 const refundLink=(id:string)=>`${audience==='ADMIN'?'/admin/finance/refund-adjustments':'/finance'}?sourceType=DIRECT_REFUND&sourceId=${encodeURIComponent(id)}`;
 return <section aria-label="Order-based Settlement details" className="finance-overview-panel" style={{minWidth:0,overflowWrap:'anywhere'}}>
  <h3>Order-based Settlement details</h3>
  <p>{detail.settlementId} · {detail.currency} · {detail.status} · {detail.contract}</p>
  <p>As of {formatFinanceTimestamp(detail.asOf)} · Europe/Istanbul</p>
  {!detail.currentAuthority&&<p role="note">Historical Admin lineage; current economic authority is invalidated.</p>}
  {detail.verification==='UNKNOWN'&&<p role="status">Financial evidence UNKNOWN: {detail.reason??'Incomplete financial authority'}</p>}
  {detail.status==='DRAFT'&&<p role="note">DRAFT is not approved or payable authority.</p>}
  {detail.status==='CANCELLED'&&<p role="note">CANCELLED history is not payment authority.</p>}
  <p>Attributable quantity: <Quantity value={detail.quantity}/></p>
  <div className="finance-position-table" style={{minWidth:0,maxWidth:'100%'}}><table style={{minWidth:720,overflowWrap:'normal'}}><caption>Exact selected SALE membership, grouped by local Order and economic Vendor</caption><thead><tr><th>Order</th><th>Attributable quantity</th><th>Sales</th><th>Commission</th><th>Commission VAT</th><th>Net sale entitlement</th></tr></thead><tbody>
  {detail.orders.map(row=><tr key={JSON.stringify([row.localOrderId,row.lineIds])}><td>{row.orderNumber??'Order association UNKNOWN'}<small>{row.localOrderId}</small></td><td><Quantity value={row.quantity}/></td><td>{money(row.salesMinor)}</td><td>{money(row.commissionMinor)}</td><td>{money(row.commissionVatMinor)}</td><td>{money(row.netSaleEntitlementMinor)}</td></tr>)}
  </tbody></table></div>
  {!detail.orders.length&&<p>No selected SALE rows. Quantity is not applicable.</p>}
  <section aria-label="Direct refund evidence"><h4>Direct refunds</h4>{detail.directRefunds.length?detail.directRefunds.map(r=><p key={r.lineId}>{r.reference?<a href={refundLink(r.ledgerId)}>{r.ledgerId}</a>:r.ledgerId} · Refund {money(r.amountMinor)} · Commission {money(r.commissionMinor)} · Commission VAT {money(r.commissionVatMinor)} · Payable impact {money(r.payableImpactMinor)} · Quantity: Not applicable</p>):<p>No direct refund lines.</p>}</section>
  <section aria-label="Settlement financial applications"><h4>Settlement-level applications</h4><p>Applications are not allocated to Orders. Credit included in the applicable base must not be added again.</p>{detail.applications.length?detail.applications.map(a=><p key={a.id}>{a.reference?<a href={refundLink(a.reference.id)}>Direct refund · {a.reference.id}</a>:a.type} · {money(a.signedEffectMinor)} · {a.status} · {a.representation}{a.includedInBase?' · Already included in base':''}</p>):<p>No separate financial applications.</p>}</section>
  <p>Frozen Settlement net: <strong>{money(detail.totals.netMinor)}</strong>{detail.totals.baseNetMinor!==null?<> · Applicable base: {money(detail.totals.baseNetMinor)}</>:null}</p>
  <p>Settlement header, executable payment and recorded payment are separate authorities. Approval is not evidence of bank payment.</p>
  {detail.payments.map(p=><p key={p.payoutId}>Payment unit <a href={`${audience==='ADMIN'?'/admin/finance/payment-preparation':'/finance'}?paymentId=${encodeURIComponent(p.payoutId)}`}>{p.payoutId}</a> · {p.kind} · {money(p.amountMinor)} · {p.verification}{p.paidAt?` · ${formatFinanceTimestamp(p.paidAt)}`:''}</p>)}
  {detail.replacesSettlementId&&<p>Predecessor: {detail.replacesSettlementId}</p>}{detail.replacementSettlementId&&<p>Replacement: {detail.replacementSettlementId}</p>}
 </section>;
}
