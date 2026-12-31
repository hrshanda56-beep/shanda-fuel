'use client';
import { useContextFetch, useWorkContextSnapshot } from '@/modules/context/client-context';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type RefObject, useMemo, useRef, useState } from 'react';

import {
  buildContextHref,
  isCurrentSelection,
  type AvailableContext,
  type ContextResolution,
  type ContextSelection,
  type CurrentContext,
} from '@/modules/context';
import { useT } from '@/platform/i18n/client';
import { LoadingDots } from './loading-dots';
import { Button } from './primitives';
import { Icon } from './icons';
import { Modal } from './modal';
import { allStationsPath, contextRoutePolicy } from '@/modules/context/routes';
import { contextReadFailure, selectionForDisplay } from '@/modules/context/selector-state';
import { useLocationSearch } from './location-search';

type FallbackShellContext = Readonly<{
  organisation: string;
  station: string;
  businessDate: string;
  shift?: string;
}>;

type ContextSelectorProps = Readonly<{
  fallback?: FallbackShellContext;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** Reports the current context parts (organisation → station) as they resolve. */
  onLabelChange?: (label: { station: string; parts: readonly string[] }) => void;
}>;

type SelectorState =
  | { status: 'loading'; resolution?: ContextResolution; error?: undefined }
  | { status: 'ready'; resolution: ContextResolution; error?: undefined }
  | { status: 'error'; resolution?: ContextResolution; error: string; title: string };

export function ContextSelector({
  fallback,
  open,
  onOpen,
  onClose,
  onLabelChange,
}: ContextSelectorProps) {
  const t = useT();
  const contextFetch = useContextFetch();
  const initialSnapshot = useWorkContextSnapshot();
  const pathname = usePathname() ?? '/';
  const search = useLocationSearch();
  const router = useRouter();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<SelectorState>(() => ({
    status: 'loading',
    resolution: initialSnapshot,
  }));
  const [refresh, setRefresh] = useState(0);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(search);
    params.set('pathname', pathname);

    contextFetch(`/api/context?${params.toString()}`, {
      credentials: 'same-origin',
      cache: refresh > 0 ? 'reload' : 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as {
          data?: ContextResolution;
          message?: string;
        } | null;
        if (!response.ok || !body?.data) {
          if (response.status === 401) router.replace('/login');
          throw Object.assign(new Error('Context refresh failed'), { status: response.status });
        }
        return body.data;
      })
      .then((resolution) => {
        if (!controller.signal.aborted) setState({ status: 'ready', resolution });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const status =
          typeof error === 'object' && error && 'status' in error
            ? Number(error.status)
            : undefined;
        const failure = contextReadFailure(status);
        setState((previous) => ({
          status: 'error',
          resolution: previous.resolution ?? initialSnapshot,
          error: failure.message,
          title: failure.title,
        }));
      });

    return () => controller.abort();
  }, [pathname, refresh, search, contextFetch, initialSnapshot, router]);

  const currentLabel = useMemo(() => {
    const display = selectionForDisplay(initialSnapshot ?? state.resolution, pathname, search);
    if (!display && !fallback) {
      const requested = new URLSearchParams(search);
      if (requested.get('allStations') === 'true' || requested.get('allStations') === '1')
        return ['All stations'];
      return ['Choose station'];
    }
    return contextDisplay(display?.available, display?.current ?? null, fallback);
  }, [fallback, state, initialSnapshot, pathname, search]);

  const fullLabel = currentLabel.map((part) => t(part)).join(', ');
  // The resolved context ends with its station (or "All stations"); the
  // preview fallback ends with a date and shift, so it names its station.
  const pillLabel =
    state.status !== 'ready' && fallback
      ? fallback.station
      : (currentLabel[currentLabel.length - 1] ?? 'Work context');

  useEffect(() => {
    onLabelChange?.({ station: pillLabel, parts: currentLabel });
  }, [currentLabel, onLabelChange, pillLabel]);

  function retry() {
    setState((previous) => ({
      status: 'loading',
      resolution: previous.resolution ?? initialSnapshot,
    }));
    setRefresh((value) => value + 1);
  }

  async function submit(selection: ContextSelection, key: string) {
    // Tapping where you already are should simply close the sheet, never look like a dead button.
    const current = state.status === 'ready' ? state.resolution.current : null;
    if (isCurrentSelection(current, selection)) {
      onClose();
      return;
    }
    setPendingKey(key);
    setSubmitting(true);
    setSubmitError(null);
    try {
      const response = await fetch('/api/context', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          pathname: selection.allStations ? allStationsPath(pathname) : pathname,
          selection,
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: { current?: ContextSelection };
        message?: string;
      } | null;
      if (!response.ok || !body?.data?.current) {
        throw new Error(body?.message ?? 'That context is no longer available.');
      }
      const nextSelection = body.data.current;
      onClose();
      const slug =
        state.status === 'ready'
          ? state.resolution.available.organisations.find(
              (organisation) => organisation.id === nextSelection.organisationId,
            )?.slug
          : undefined;
      router.push(
        buildContextHref(pathname, search, nextSelection, {
          ...(slug ? { organisationSlug: slug } : {}),
        }),
      );
    } catch (error: unknown) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : 'The context could not be changed. Nothing changed.',
      );
    } finally {
      setSubmitting(false);
      setPendingKey(null);
    }
  }

  return (
    <div className="shell-context-selector">
      <p
        id="shell-context-current"
        className="shell-context visually-hidden"
        role="group"
        aria-label={t('Work context')}
      >
        {currentLabel.map((part, index) => (
          <span key={`${part}-${index}`} className="shell-context-part">
            {t(part)}
          </span>
        ))}
      </p>
      <button
        ref={triggerRef}
        type="button"
        className="shell-context-pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('Work context: {context}. Change work context', { context: fullLabel })}
        title={fullLabel}
        onClick={onOpen}
      >
        <span className="shell-context-pill-label">{t(pillLabel)}</span>
        <Icon name="chevron-down" size="sm" />
      </button>

      <Modal
        open={open}
        onClose={onClose}
        title={t('Switch station')}
        description={t('Tap where you are working. It applies straight away.')}
        size="md"
        className="modal-context"
        initialFocusRef={formRef}
        returnFocus={() => triggerRef.current}
        dismissible={!submitting}
      >
        {state.status === 'loading' ? <ContextLoading /> : null}
        {state.status === 'error' ? (
          <ContextError title={state.title} message={state.error} onRetry={retry} />
        ) : null}
        {state.status === 'ready' && state.resolution.available.organisations.length === 0 ? (
          <ContextEmpty />
        ) : null}
        {state.status === 'ready' &&
        state.resolution.current &&
        state.resolution.available.organisations.length > 0 ? (
          <ContextForm
            available={state.resolution.available}
            policy={contextRoutePolicy(allStationsPath(pathname))}
            current={state.resolution.current}
            submitting={submitting}
            pendingKey={pendingKey}
            submitError={submitError}
            onSelect={submit}
            formRef={formRef}
          />
        ) : null}
      </Modal>
    </div>
  );
}

