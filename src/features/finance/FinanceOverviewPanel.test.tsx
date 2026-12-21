import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {render,screen,within,waitFor,act,cleanup} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {FinanceOverviewPanel} from './FinanceOverviewPanel';
import {positionFixture} from '../../../tests/support/finance-position-ui-fixtures';
import type {FinancePositionResponse,FinancePositionScope} from '../../lib/api/contracts';
import {runtimeConfig} from '../../config/runtime';
const get=vi.hoisted(()=>vi.fn());vi.mock('./api',()=>({getFinancePosition:(...args:unknown[])=>get(...args)}));
function deferred(){let resolve!:(data:FinancePositionResponse)=>void;const promise=new Promise<FinancePositionResponse>(r=>resolve=r);return {promise,resolve};}
function harness(scope:FinancePositionScope,client=new QueryClient({defaultOptions:{queries:{retry:false}}})){
 const view=(s:FinancePositionScope)=><QueryClientProvider client={client}><MemoryRouter><FinanceOverviewPanel key={JSON.stringify(s)} scope={s} ownerKey="synthetic-owner"/></MemoryRouter></QueryClientProvider>;
 const result=render(view(scope));return {...result,switchScope:(s:FinancePositionScope)=>result.rerender(view(s))};
}
beforeEach(()=>{get.mockReset();runtimeConfig.apiMode='real';});afterEach(cleanup);
describe('Authoritative Finance Overview',()=>{
 it('hides the Admin breakdown through presentation only while retaining the complete financial response',async()=>{
  const scope={audience:'ADMIN' as const,vendorId:'vendor-a'},data=positionFixture(scope);get.mockResolvedValue(data);
  render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter><FinanceOverviewPanel scope={scope} ownerKey="synthetic-owner" showVendorBreakdown={false}/></MemoryRouter></QueryClientProvider>);
  await screen.findByRole('region',{name:'Yetkili finansal genel görünüm'});expect(data.vendorBreakdown).toHaveLength(1);expect(screen.queryByText(/Vendor dökümü/)).not.toBeInTheDocument();expect(screen.getAllByText('2.220,00 TRY')).toHaveLength(3);
 });
 it('renders authoritative2220, historical1000 versus900, estimates and zero residual without adding subsets',async()=>{
  const scope={audience:'VENDOR' as const,vendorId:'vendor-a'};get.mockResolvedValue(positionFixture(scope));harness(scope);
  const area=await screen.findByRole('region',{name:'TRY Settlement esaslı hakediş'});expect(within(area).getAllByText('2.220,00 TRY')).toHaveLength(3);expect(screen.queryByText('6.660,00 TRY')).not.toBeInTheDocument();
  expect(screen.getAllByText('Tahmin; kesinleşmiş ödeme yetkisi değildir.')).toHaveLength(2);
  const historical=screen.getByRole('region',{name:'TRY Eski sözleşmeli hakedişler'});expect(within(historical).getByText('1.000,00 TRY')).toBeInTheDocument();expect(within(historical).getAllByText('900,00 TRY')).toHaveLength(2);
  const adjustment=screen.getByRole('region',{name:'TRY İade düzeltmeleri'});expect(within(adjustment).getByText('0,00 TRY')).toBeInTheDocument();expect(within(adjustment).queryByText('880,00 TRY')).not.toBeInTheDocument();
  expect(screen.getByRole('region',{name:'TRY Pozitif düzeltmeler (Credit)'})).toBeInTheDocument();expect(screen.getByRole('region',{name:'TRY Vendor borcu'})).toBeInTheDocument();expect(screen.getByText('Sıfır tutarlı finansal kapanış banka transferi değildir.')).toBeInTheDocument();expect(screen.queryByRole('button',{name:/Mark Paid|Ödendi/})).not.toBeInTheDocument();
 });
 it('keeps400 approved,400 prepared and400 held as overlapping observations, never1200',async()=>{
  const scope={audience:'VENDOR' as const,vendorId:'vendor-a'};get.mockResolvedValue(positionFixture(scope,'40000'));harness(scope);const area=await screen.findByRole('region',{name:'TRY Settlement esaslı hakediş'});expect(within(area).getAllByText('400,00 TRY')).toHaveLength(3);expect(screen.queryByText('1.200,00 TRY')).not.toBeInTheDocument();
 });
 it('renders incomplete complete-total as unknown with a labelled subtotal, not verified zero or header fallback',async()=>{
  const scope={audience:'VENDOR' as const,vendorId:'vendor-a'},data=positionFixture(scope);const a=data.amounts.find(a=>a.position==='HISTORICAL_EXECUTABLE')!;Object.assign(a,{totalMinor:null,knownSubtotalMinor:'0',verification:'UNKNOWN',unknownRecords:1});data.coverage.unknown=1;get.mockResolvedValue(data);harness(scope);
  const historical=await screen.findByRole('region',{name:'TRY Eski sözleşmeli hakedişler'});const card=within(historical).getByText('Kanıtlanmış hazırlanmış tutar').closest('article')!;expect(within(card).getByText('Bilinmiyor')).toBeInTheDocument();expect(card).toHaveTextContent('Bilinen alt toplam: 0,00 TRY');expect(within(card).queryByText('1.000,00 TRY')).not.toBeInTheDocument();
 });
 it('preserves arbitrary integer precision and separates currencies',async()=>{
  const scope={audience:'VENDOR' as const,vendorId:'vendor-a'},data=positionFixture(scope);data.amounts.push({currency:'USD',contract:'HISTORICAL',position:'DRAFT',knownSubtotalMinor:'900719925474099312345',totalMinor:'900719925474099312345',verification:'VERIFIED',records:1,unknownRecords:0});get.mockResolvedValue(data);harness(scope);
  expect(await screen.findByText('9.007.199.254.740.993.123,45 USD')).toBeInTheDocument();expect(screen.getByRole('region',{name:'TRY finansal konum'})).toBeInTheDocument();expect(screen.getByRole('region',{name:'USD finansal konum'})).toBeInTheDocument();
 });
 it('distinguishes verified empty from loading and real failure with no mock balance fallback',async()=>{
  const scope={audience:'VENDOR' as const,vendorId:'vendor-a'},pending=deferred();get.mockReturnValue(pending.promise);harness(scope);expect(screen.getByText('Finansal konum yükleniyor')).toBeInTheDocument();await act(async()=>pending.resolve({...positionFixture(scope),amounts:[],settlements:[],sources:[],payments:[],coverage:{vendors:1,settlements:0,sources:0,unknown:0}}));expect(await screen.findByText('Doğrulanmış güncel konum kaydı yok.')).toBeInTheDocument();cleanup();get.mockRejectedValue(new Error('Actual request failed'));harness(scope);expect(await screen.findByText('Finansal konum yüklenemedi')).toBeInTheDocument();expect(screen.queryByText('2.220,00 TRY')).not.toBeInTheDocument();expect(screen.queryByText(/Örnek veri/)).not.toBeInTheDocument();
 });
 it.each([['VENDOR','vendor-a','VENDOR','vendor-b'],['ADMIN','vendor-a','ADMIN',null],['ADMIN',null,'ADMIN','vendor-b']] as const)('rejects late scope data %s/%s to %s/%s',async(a,id,b,next)=>{
  const old={audience:a,vendorId:id} as FinancePositionScope,current={audience:b,vendorId:next} as FinancePositionScope;const first=deferred();get.mockImplementation((s:FinancePositionScope)=>s.vendorId===id?first.promise:Promise.resolve(positionFixture(current,'8800')));const view=harness(old);view.switchScope(current);await screen.findAllByText('88,00 TRY');await act(async()=>first.resolve(positionFixture(old,'9999900')));expect(screen.queryByText('99.999,00 TRY')).not.toBeInTheDocument();expect(screen.getAllByText('88,00 TRY').length).toBeGreaterThan(0);
 });
 it('does not relabel previously cached Vendor A data as current Vendor B',async()=>{
  const a={audience:'VENDOR' as const,vendorId:'vendor-a'},b={audience:'VENDOR' as const,vendorId:'vendor-b'},client=new QueryClient({defaultOptions:{queries:{retry:false}}});get.mockResolvedValueOnce(positionFixture(a,'9999900'));const view=harness(a,client);await screen.findAllByText('99.999,00 TRY');const next=deferred();get.mockReturnValue(next.promise);view.switchScope(b);expect(screen.queryByText('99.999,00 TRY')).not.toBeInTheDocument();expect(screen.getByText('Finansal konum yükleniyor')).toBeInTheDocument();await act(async()=>next.resolve(positionFixture(b,'8800')));await screen.findAllByText('88,00 TRY');
 });
 it('formats asOf and recorded paidAt independently in Istanbul without sending activity filters',async()=>{
  const scope={audience:'VENDOR' as const,vendorId:'vendor-a'};get.mockResolvedValue(positionFixture(scope));harness(scope);await screen.findByRole('region',{name:'Yetkili finansal genel görünüm'});expect(screen.getByText(/12.12.2026 01:30:00/)).toBeInTheDocument();expect(screen.getByText(/12.12.2026 01:00:00/)).toBeInTheDocument();expect(get.mock.calls[0][0]).toEqual(scope);expect(get.mock.calls[0][1]).toHaveProperty('signal');expect(screen.queryByLabelText(/date range|Dönem seç/)).not.toBeInTheDocument();
 });
});
