import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import { createAuthMiddleware } from '../auth/auth.middleware.js';
import { createAuthService } from '../auth/auth.service.js';
import { requireVendorAccess } from '../vendor-access/vendor-access.middleware.js';
import {
  getVendorBillingLegalSelfView,
  getVendorBillingProfile,
  upsertVendorBillingProfile,
  type VendorBillingProfileInputDto,
} from './vendor-billing-profile.service.js';

/** Public banking failures never return a database exception or submitted value. */
function safeBillingMessage(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  const allowed = new Set(['Vendor could not be found.', 'BANK_IBAN_REQUIRED', 'BANK_IBAN_INVALID',
    'BANK_ACTIVE_ADMIN_REQUIRED', 'BANK_BENEFICIARY_REQUIRES_IBAN']);
  if (allowed.has(error.message)) return error.message;
  if (/^(legalCompanyName|taxNumber|taxOffice|billingAddress) is required\.$/.test(error.message) ||
      /^(billingCity|billingDistrict|iban|bankBeneficiaryName|authorizedPerson|billingEmail|billingPhone|legalEntityType|logoIsbasiCustomerCode) must be a string or null\.$/.test(error.message)) return error.message;
  return fallback;
}

async function requireVendorRole(request: FastifyRequest, reply: FastifyReply) {
  if (request.authUser?.role !== 'vendor') {
    return reply.code(403).send({ message: 'Vendor access required.' });
  }
}

export function registerVendorBillingProfileRoutes(app: FastifyInstance, env: AppEnv) {
  const authService = createAuthService(env);
  const authMiddleware = createAuthMiddleware(authService);

  app.get(
    '/vendor/billing-profile',
    {
      preHandler: [authMiddleware.authenticateRequest, requireVendorRole, requireVendorAccess],
    },
    async (request, reply) => {
      const vendorId = request.vendorContext?.vendorId;
      if (!vendorId) {
        return reply.code(403).send({ message: 'Vendor context is required.' });
      }

      try {
        return await getVendorBillingLegalSelfView(vendorId);
      } catch (error) {
        const message = safeBillingMessage(error, 'Vendor billing profile could not be loaded.');
        return reply.code(400).send({ message });
      }
    },
  );

  app.get(
    '/admin/vendors/:vendorId/billing-profile',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { vendorId } = request.params as { vendorId: string };
      try {
        return await getVendorBillingProfile(vendorId);
      } catch (error) {
        const message = safeBillingMessage(error, 'Vendor billing profile could not be loaded.');
        return reply.code(400).send({ message });
      }
    },
  );

  app.put(
    '/admin/vendors/:vendorId/billing-profile',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { vendorId } = request.params as { vendorId: string };
      try {
        return await upsertVendorBillingProfile(vendorId, (request.body ?? {}) as VendorBillingProfileInputDto, {
          actor: {
            userId: request.authUser?.id ?? null,
            email: request.authUser?.email ?? null,
          },
        });
      } catch (error) {
        const message = safeBillingMessage(error, 'Vendor billing profile could not be saved.');
        if (message === 'Vendor billing profile could not be saved.') {
          request.log.error({event:'vendor_billing_profile_update_failed'}, 'Vendor billing profile update failed; sensitive error detail withheld.');
        }
        return reply.code(400).send({ message });
      }
    },
  );
}
