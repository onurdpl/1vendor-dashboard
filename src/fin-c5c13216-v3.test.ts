import {it,expect} from 'vitest';
import portable from './test/fixtures/recovery-provenance-histories.json';
import {isSupportedExhaustion} from '../backend/src/modules/finance/settlement-auto-approval-technical-recovery.service.js';
const fixtures=portable.v3;
it('genuine executed V3 histories reject altered producer identity closure state and slot authority',()=>{
  let controls=0;
  for(const raw of fixtures){const row={...raw,completedAt:new Date(raw.completedAt)};expect(isSupportedExhaustion(row)).toBe(true);
    for(const mutate of [(e:any)=>e.confirmedAborts[0].runtime.client='6.19.3',(e:any)=>e.confirmedAborts[0].attemptId='wrong',
      (e:any)=>e.confirmedAborts[0].closure='UNRESOLVED',(e:any)=>e.confirmedAborts[0].sqlState='22012',
      (e:any)=>e.confirmedAborts[0].databasePhase='ROLLBACK',(e:any)=>e.confirmedAborts[0].executionId=e.confirmedAborts[1].executionId,
      (e:any)=>e.confirmedAborts[0].category='UNKNOWN',(e:any)=>e.confirmedAborts[0].transactionId='invalid']) {
      const e=JSON.parse(row.reasonDetail);mutate(e);const detail=JSON.stringify(e);
      // Rebase matching terminal/retry events too, so the specific V3 guard is exercised.
      const events=row.events.map((v:any)=>v.reasonDetail===row.reasonDetail?{...v,reasonDetail:detail}:v.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK'?{
        ...v,reasonDetail:JSON.stringify({...JSON.parse(v.reasonDetail),evidence:e.confirmedAborts[JSON.parse(v.reasonDetail).execution-1]})}:v);
      expect(isSupportedExhaustion({...row,reasonDetail:detail,events})).toBe(false);controls++;
    }
    expect(isSupportedExhaustion({...row,events:row.events.filter((v:any)=>v.reasonCode!=='CANONICAL_EXECUTION_AUTHORIZED_V1')})).toBe(false);controls++;
  }
  console.info('V3_GENUINE_HISTORY_NEGATIVES',JSON.stringify({histories:fixtures.length,controls}));
});
