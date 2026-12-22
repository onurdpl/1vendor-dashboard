import {PrismaClient as GeneratedPrismaClient, Prisma} from '../backend/node_modules/@prisma/client/index.js';
import {PrismaPg} from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';
class PrismaClient extends GeneratedPrismaClient {
  constructor(options:any={}) { const {datasources,...rest}=options;super({...rest,
    adapter:new PrismaPg({connectionString:datasources?.db?.url??process.env.DATABASE_URL,max:21,connectionTimeoutMillis:5000,idleTimeoutMillis:300000,query_timeout:0}),
    transactionOptions:{maxWait:2000,timeout:5000}}); }
}
export {PrismaClient,Prisma};
