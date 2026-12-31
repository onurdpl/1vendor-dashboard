import {useState} from 'react';
import {getSettlementDetail,getSettlementRegistry} from '../../lib/api/finance';
import {queryKeys} from '../../lib/api/queryKeys';
import {useQueryResource} from '../../hooks/useQueryResource';
import {formatFinanceMinor} from '../../lib/financePositionPresentation';
import {RegistryControls,useRegistryNavigation} from './FinancialSourceHistory';
import type {SettlementPaymentPreparation} from '../../lib/api/contracts';

export function preparationMessage(result: SettlementPaymentPreparation, vendorId:string, settlementId:string) {
  if (result.kind === 'FINANCIAL_CLOSURE_NO_EFT' && result.settlementId === settlementId)
    return 'Zero-net financial closure. No Payout or EFT.';
  if (result.kind === 'PAYOUT' && result.batch.id && result.batch.vendorId === vendorId &&
      result.batch.compatiblePayment?.settlementId === settlementId)
    return 'Payment batch prepared.';
  throw new Error('Payment result does not match the confirmed identity. Refresh before trying again.');
}

export function SettlementPaymentSelection({vendorId,owner,disabled,onConfirm}:{
  vendorId:string;owner:string;disabled:boolean;onConfirm:(id:string)=>void;
}) {
  const [id,setId]=useState('');
  const registry=useRegistryNavigation('settlements','ADMIN',vendorId,owner,true,
    (query,signal)=>getSettlementRegistry(vendorId,{query,signal}));
  const detail=useQueryResource(queryKeys.finance.settlements('ADMIN',vendorId,owner,id),
    ({signal})=>getSettlementDetail(vendorId,id,{signal}),{enabled:!!id,placeholderData:()=>undefined});
  const selected=detail.data;
  const valid=selected && selected.vendorId===vendorId && selected.settlementId===id &&
    selected.status==='APPROVED' && selected.currentAuthority && selected.verification==='VERIFIED' &&
    (selected.preparation?.kind==='PAYOUT'||selected.preparation?.kind==='FINANCIAL_CLOSURE_NO_EFT') &&
    !selected.payments.some(p=>!['CANCELLED','cancelled'].includes(p.status));
  const mismatch=registry.data && registry.data.vendorId!==vendorId;
  return <section aria-label="Select one approved Settlement" style={{overflowWrap:'anywhere',minWidth:0}}>
    <p>Select one whole approved Settlement. The server verifies current payment authority.</p>
    <RegistryControls registry={registry} kind="settlements"/>
    {mismatch ? <p role="alert">Settlement scope mismatch.</p> : registry.error ? <p role="alert">{registry.error}</p> :
      !registry.data ? <p role="status">Loading Settlements…</p> :
      <ul>{registry.data.settlements.filter(s=>s.status==='APPROVED' && s.vendorId===vendorId).map(s=>
        <li key={s.settlementId}><button type="button" disabled={disabled || registry.isFetching || !s.preparation || s.preparation.kind==='UNAVAILABLE'}
          aria-pressed={id===s.settlementId} onClick={()=>setId(s.settlementId)}>{s.settlementId}</button>
          {' · '}{formatFinanceMinor(s.totals.netMinor,s.currency)}
          {s.preparation?.reason==='SETTLEMENT_PAYMENT_NEGATIVE_AUTHORITY' ? ' · Outstanding refund, unavailable for payment'
            : s.preparation?.reason==='SETTLEMENT_PAYMENT_DIRECT_REFUND_OMITTED_BEFORE_APPROVAL' ? ' · Refund omitted before approval. Financial review required.'
            : s.preparation?.kind==='FINANCIAL_CLOSURE_NO_EFT' ? ' · Financial closure without EFT'
            : s.preparation?.kind!=='PAYOUT' ? ' · Unavailable for preparation' : null}</li>)}</ul>}
    {detail.error ? <p role="alert">{detail.error} <button type="button" onClick={()=>void detail.refetch()}>Retry</button></p> :
      id && !selected ? <p role="status">Checking exact Settlement…</p> :
      selected && !valid ? <p role="alert">This Settlement is unavailable for preparation. Check its authority and payment history.</p> :
      valid ? <p>Settlement {id} · Approved {formatFinanceMinor(selected.totals.netMinor,selected.currency)}.
        {selected.contract==='HISTORICAL' ? ' Historical executable authority is verified at preparation.' :
          selected.preparation?.kind==='FINANCIAL_CLOSURE_NO_EFT' ? ' Zero-net closure without a Payout or EFT.' : ' Finalized sources are already included.'}</p> : null}
    <button type="button" className="button button-primary" disabled={disabled || !valid || !!mismatch ||
      !!registry.error || !!detail.error || detail.isFetching || registry.isFetching} onClick={()=>onConfirm(id)}>{disabled ? 'Preparing...' : selected?.preparation?.kind==='FINANCIAL_CLOSURE_NO_EFT' ? 'Confirm financial closure' : 'Request preparation'}</button>
  </section>;
}
