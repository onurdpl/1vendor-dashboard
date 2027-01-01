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
  DIRECT_REFUND:'Doğrudan iadeler', REFUND_ADJUSTMENT:'İade düzeltmeleri',VENDOR_DEBT:'Vendor borcu',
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
export function formatFinanceTimestamp(value:string|null,options?:Intl.DateTimeFormatOptions,locale='tr-TR'){
  if(!value||!Number.isFinite(Date.parse(value)))return 'Tarih doğrulanamadı';
  return new Intl.DateTimeFormat(locale,{...(options??{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}),timeZone:'Europe/Istanbul'}).format(new Date(value));
}
export function financeAmountDetail(a:FinancePositionAmount){
  const estimate=['PENDING_MATURITY','ELIGIBLE_UNAPPROVED'].includes(a.position);
  if(a.totalMinor===null||a.verification==='UNKNOWN')return `Toplam bilinmiyor. Bilinen ${estimate?'tahmini ':''}alt toplam: ${formatFinanceMinor(a.knownSubtotalMinor,a.currency)}. Doğrulanamayan kayıt: ${a.unknownRecords}.`;
  return estimate||a.verification==='ESTIMATE'?'Tahmin; kesinleşmiş ödeme yetkisi değildir.':'Doğrulanmış tutar';
}

/** Calendar-only inspection controls. These bounds never define financial eligibility. */
export type FinanceRecordPeriod='all'|'week'|'month';
function calendarParts(at:Date){return Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(at).map(p=>[p.type,p.value]));}
function utcCalendar(day:string){const at=new Date(day+'T00:00:00.000Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(at.getTime())||at.toISOString().slice(0,10)!==day)throw Error('Enter a valid calendar date.');return at;}
export function financeCalendarStart(day:string){
 const target=utcCalendar(day).getTime();let candidate=target;
 for(let i=0;i<4;i++){const p=calendarParts(new Date(candidate));const observed=Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}.000Z`);const delta=target-observed;if(delta===0)return new Date(candidate).toISOString();candidate+=delta;}
 throw Error('This calendar boundary cannot be verified.');
}
function calendarDay(at:Date){return at.toISOString().slice(0,10);}
export function financePaidCalendarRange(fromDay:string,throughDay:string){
 if(fromDay&&throughDay&&fromDay>throughDay)throw Error('Recorded paid through must not precede from.');
 const from=fromDay?financeCalendarStart(fromDay):undefined;let before:string|undefined;
 if(throughDay){const day=utcCalendar(throughDay);day.setUTCDate(day.getUTCDate()+1);before=financeCalendarStart(calendarDay(day));}
 return {...(from?{paidFrom:from}:{}),...(before?{paidBefore:before}:{})};
}
export function financeRecordPeriod(period:FinanceRecordPeriod,now=new Date()):{createdFrom?:string;createdBefore?:string}{
 if(period==='all')return {};const p=calendarParts(now),start=utcCalendar(`${p.year}-${p.month}-${p.day}`),end=new Date(start);
 if(period==='week'){start.setUTCDate(start.getUTCDate()-(start.getUTCDay()+6)%7);end.setTime(start.getTime());end.setUTCDate(end.getUTCDate()+7);}
 else{start.setUTCDate(1);end.setTime(start.getTime());end.setUTCMonth(end.getUTCMonth()+1);}
 return {createdFrom:financeCalendarStart(calendarDay(start)),createdBefore:financeCalendarStart(calendarDay(end))};
}
