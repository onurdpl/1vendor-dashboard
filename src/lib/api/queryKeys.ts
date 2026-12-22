import { getCurrentVendorContext } from '../auth/vendorContext';
import type { VendorOrdersListFilters, VendorOrdersWorkflow } from './contracts';
import type { ReturnsListFilters } from './returns';

export const queryKeys = {
  admin: {
    diagnostics: {
      orderHistory: (orderId: string, kind: string, offset: number) => ['admin', 'diagnostics', 'order-history', orderId, kind, offset] as const,
      webhooks: () => ['admin', 'diagnostics', 'webhooks'] as const,
      webhookDetail: (webhookEventId: string) => ['admin', 'diagnostics', 'webhooks', webhookEventId] as const,
      orderState: (orderNumber: string) => ['admin', 'diagnostics', 'order-state', orderNumber] as const,
      syncEvents: () => ['admin', 'diagnostics', 'sync-events'] as const,
      reconciliation: () => ['admin', 'diagnostics', 'reconciliation'] as const,
      canonicalReconciliation: () => ['admin', 'diagnostics', 'canonical-reconciliation'] as const,
      reconciliationAction: (id: string) => ['admin', 'diagnostics', 'reconciliation-action', id] as const,
    },
    operations: {
      queue: () => ['admin', 'operations', 'queue'] as const,
      queuePage: (limit: number, offset: number, type = 'all', scope?: 'active' | 'resolved') =>
        scope
          ? ['admin', 'operations', 'queue', type, scope, limit, offset] as const
          : ['admin', 'operations', 'queue', type, limit, offset] as const,
      attention: () => ['admin', 'operations', 'attention'] as const,
    },
    observability: {
      summary: () => ['admin', 'observability', 'summary'] as const,
      metrics: () => ['admin', 'observability', 'metrics'] as const,
    },
    runtime: {
      health: () => ['admin', 'runtime', 'health'] as const,
    },
    vendors: {
      directory: (search = '', status = 'all') => ['admin', 'vendors', 'directory', search, status] as const,
      loginUsers: (vendorId: string) => ['admin', 'vendors', vendorId, 'login-users'] as const,
    },
    vendorIntegration: {
      providers: () => ['admin', 'vendor-integration', 'providers'] as const,
      sopyoCredential: (vendorId: string) => ['admin', 'vendor-integration', 'sopyo-credential', vendorId] as const,
    },
    orders: {
      breakdown: (shopifyOrderId: string) => ['admin', 'orders', 'breakdown', shopifyOrderId] as const,
    },
    financeIntegrity: {
      transferDiagnostics: (transferId: string) => ['admin', 'finance-integrity', 'transfer-diagnostics', transferId] as const,
    },
    shipments: {
      providerConfig: (provider: string, vendorId = 'global') => ['admin', 'shipments', 'provider-config', provider, vendorId] as const,
      vendorShippingConfig: (vendorId: string) => ['admin', 'vendors', vendorId, 'shipping-config'] as const,
    },
    support: {
      tickets: () => ['admin', 'support', 'tickets'] as const,
      attentionTickets: (limit: number, offset: number) => ['admin', 'support', 'tickets', 'attention', limit, offset] as const,
      analytics: () => ['admin', 'support', 'analytics'] as const,
      detail: (ticketId: string) => ['admin', 'support', 'tickets', ticketId] as const,
    },
  },
  dashboard: {
    overview: (vendorId = getCurrentVendorContext().vendorId) => ['dashboard', 'overview', vendorId] as const,
    deferredOverview: (vendorId = getCurrentVendorContext().vendorId) => ['dashboard', 'deferred-overview', vendorId] as const,
  },
  orders: {
    listPrefix: (vendorId: string) => ['orders', 'list', vendorId] as const,
    list: (
      vendorId = getCurrentVendorContext().vendorId,
      options: VendorOrdersListFilters & { workflow?: VendorOrdersWorkflow; limit?: number; offset?: number; search?: string } = {},
    ) => [
      'orders',
      'list',
      vendorId,
      options.workflow ?? 'all',
      options.limit ?? 'default',
      options.offset ?? 0,
      options.search ?? '',
      options.allocationStatus ?? 'all',
      options.fulfillmentStatus ?? 'all',
      options.shippingStatus ?? 'all',
      options.blocked ?? false,
      options.trackingMissing ?? false,
    ] as const,
    workflowSummary: (vendorId = getCurrentVendorContext().vendorId) =>
      ['orders', 'workflow-summary', vendorId] as const,
    detail: (orderId: string, vendorId = getCurrentVendorContext().vendorId) => ['orders', 'detail', vendorId, orderId] as const,
  },
  returns: {
    list: (vendorId = getCurrentVendorContext().vendorId, options: { limit?: number; offset?: number; search?: string } & ReturnsListFilters = {}) =>
      ['returns', 'list', vendorId, options.limit ?? 'default', options.offset ?? 0, options.search ?? '',
        options.workflow ?? 'all', options.status ?? 'all', options.source ?? 'all'] as const,
    statusOptions: (vendorId = getCurrentVendorContext().vendorId) => ['returns', 'status-options', vendorId] as const,
    detail: (returnId: string, vendorId = getCurrentVendorContext().vendorId) => ['returns', 'detail', vendorId, returnId] as const,
  },
  finance: {
    history:(kind:string,audience:string,vendorId:string,owner:string,query:unknown,cursor:string|null)=>['finance','history',kind,audience,vendorId,owner,JSON.stringify(query),cursor] as const,
    historyDetail:(kind:string,audience:string,vendorId:string,owner:string,id:string)=>['finance','history-detail',kind,audience,vendorId,owner,id] as const,
    registry: (kind:string,audience:string,vendorId:string,owner:string,query:unknown,cursor:string|null) => ['finance','registry',1,kind,audience,vendorId,owner,JSON.stringify(query),cursor] as const,
    sources: (audience:string,vendorId:string,owner:string,type:string|null=null,id:string|null=null) => ['finance','sources',1,audience,vendorId,owner,type,id] as const,
    settlements: (audience:string,vendorId:string,owner:string,id:string|null=null) => ['finance','settlements',1,audience,vendorId,owner,id] as const,
    position: (audience:'ADMIN'|'VENDOR',vendorId:string|null,sessionOwner:string) =>
      ['finance','position',1,audience,vendorId===null?'global':vendorId,sessionOwner] as const,
    record: (vendorId: string, ledgerId: string) => ['finance', 'record', vendorId, ledgerId] as const,
    transactions: (vendorId = getCurrentVendorContext().vendorId) => ['finance', 'transactions', vendorId] as const,
    summary: (vendorId = getCurrentVendorContext().vendorId) => ['finance', 'summary', vendorId] as const,
    records: (vendorId = getCurrentVendorContext().vendorId) => ['finance', 'records', vendorId] as const,
    vendorDebtHistory: (vendorId = getCurrentVendorContext().vendorId) => ['finance', 'vendor-debt-history', vendorId] as const,
    returnRecords: (
      vendorId = getCurrentVendorContext().vendorId,
      shopifyRefundId?: string | null,
      shopifyOrderNumber?: string | number | null,
    ) => ['finance', 'return-records', vendorId, shopifyRefundId ?? null, shopifyOrderNumber ?? null] as const,
  },
  automation: {
    alerts: (vendorId = getCurrentVendorContext().vendorId) => ['automation', 'alerts', vendorId] as const,
    actions: (vendorId = getCurrentVendorContext().vendorId) => ['automation', 'actions', vendorId] as const,
  },
  notifications: {
    adminGlobal: () => ['notifications', 'admin-global'] as const,
    list: (vendorId = getCurrentVendorContext().vendorId) => ['notifications', 'list', vendorId] as const,
  },
  support: {
    tickets: (vendorId = getCurrentVendorContext().vendorId) => ['support', 'tickets', vendorId] as const,
    detail: (ticketId: string, vendorId = getCurrentVendorContext().vendorId) => ['support', 'tickets', vendorId, ticketId] as const,
  },
  vendorProfile: {
    summary: (vendorId = getCurrentVendorContext().vendorId) => ['vendor-profile', 'summary', vendorId] as const,
    status: (vendorId = getCurrentVendorContext().vendorId) => ['vendor-profile', 'status', vendorId] as const,
    shippingConfig: (vendorId = getCurrentVendorContext().vendorId) => ['vendor-profile', 'shipping-config', vendorId] as const,
    financeProfile: (vendorId = getCurrentVendorContext().vendorId, audience: 'admin' | 'vendor' = 'vendor') => ['vendor-profile', 'finance-profile', audience, vendorId] as const,
    billingProfile: (vendorId = getCurrentVendorContext().vendorId) => ['vendor-profile', 'billing-profile', vendorId] as const,
    billingLegalSelfView: (vendorId = getCurrentVendorContext().vendorId) => ['vendor-profile', 'billing-legal-self-view', vendorId] as const,
    auditLogs: (vendorId = getCurrentVendorContext().vendorId) => ['vendor-profile', 'audit-logs', vendorId] as const,
    supportTickets: (vendorId = getCurrentVendorContext().vendorId) => ['vendor-profile', 'support', vendorId] as const,
  },
} as const;
