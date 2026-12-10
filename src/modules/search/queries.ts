import 'server-only';

import { sql } from 'drizzle-orm';

import { withTenantTransaction } from '../../platform/db/transaction';
import { authorize } from '../../platform/security/permissions';
import { authorizeCustomerCommand, type CustomerCommandContext } from '../customers/application';
import { resolveCustomerReadContext } from '../customers/read-context';
import { resolveSupplierReadContext } from '../creditors/read-context';
import {
  NO_SEARCH_RESULTS,
  SEARCH_LIMIT_PER_GROUP,
  searchTerm,
  type SearchHit,
  type SearchResults,
} from './contracts';

/**
 * Customers and suppliers whose name or code contains what was typed (ignoring case), at most five
 * of each, for the current company only. Each group is read through the same permission as that
 * module's own page, so someone who may not see suppliers simply gets none. Matching uses a plain
 * position test, never LIKE, so a typed % or _ means itself.
 */
export async function searchRecordsFromRequest(
  request: Request,
  input: { tenantId: string; legalEntityId?: string; query: string },
): Promise<SearchResults> {
  // Prove the person belongs to this company before anything else, so a request for another
  // company is refused even when nothing was typed. Only the per-group permission checks below
  // are allowed to come back empty.
  const customerContext = await resolveCustomerReadContext({
    request,
    requestedTenantId: input.tenantId,
  });
  const term = searchTerm(input.query);
  if (!term) return NO_SEARCH_RESULTS;
  const needle = term.toLowerCase();

  const [customers, suppliers] = await Promise.all([
    findCustomers(customerContext, needle).catch(() => [] as SearchHit[]),
    input.legalEntityId
      ? findSuppliers(request, input.tenantId, input.legalEntityId, needle).catch(
          () => [] as SearchHit[],
        )
      : Promise.resolve([] as SearchHit[]),
  ]);
  return { customers, suppliers };
}

async function findCustomers(
  context: CustomerCommandContext,
  needle: string,
): Promise<SearchHit[]> {
  authorizeCustomerCommand(context, 'customer.view');
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const rows = await transaction.execute<{ id: string; name: string; code: string }>(sql`
      select c.id, c.display_name as name, c.account_reference as code
        from app.customers c
       where c.tenant_id = ${context.tenantId}
         and (position(${needle} in lower(c.display_name)) > 0
           or position(${needle} in lower(c.account_reference)) > 0)
       order by c.display_name
       limit ${SEARCH_LIMIT_PER_GROUP}
    `);
    return rows.map((row) => ({ id: row.id, name: row.name, code: row.code }));
  });
}

async function findSuppliers(
  request: Request,
  tenantId: string,
  legalEntityId: string,
  needle: string,
): Promise<SearchHit[]> {
  const context = await resolveSupplierReadContext({
    request,
    requestedTenantId: tenantId,
    legalEntityId,
  });
  authorize({
    actor: context.authority.authorization,
    permissionCode: 'supplier.creditor.review',
    requestedScope: context.scope,
  });
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const rows = await transaction.execute<{ id: string; name: string; code: string }>(sql`
      select s.id, s.legal_name as name, s.code
        from app.suppliers s
       where s.tenant_id = ${context.tenantId}
         and (position(${needle} in lower(s.legal_name)) > 0
           or position(${needle} in lower(s.code)) > 0)
       order by s.legal_name
       limit ${SEARCH_LIMIT_PER_GROUP}
    `);
    return rows.map((row) => ({ id: row.id, name: row.name, code: row.code }));
  });
}
