import type {FinancePositionAmount} from './api/contracts';

export const financePositionLabel:Record<string,string>={
  PENDING_MATURITY:'Vadesi beklenen tahmini hakediş',
  ELIGIBLE_UNAPPROVED:'Settlement için uygun tahmini hakediş',
  DRAFT:'Taslak Settlement',APPROVED_UNPAID:'Onaylı, henüz ödenmemiş',
  HISTORICAL_EXECUTABLE:'Kanıtlanmış hazırlanmış tutar',PREPARED_SUBSET:'İçinde: ödeme hazırlığında',
  HELD_SUBSET:'İçinde: finansal incelemede',AVAILABLE_SOURCE:'Kaynakta kullanılabilir kalan',ZERO_CLOSURE:'Sıfır tutarlı finansal kapanış',
};
export const financeContractLabel:Record<string,string>={
  SETTLEMENT_SOURCES_V1:'Settlement esaslı hakediş',HISTORICAL:'Eski sözleşmeli hakedişler',
  UNOWNED_LEDGER_ESTIMATE:'Henüz Settlement seçimine alınmamış tahminler',
  REFUND_ADJUSTMENT:'İade düzeltmeleri',VENDOR_DEBT:'Vendor borcu',
  CORRECTION_CREDIT:'Pozitif düzeltmeler (Credit)',CORRECTION_DEDUCTION:'Kesintiler (Deduction)',UNKNOWN:'Sözleşme doğrulanmadı',
};
export function hasVerifiedTwoDigitScale(currency:string){
  if(!/^[A-Z]{3}$/.test(currency))return false;
  try {
    const supported=Intl.supportedValuesOf('currency');
    return supported.includes(currency)&&new Intl.NumberFormat('tr-TR',{style:'currency',currency}).resolvedOptions().maximumFractionDigits===2;
  }catch{return ['TRY','USD','EUR','GBP'].includes(currency);}
}
/** WP1's current financial contracts encode hundredths. Never apply that
 * conversion to an unsupported currency scale, and never Number() a money value. */
export function formatFinanceMinor(raw:string|null,currency:string){
  if(raw===null||typeof raw!=='string'||! /^-?\d+$/.test(raw))return 'Bilinmiyor';
  const value=BigInt(raw);
  if(!hasVerifiedTwoDigitScale(currency))return `${value.toString()} minor birim (${currency})`;
  const absolute=value<0n?-value:value;
  return `${value<0n?'-':''}${(absolute/100n).toLocaleString('tr-TR')},${(absolute%100n).toString().padStart(2,'0')} ${currency}`;
}
export function formatFinanceTimestamp(value:string|null){
  if(!value||!Number.isFinite(Date.parse(value)))return 'Tarih doğrulanamadı';
  return new Intl.DateTimeFormat('tr-TR',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(value));
}
export function financeAmountDetail(a:FinancePositionAmount){
  const estimate=['PENDING_MATURITY','ELIGIBLE_UNAPPROVED'].includes(a.position);
  if(a.totalMinor===null||a.verification==='UNKNOWN')return `Toplam bilinmiyor. Bilinen ${estimate?'tahmini ':''}alt toplam: ${formatFinanceMinor(a.knownSubtotalMinor,a.currency)}. Doğrulanamayan kayıt: ${a.unknownRecords}.`;
  return estimate||a.verification==='ESTIMATE'?'Tahmin; kesinleşmiş ödeme yetkisi değildir.':'Doğrulanmış tutar';
}