function ContextLoading() {
  const t = useT();
  return (
    <div className="context-selector-state" role="status" aria-live="polite">
      <LoadingDots size="md" delay={false} />
      <p className="visually-hidden">{t('Loading authorised work context')}</p>
    </div>
  );
}

function ContextError({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  const t = useT();
  return (
    <div className="context-selector-state" role="alert">
      <h3>{t(title)}</h3>
      <p>{t(message)}</p>
      <Button variant="secondary" onClick={onRetry}>
        {t('Try again')}
      </Button>
    </div>
  );
}

function ContextEmpty() {
  const t = useT();
  return (
    <div className="context-selector-state" role="status">
      <h3>{t('No authorised work areas')}</h3>
      <p>{t('No organisation, legal entity, or station is available for this account.')}</p>
    </div>
  );
}

function ContextForm({
  available,
  policy,
  current,
  submitting,
  pendingKey,
  submitError,
  onSelect,
  formRef,
}: {
  formRef: RefObject<HTMLDivElement | null>;
  available: AvailableContext;
  policy: ContextResolution['route']['policy'];
  current: CurrentContext;
  submitting: boolean;
  pendingKey: string | null;
  submitError: string | null;
  onSelect: (selection: ContextSelection, key: string) => void;
}) {
  const t = useT();
  const [organisationId, setOrganisationId] = useState(current.organisationId);
  const organisation =
    available.organisations.find((candidate) => candidate.id === organisationId) ??
    available.organisations[0];
  if (!organisation) return null;

  const legalEntities = organisation.legalEntities;
  const showEntityHeadings = legalEntities.length > 1;
  const hasStations = legalEntities.some((entity) => entity.stations.length > 0);
  const inCurrentOrganisation = organisation.id === current.organisationId;
  // With the legal entity optional, one "all stations" row covers the organisation;
  // when it is required, "all stations" belongs to each legal entity.
  // People who only hold station-level access have nothing to see across all stations.
  const allPerEntity = policy.allStationsAllowed && policy.legalEntity === 'required';
  const allForOrganisation =
    policy.allStationsAllowed &&
    policy.legalEntity === 'optional' &&
    !legalEntities.every((entity) => entity.stationsOnly);

  return (
    <div className="context-selector-form" ref={formRef} tabIndex={-1}>
      {available.organisations.length > 1 ? (
        <div className="context-selector-orgs" role="group" aria-label={t('Organisation')}>
          {available.organisations.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              className="context-selector-org"
              aria-pressed={candidate.id === organisation.id}
              disabled={submitting}
              onClick={() => setOrganisationId(candidate.id)}
            >
              {candidate.name}
            </button>
          ))}
        </div>
      ) : null}

      {allForOrganisation ? (
        <ul className="context-selector-list">
          <ContextOption
            title={t('All stations')}
            detail={organisation.name}
            selected={inCurrentOrganisation && current.allStations}
            pending={pendingKey === 'all'}
            disabled={submitting}
            onSelect={() => onSelect({ organisationId: organisation.id, allStations: true }, 'all')}
          />
        </ul>
      ) : null}

      {legalEntities.map((entity) => {
        const entityCurrent = inCurrentOrganisation && current.legalEntityId === entity.id;
        return (
          <section key={entity.id} className="context-selector-group">
            {showEntityHeadings ? <h3>{entity.name}</h3> : null}
            <ul className="context-selector-list">
              {allPerEntity && !entity.stationsOnly ? (
                <ContextOption
                  title={t('All stations')}
                  detail={showEntityHeadings ? undefined : entity.name}
                  selected={entityCurrent && current.allStations}
                  pending={pendingKey === `all:${entity.id}`}
                  disabled={submitting}
                  onSelect={() =>
                    onSelect(
                      {
                        organisationId: organisation.id,
                        legalEntityId: entity.id,
                        allStations: true,
                      },
                      `all:${entity.id}`,
                    )
                  }
                />
              ) : null}
              {entity.stations.map((station) => (
                <ContextOption
                  key={station.id}
                  title={station.name}
                  detail={showEntityHeadings ? undefined : entity.name}
                  badge={station.status === 'ONBOARDING' ? t('Setting up') : undefined}
                  selected={inCurrentOrganisation && current.stationId === station.id}
                  pending={pendingKey === station.id}
                  disabled={submitting}
                  onSelect={() =>
                    onSelect(
                      {
                        organisationId: organisation.id,
                        legalEntityId: entity.id,
                        stationId: station.id,
                        allStations: false,
                      },
                      station.id,
                    )
                  }
                />
              ))}
            </ul>
          </section>
        );
      })}

      {!hasStations && policy.station === 'optional' && policy.legalEntity === 'optional' ? (
        <ul className="context-selector-list">
          <ContextOption
            title={organisation.name}
            detail={t('No stations set up yet')}
            selected={inCurrentOrganisation && !current.stationId && !current.allStations}
            pending={pendingKey === 'organisation'}
            disabled={submitting}
            onSelect={() =>
              onSelect({ organisationId: organisation.id, allStations: false }, 'organisation')
            }
          />
        </ul>
      ) : !hasStations ? (
        <p className="context-selector-note">
          {t('No stations are available in this organisation.')}
        </p>
      ) : null}

      {submitting ? <p role="status">{t('Checking your access and switching station…')}</p> : null}
      {submitError ? (
        <p className="context-selector-error" role="alert">
          {t(submitError)}
        </p>
      ) : null}
    </div>
  );
}

