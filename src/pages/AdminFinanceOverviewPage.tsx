import {useEffect,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {FinanceOverviewPanel} from '../features/finance/FinanceOverviewPanel';
import {useAppReadiness} from '../lib/appReadiness';
import {getPageReadinessState} from '../lib/pageReadiness';
import {getCurrentVendorContext,onVendorChange,onSessionReset} from '../lib/auth';

export function AdminFinanceOverviewPage(){
  const readiness=useAppReadiness();const [params,setParams]=useSearchParams();
  const [generation,setGeneration]=useState(0);
  useEffect(()=>{
    const invalidate=()=>setGeneration(g=>g+1);
    const unsubscribeVendor=onVendorChange(invalidate),unsubscribeSession=onSessionReset(invalidate);
    const storage=(event:StorageEvent)=>{if(event.key===null||event.key==='vendor-dashboard.current-vendor-id')invalidate();};
    window.addEventListener('storage',storage);
    return ()=>{unsubscribeVendor();unsubscribeSession();window.removeEventListener('storage',storage);};
  },[]);
  const vendor=readiness.currentVendor;
  const ready=readiness.currentUser?.role==='admin'&&getPageReadinessState(readiness,{requiresVendorContext:true,currentVendorId:vendor.vendorId}).ready
    &&Boolean(vendor.vendorId)&&getCurrentVendorContext().vendorId===vendor.vendorId;
  const urlVendors=params.getAll('vendorId');
  const mismatch=urlVendors.length>0&&(urlVendors.length!==1||!urlVendors[0].trim()||urlVendors[0].trim()!==vendor.vendorId);
  const clearLegacyScope=()=>{const next=new URLSearchParams(params);next.delete('vendorId');setParams(next,{replace:true});};
  if(readiness.currentUser?.role!=='admin')return <p role="alert">Bu genel görünüm için Admin yetkisi gerekir.</p>;
  return <section className="op-page finance-control-center"><div className="op-page-heading"><div><p className="eyebrow">ADMIN FINANCE</p><h2>Finance Overview</h2><p>Seçili Vendor için güncel finansal konum; sözleşme, para birimi ve kanıt kapsamı ayrı tutulur.</p></div></div>
    {!ready?<section className="op-panel-section" role="status"><h3>Doğrulanmış Vendor seçimi gerekli</h3><p>Devam etmek için çalışma alanındaki Vendor seçicisini kullanın. Seçim ve oturum doğrulanmadan finansal konum yüklenmez.</p></section>
      :mismatch?<section className="op-panel-section" role="alert"><h3>Bağlantının Vendor kapsamı seçiminizle eşleşmiyor</h3><p>Çalışma alanından ilgili Vendoru manuel seçin veya mevcut seçiminizle devam etmek için bağlantı kapsamını kaldırın. Vendor otomatik değiştirilmez.</p><button type="button" className="button button-secondary" onClick={clearLegacyScope}>Bağlantı kapsamını kaldır</button></section>
      :<><p>Seçili Vendor: <strong>{vendor.vendorName||vendor.vendorId}</strong> · {vendor.vendorId}</p><FinanceOverviewPanel key={JSON.stringify([readiness.currentUser.email,generation,vendor.vendorId])} scope={{audience:'ADMIN',vendorId:vendor.vendorId}} ownerKey={`${readiness.currentUser.email}:${generation}`} showVendorBreakdown={false}/></>}
  </section>;
}
