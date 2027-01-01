import {render,screen,cleanup} from '@testing-library/react';
import {afterEach,describe,it,expect} from 'vitest';
import {SettlementOrderSummary} from './SettlementOrderSummary';
import {settlementDetailFixture} from '../../../tests/support/finance-position-ui-fixtures';
afterEach(cleanup);
describe('WP3B shared authoritative Order presentation',()=>{
 it('renders frozen Order amounts and 8020 net without adding already included Credit again',()=>{const d=settlementDetailFixture();render(<SettlementOrderSummary detail={d}/>);expect(screen.getByText('#10001')).toBeVisible();for(const amount of ['10.000,00 TRY','1.000,00 TRY','200,00 TRY','8.800,00 TRY','8.020,00 TRY','9.000,00 TRY'])expect(screen.getAllByText(amount,{exact:false}).length).toBeGreaterThan(0);expect(screen.getByText(/Already included in base/)).toBeVisible();expect(screen.queryByRole('columnheader',{name:/SKU|product|variant|barcode/i})).not.toBeInTheDocument();});
 it('keeps UNKNOWN complete quantity distinct from a known partial subtotal',()=>{const d=settlementDetailFixture();d.quantity={verification:'UNKNOWN',total:null,knownSubtotal:'2',records:2,unknownRecords:1};d.orders[0].quantity=d.quantity;render(<SettlementOrderSummary detail={d}/>);expect(screen.getAllByText(/Known partial quantity: 2/)).toHaveLength(2);expect(screen.getByText('8.020,00 TRY')).toBeVisible();});
 it('non-sale quantity is not applicable and direct signed refund evidence stays separate',()=>{const d=settlementDetailFixture();d.orders=[];d.quantity={verification:'NOT_APPLICABLE',total:null,knownSubtotal:'0',records:0,unknownRecords:0};d.directRefunds=[{lineId:'refund-line',ledgerId:'refund-ledger',localOrderId:'order-a',amountMinor:'1000',commissionMinor:'-100',commissionVatMinor:'-20',payableImpactMinor:'-880',quantity:d.quantity}];render(<SettlementOrderSummary detail={d}/>);expect(screen.getByText('Attributable quantity: Not applicable',{exact:true})).toBeVisible();expect(screen.getByText(/refund-ledger/)).toHaveTextContent('-8,80 TRY');});
 it.each(['ADMIN','VENDOR'] as const)('links the signed original and the consuming slice in %s scope',audience=>{
  const d=settlementDetailFixture();
  const reference={type:'DIRECT_REFUND' as const,id:'refund-ledger'};
  d.directRefunds=[{lineId:'refund-line',ledgerId:reference.id,reference,localOrderId:'order-a',
    amountMinor:'1000',commissionMinor:'-100',commissionVatMinor:'-20',payableImpactMinor:'-880',
    quantity:{verification:'NOT_APPLICABLE',total:null,knownSubtotal:'0',records:0,unknownRecords:0}}];
  d.applications=[{id:'slice',type:'DIRECT_REFUND',reference,amountMinor:'500',signedEffectMinor:'-500',
    status:'FINALIZED',representation:'TARGET_APPLICATION',includedInBase:false}];
  render(<SettlementOrderSummary detail={d} audience={audience}/>);
  const path=audience==='ADMIN'?'/admin/finance/refund-adjustments':'/finance';
  for(const link of screen.getAllByRole('link',{name:/refund-ledger/})){
    expect(link).toHaveAttribute('href',path+'?sourceType=DIRECT_REFUND&sourceId=refund-ledger');
  }
  expect(screen.getByRole('link',{name:'refund-ledger'}).parentElement).toHaveTextContent('-8,80 TRY');
  expect(screen.getByRole('link',{name:'Direct refund · refund-ledger'}).parentElement).toHaveTextContent('-5,00 TRY');
 });
 it('preserves decimal-string precision and currency without converting Order money to floating point',()=>{const d=settlementDetailFixture();d.currency='USD';d.orders[0].salesMinor='900719925474099312345';render(<SettlementOrderSummary detail={d}/>);expect(screen.getByText('9.007.199.254.740.993.123,45 USD',{exact:true})).toBeVisible();expect(screen.queryByText(/TRY/)).not.toBeInTheDocument();});

 it('distinguishes DRAFT and CANCELLED history from payable authority',()=>{const d=settlementDetailFixture();d.status='DRAFT';const view=render(<SettlementOrderSummary detail={d}/>);expect(screen.getByText('DRAFT is not approved or payable authority.')).toBeVisible();d.status='CANCELLED';view.rerender(<SettlementOrderSummary detail={d}/>);expect(screen.getByText('CANCELLED history is not payment authority.')).toBeVisible();});

});
