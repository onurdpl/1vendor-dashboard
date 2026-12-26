import {useEffect,useState} from 'react';
import {useQueryResource} from '../../hooks/useQueryResource';
import {queryKeys} from '../../lib/api/queryKeys';
import {getSettlementRegistry,getSettlementDetail} from '../../lib/api/finance';
import {SectionErrorRetry,SectionSkeleton} from '../../components/OperationalPrimitives';
import {formatFinanceMinor,formatFinanceTimestamp} from '../../lib/financePositionPresentation';
import {useRegistryNavigation,RegistryControls} from './FinancialSourceHistory';
import {SettlementOrderSummary} from './SettlementOrderSummary';
/** The caller remounts on verified context generation, never on a stored preference alone. */
export function VendorSettlementsPanel({vendorId,ownerKey,enabled,audience,initialSettlementId}:{vendorId:string;ownerKey:string;enabled:boolean;audience:'ADMIN'|'VENDOR';initialSettlementId?:string}){
 const [id,setId]=useState<string|null>(initialSettlementId??null);
 const registry=useRegistryNavigation('settlements',audience,vendorId,ownerKey,enabled,(query,signal)=>getSettlementRegistry(vendorId,{query,signal}));
 useEffect(()=>setId(initialSettlementId??null),[registry.query,ownerKey,vendorId,initialSettlementId]);
 const detail=useQueryResource(queryKeys.finance.settlements(audience,vendorId,ownerKey,id??''),({signal})=>getSettlementDetail(vendorId,id!,{signal}),{enabled:enabled&&Boolean(id),placeholderData:()=>undefined});
 if(!enabled)return <p role="status">Select a verified Vendor to view Settlements.</p>;
 const mismatch=registry.data?.vendorId!==undefined&&registry.data.vendorId!==vendorId||detail.data&&(detail.data.vendorId!==vendorId||detail.data.settlementId!==id);
 if(mismatch)return <p role="alert">Settlement scope mismatch. Select the applicable Vendor manually.</p>;
 return <section aria-label="Vendor Settlements" style={{minWidth:0,overflowWrap:'anywhere'}}><h2>Settlements · {vendorId}</h2><RegistryControls registry={registry} kind="settlements"/>{registry.error&&!registry.data?<SectionErrorRetry title="Settlements unavailable" description={registry.error} onRetry={()=>void registry.refetch()}/>:!registry.data?<SectionSkeleton title="Loading Settlements" description="Waiting for authorized financial evidence."/>:<><p>Showing {registry.data.coverage.returned} records; 50 records per page. {registry.data.coverage.hasMore?'Additional history exists; this is not complete history.':'Current registry coverage.'}</p>
  {!registry.data.settlements.length?<p>No authorized Settlements.</p>:<ul>{registry.data.settlements.map(s=><li key={s.settlementId}><button type="button" className="button button-secondary" onClick={()=>setId(s.settlementId)}>{s.settlementId}</button> · {s.status} · {formatFinanceMinor(s.totals.netMinor,s.currency)} · {formatFinanceTimestamp(s.createdAt)}</li>)}</ul>}</>}
  {id&&(detail.error?<SectionErrorRetry title="Settlement detail unavailable" description={detail.error} onRetry={()=>void detail.refetch()}/>:detail.data?<SettlementOrderSummary detail={detail.data}/>:<SectionSkeleton title="Loading Settlement detail" description="Waiting for exact selected membership."/>)}
 </section>;
}
