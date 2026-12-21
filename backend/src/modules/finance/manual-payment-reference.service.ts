import {Prisma} from '@prisma/client';
/** Application reference identity only. Existing records are neither backfilled
 * nor relabelled. All manual completion owners coordinate the exact trimmed text
 * after Vendor/header locks, before reference validation and financial writes. */
export async function coordinateManualPaymentReference(tx:Prisma.TransactionClient, payoutId:string, reference:string|null, compatible:boolean) {
 if(!reference)return;
 await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${reference},736105))`);
 const claim=await tx.settlementPaymentAllocation.findFirst({where:{paymentReference:reference,payoutBatchId:{not:payoutId},status:'COMPLETED'},select:{id:true}});
 if(claim)throw new Error('SETTLEMENT_PAYMENT_BANK_REFERENCE_ALREADY_USED');
 if(compatible&&await tx.payoutBatch.count({where:{id:{not:payoutId},status:'PAID',paymentReference:reference}}))throw new Error('SETTLEMENT_PAYMENT_BANK_REFERENCE_ALREADY_USED');
}
