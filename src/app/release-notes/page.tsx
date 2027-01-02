import { lookupId } from '@/platform/validation/uuid';
import { ServerDataPage, type PageSearch } from '@/modules/context/server-page';
import { ContextRequiredState, LoadingState } from '@/design-system/primitives';
import { businessToday } from '@/modules/reporting/period';
import {
  getReleaseNoteCapabilitiesFromRequest,
  getReleaseNoteChoicesFromRequest,
  getReleaseNoteFromRequest,
  getReleaseNoteLetterheadFromRequest,
  getReleaseNoteRegisterFromRequest,
  listReleaseNotesFromRequest,
} from '@/modules/release-notes/queries';
import { getNoicMemoScreenFromRequest } from '@/modules/release-notes/memo-queries';
import { getNoicSordScreenFromRequest } from '@/modules/release-notes/sord-queries';
import { getCustomerLoadScreenFromRequest } from '@/modules/release-notes/load-queries';
import {
  ReleaseNotesWorkspace,
  type ReleaseNotesInitial,
} from '@/modules/release-notes/ui/release-notes-workspace';

export const metadata = { title: 'Release notes' };
export const dynamic = 'force-dynamic';

const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

export default async function Page({ searchParams }: { searchParams: Promise<PageSearch> }) {
  const search = await searchParams;
  const viewId = first(search.doc);
  const editId = first(search.edit);
  const wantsNew = first(search.new) !== undefined;
  const tab =
    first(search.tab) === 'memo'
      ? 'memo'
      : first(search.tab) === 'sord'
        ? 'sord'
        : first(search.tab) === 'register'
          ? 'register'
          : first(search.tab) === 'authority'
            ? 'authority'
            : first(search.tab) === 'loads'
              ? 'loads'
              : 'notes';
  // A link id that is not shaped like an id reads as an id that does not exist: the same not-found.
  const rawOpenId = [viewId, editId].find((id) => id);
  const openId = rawOpenId ? lookupId(rawOpenId) : undefined;

  return (
    <ServerDataPage
      pathname="/release-notes"
      search={search}
      fallback={<LoadingState label="Loading" />}
      load={async (request, resolution): Promise<ReleaseNotesInitial | null> => {
        const current = resolution.current;
        if (!current?.legalEntityId) return null;
        const scope = { tenantId: current.organisationId, legalEntityId: current.legalEntityId };
        const capabilities = await getReleaseNoteCapabilitiesFromRequest(request, scope);
        const requestedMode =
          editId && rawOpenId === editId
            ? 'edit'
            : viewId && rawOpenId === viewId
              ? 'view'
              : wantsNew
                ? 'new'
                : 'list';
        const editing = requestedMode === 'new' || requestedMode === 'edit';
        const onMemos = requestedMode === 'list' && tab === 'memo';
        const onSords = requestedMode === 'list' && tab === 'sord';
        const onLoads = requestedMode === 'list' && tab === 'loads';
        const [letterhead, rows, choices, register, detail, memos, sords, loads] =
          await Promise.all([
            getReleaseNoteLetterheadFromRequest(request, scope),
            (requestedMode === 'list' || requestedMode === 'edit') && tab === 'notes'
              ? listReleaseNotesFromRequest(request, { ...scope, limit: 200 })
              : [],
            editing || onMemos || onSords || onLoads
              ? getReleaseNoteChoicesFromRequest(request, scope)
              : { fuels: [], customers: [] },
            editing || (requestedMode === 'list' && tab !== 'notes')
              ? getReleaseNoteRegisterFromRequest(request, scope)
              : null,
            openId ? getReleaseNoteFromRequest(request, { ...scope, documentId: openId }) : null,
            onMemos ? getNoicMemoScreenFromRequest(request, scope) : null,
            editing || onMemos || onSords ? getNoicSordScreenFromRequest(request, scope) : null,
            onLoads ? getCustomerLoadScreenFromRequest(request, scope) : null,
          ]);
        // Only a draft can be edited. An issued, cancelled or removed note opens to its own page
        // (or the list) even when someone types the edit address by hand.
        const mode =
          requestedMode === 'edit'
            ? !detail
              ? 'list'
              : detail.status === 'DRAFT'
                ? 'edit'
                : 'view'
            : requestedMode;
        return {
          ...scope,
          capabilities,
          hasLetterhead: letterhead !== null,
          rows,
          fuels: choices.fuels,
          customers: choices.customers,
          register,
          mode,
          tab: capabilities.manageAuthority || tab !== 'authority' ? tab : 'notes',
          detail,
          memos,
          sords,
          loads,
          today: businessToday(),
        };
      }}
      render={(data, resolution) =>
        data ? (
          <ReleaseNotesWorkspace key={JSON.stringify(resolution.current)} initial={data} />
        ) : (
          <ContextRequiredState
            title="Choose a company"
            message="Pick a company in the selector above to make release notes."
          />
        )
      }
    />
  );
}