function ContextOption({
  title,
  detail,
  badge,
  selected,
  pending,
  disabled,
  onSelect,
}: {
  title: string;
  detail?: string | undefined;
  badge?: string | undefined;
  selected: boolean;
  pending: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const t = useT();
  return (
    <li>
      <button
        type="button"
        className="context-selector-option"
        aria-current={selected || undefined}
        data-selected={selected || undefined}
        disabled={disabled}
        onClick={onSelect}
      >
        <span className="context-selector-option-text">
          <span className="context-selector-option-title">{title}</span>
          {detail ? <span className="context-selector-option-detail">{detail}</span> : null}
          {badge ? <span className="context-selector-option-detail">{badge}</span> : null}
        </span>
        {pending ? (
          <LoadingDots size="sm" />
        ) : selected ? (
          <>
            <Icon name="check" size="sm" className="context-selector-check" />
            <span className="visually-hidden">{t('Current')}</span>
          </>
        ) : null}
      </button>
    </li>
  );
}

function contextDisplay(
  available: AvailableContext | undefined,
  current: CurrentContext | null,
  fallback?: FallbackShellContext,
): string[] {
  if (!available || !current) {
    return fallback
      ? [fallback.organisation, fallback.station, fallback.businessDate, fallback.shift].filter(
          (part): part is string => Boolean(part),
        )
      : ['No work context selected'];
  }
  const organisation = available.organisations.find(
    (candidate) => candidate.id === current.organisationId,
  );
  const legalEntity = current.legalEntityId
    ? organisation?.legalEntities.find((candidate) => candidate.id === current.legalEntityId)
    : undefined;
  const station = current.stationId
    ? legalEntity?.stations.find((candidate) => candidate.id === current.stationId)
    : undefined;
  return [
    organisation?.name ?? 'Organisation',
    ...(legalEntity ? [legalEntity.name] : []),
    current.allStations ? 'All stations' : (station?.name ?? 'No station selected'),
  ];
}
