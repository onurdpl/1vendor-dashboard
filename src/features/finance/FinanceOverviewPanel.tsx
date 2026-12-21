import {Link} from 'react-router-dom';
import {KPIStatCard,SectionErrorRetry,SectionSkeleton} from '../../components/OperationalPrimitives';
import {useQueryResource} from '../../hooks/useQueryResource';
import {queryKeys} from '../../lib/api/queryKeys';
import {runtimeConfig} from '../../config/runtime';
import {getFinancePosition} from './api';
import type {FinancePositionScope,FinancePositionAmount,FinancePositionResponse} from '../../lib/api/contracts';
import {financePositionLabel,financeContractLabel,formatFinanceMinor,formatFinanceTimestamp,financeAmountDetail,hasVerifiedTwoDigitScale} from '../../lib/financePositionPresentation';

function Amount({amount}:{amount:FinancePositionAmount}){
  return <><strong>{formatFinanceMinor(amount.totalMinor,amount.currency)}</strong><small>{financeAmountDetail(amount)}</small></>;
}
function PositionCards({amounts}:{amounts:FinancePositionAmount[]}){
  const currencies=[...new Set(amounts.map(a=>a.currency))];
  return <>{currencies.map(currency=><section className="finance-position-currency" key={currency} aria-label={`${currency} finansal konum`}>
    <h3>{currency}</h3>
    {!hasVerifiedTwoDigitScale(currency)&&<p role="note">Para birimi ölçeği doğrulanamadı; ham minor birimler gösteriliyor.</p>}
    {[...new Set(amounts.filter(a=>a.currency===currency).map(a=>a.contract))].map(contract=><section key={contract} className="finance-position-group" aria-label={`${currency} ${financeContractLabel[contract]??'Sözleşme doğrulanmadı'}`}>
      <h4>{financeContractLabel[contract]??'Sözleşme doğrulanmadı'}</h4>
      {contract==='HISTORICAL'&&<p>Onaylı başlık tutarı, gerçek hazırlanmış ödeme tutarıyla aynı olmak zorunda değildir. Kanıtlanmayan tutar bilinmiyor olarak kalır.</p>}
      <div className="op-kpi-row">{amounts.filter(a=>a.currency===currency&&a.contract===contract).map(a=><KPIStatCard key={a.position}
        label={financePositionLabel[a.position]??'Konum doğrulanmadı'}
        value={formatFinanceMinor(a.totalMinor,a.currency)} detail={financeAmountDetail(a)}
        tone={a.verification==='UNKNOWN'?'warning':'neutral'}/>)}</div>
    </section>)}
  </section>)}</>;
}
function LatestRecordedPayment({data}:{data:FinancePositionResponse}){
  const latest=data.payments.filter(p=>p.kind==='RECORDED_PAYMENT'&&p.verification==='VERIFIED'&&p.paidAt&&Number.isFinite(Date.parse(p.paidAt)))
    .sort((a,b)=>Date.parse(b.paidAt!)-Date.parse(a.paidAt!)||a.payoutId.localeCompare(b.payoutId))[0];
  const cashless=data.payments.some(p=>p.kind==='HISTORICAL_CASHLESS');
  return <section className="finance-overview-panel" aria-label="Kayıtlı ödeme bilgisi"><h3>Son doğrulanmış kayıtlı ödeme</h3>
    {latest?<><p><strong>{formatFinanceMinor(latest.amountMinor,latest.currency)}</strong></p><p>Kayıtlı ödeme zamanı: {formatFinanceTimestamp(latest.paidAt)} (Europe/Istanbul)</p><p>{financeContractLabel[latest.contract]??'Sözleşme doğrulanmadı'} · {latest.payoutId}</p></>:<p>Doğrulanmış kayıtlı ödeme yok.</p>}
    {data.payments.some(p=>p.verification==='UNKNOWN')&&<p role="note">Doğrulanamayan ödeme kayıtları var; bu bilgi tüm kayıtların tamamlandığı anlamına gelmez.</p>}
    {cashless&&<p>Nakit dışı tarihsel kapanış kaydı var. Bu kayıt banka transferi değildir.</p>}
    {data.amounts.some(a=>a.position==='ZERO_CLOSURE')&&<p>Sıfır tutarlı finansal kapanış banka transferi değildir.</p>}
    <p>Bu bilgiler sistemde kaydedilmiş durumu gösterir. Dönem toplamı veya bankanın bağımsız transfer teyidi değildir.</p>
  </section>;
}
export function FinanceOverviewPanel({scope,ownerKey,enabled=true,onSelectVendor,showVendorBreakdown=true}:{scope:FinancePositionScope;ownerKey:string;enabled?:boolean;showVendorBreakdown?:boolean;onSelectVendor?:(id:string,name:string)=>void}){
  const resource=useQueryResource(queryKeys.finance.position(scope.audience,scope.vendorId,ownerKey),({signal})=>getFinancePosition(scope,{signal}),
    {enabled,placeholderData:()=>undefined,routeName:'Finance position',endpoint:scope.audience==='ADMIN'?'/admin/finance/position':'/finance/position'});
  const mismatch=resource.data&&(resource.data.scope.audience!==scope.audience||resource.data.scope.vendorId!==scope.vendorId);
  if(!enabled)return <SectionSkeleton title="Finansal kapsam doğrulanıyor" description="Yetkili oturum ve Vendor kapsamı bekleniyor."/>;
  if(resource.error||mismatch)return <SectionErrorRetry title="Finansal konum yüklenemedi" description={mismatch?'Yanıtın finansal kapsamı değişti.':resource.error??'Yanıt doğrulanamadı.'} onRetry={()=>void resource.refetch()}/>;
  if(!resource.data)return <SectionSkeleton title="Finansal konum yükleniyor" description="Doğrulanmış tutarlar bekleniyor."/>;
  const data=resource.data;
  return <section className="finance-position" aria-label="Yetkili finansal genel görünüm">
    {runtimeConfig.apiMode==='mock'&&<p role="note" className="finance-position-notice">Örnek veri — gerçek finansal kayıt değildir.</p>}
    <div className="finance-position-meta"><p>{scope.audience==='ADMIN'&&scope.vendorId===null?'Tüm Vendorlar':`Vendor: ${scope.vendorId}`} · Görüntü zamanı: <time dateTime={data.asOf}>{formatFinanceTimestamp(data.asOf)}</time> · Europe/Istanbul</p>
      <button type="button" className="button button-secondary" onClick={()=>void resource.refetch()} disabled={resource.isFetching}>{resource.isFetching?'Yenileniyor…':'Yenile'}</button></div>
    <p>Ödeme hazırlığı ve finansal inceleme, onaylı henüz ödenmemiş tutarın içinde yer alır ve birbiriyle örtüşebilir. Bu tutarlar birbirine eklenmez.</p>
    {data.coverage.unknown>0&&<p role="status" className="finance-position-notice">Eksik veya doğrulanamayan finansal kanıt var. Bilinen alt toplamlar, tam toplam değildir.</p>}
    {data.amounts.length===0?<p role="status">{data.coverage.unknown?'Finansal konum henüz doğrulanamadı.':'Doğrulanmış güncel konum kaydı yok.'}</p>:<PositionCards amounts={data.amounts}/>}
    <LatestRecordedPayment data={data}/>
    {scope.audience==='VENDOR'&&<p><Link to="/vendor/profile">Banka bilgilerim ve profilim</Link></p>}
    {showVendorBreakdown&&scope.audience==='ADMIN'&&data.vendorBreakdown&&<details className="finance-position-breakdown"><summary>Vendor dökümü · {data.coverage.vendors} Vendor</summary>
      <p>Tutarlar genel görünümle aynı görüntü zamanına aittir. Para birimleri ve sözleşmeler ayrı gösterilir.</p>
      <div className="finance-position-table"><table><caption>Backend tarafından sağlanan tam Vendor kırılımı</caption><thead><tr><th>Vendor</th><th>Para birimi</th><th>Sözleşme</th><th>Konum</th><th>Tutar ve kanıt</th></tr></thead><tbody>
        {data.vendorBreakdown.map(v=>v.amounts.length?v.amounts.map(a=><tr key={JSON.stringify([v.vendorId,a.currency,a.contract,a.position])}>
          <td>{onSelectVendor?<button type="button" onClick={()=>onSelectVendor(v.vendorId,v.vendorName)}>{v.vendorName}</button>:v.vendorName}<small>{v.vendorId}</small></td>
          <td>{a.currency}</td><td>{financeContractLabel[a.contract]??'Sözleşme doğrulanmadı'}</td><td>{financePositionLabel[a.position]??'Konum doğrulanmadı'}</td><td><Amount amount={a}/></td>
        </tr>):<tr key={v.vendorId}><td>{v.vendorName}<small>{v.vendorId}</small></td><td colSpan={4}>{v.coverage.unknown?'Kanıt eksik':'Doğrulanmış güncel konum kaydı yok.'}</td></tr>)}
      </tbody></table></div>
    </details>}
    <p className="finance-position-footnote">Genel görünüm bilgilendirme amaçlıdır. EFT ve Ödendi işlemleri mevcut yetkili ödeme akışında manuel olarak yürütülür.</p>
  </section>;
}
