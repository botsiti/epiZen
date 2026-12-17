import { useCallback, useEffect, useState } from 'react';
import { useEscape } from '../components/calendar/useEscape';
import { QuickEntryComposer } from '../components/capture/QuickEntryComposer';
import { createEmptyQuickEntryDraft, type QuickEntryDraftState } from '../components/capture/quickEntryDraft';
import {
  captureAckPending,
  captureDiscardBatch,
  captureListPending,
  capturePickFiles,
  captureStageFile,
  hideQuickEntry,
  onCapturePending,
  onQuickEntryFiles,
  onQuickEntryShown,
  onQuickEntryState,
  quickEntryState,
  quickEntrySubmit,
  type PendingInboxBatch,
  type QuickEntryPublishedState,
  type StagedFileToken,
} from '../lib/api';
import { parseDate, today as currentDay } from '../lib/dates';

function isPublishedState(value: unknown): value is QuickEntryPublishedState {
  return typeof value === 'object' && value !== null && 'files' in value;
}

function batchToDraft(batch: PendingInboxBatch, todayDate: Date): QuickEntryDraftState {
  const base = createEmptyQuickEntryDraft(todayDate);
  return {
    ...base,
    batchId: batch.files[0]?.batchId ?? batch.id,
    text: batch.text ?? '',
    url: batch.url ?? '',
    urlTitle: batch.urlTitle ?? '',
    files: batch.files.map((token) => ({
      id: token.id,
      name: token.originalName,
      size: token.size,
      staged: token,
    })),
  };
}

export function CaptureApp() {
  const [published, setPublished] = useState<QuickEntryPublishedState>();
  const [draft, setDraft] = useState<QuickEntryDraftState>(() => createEmptyQuickEntryDraft(currentDay()));
  const [pendingInboxId, setPendingInboxId] = useState<string>();
  const [pendingSource, setPendingSource] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const todayDate = (published?.todayIso ? parseDate(published.todayIso, 'YYYY-MM-DD') : undefined) ?? currentDay();

  const applyPendingBatch = useCallback((batch: PendingInboxBatch) => {
    setPendingInboxId(batch.id);
    setPendingSource(batch.source);
    setError(undefined);
    setDraft(batchToDraft(batch, currentDay()));
  }, []);

  const loadLatest = useCallback(() => {
    void quickEntryState().then((value) => {
      if (isPublishedState(value)) setPublished(value);
    }, () => undefined);
    void captureListPending().then((batches) => {
      if (batches[0]) applyPendingBatch(batches[0]);
    }, () => undefined);
  }, [applyPendingBatch]);

  useEffect(() => {
    let active = true;
    const unlisteners = [
      onQuickEntryState((value) => {
        if (active && isPublishedState(value)) setPublished(value);
      }),
      onQuickEntryShown(() => {
        if (active) loadLatest();
      }),
      onCapturePending((batch) => {
        if (active) applyPendingBatch(batch);
      }),
      onQuickEntryFiles((payload) => {
        if (!active) return;
        if (Array.isArray(payload)) {
          const tokens = payload as StagedFileToken[];
          setDraft((prev) => ({
            ...prev,
            batchId: tokens[0]?.batchId ?? prev.batchId,
            files: [
              ...prev.files,
              ...tokens.map((token) => ({
                id: token.id,
                name: token.originalName,
                size: token.size,
                staged: token,
              })),
            ],
          }));
        } else if (payload && typeof payload === 'object' && 'error' in payload) {
          setError(String(payload.error));
        }
      }),
    ];
    loadLatest();
    return () => {
      active = false;
      for (const promise of unlisteners) void promise.then((unlisten) => unlisten(), () => undefined);
    };
  }, [applyPendingBatch, loadLatest]);

  const dismiss = useCallback(() => {
    void hideQuickEntry(true);
  }, []);

  useEscape(dismiss);

  const pickFiles = async () => {
    setError(undefined);
    try {
      const tokens = await capturePickFiles(draft.batchId);
      if (!tokens.length) return;
      setDraft((prev) => ({
        ...prev,
        files: [
          ...prev.files,
          ...tokens.map((token) => ({
            id: token.id,
            name: token.originalName,
            size: token.size,
            staged: token,
          })),
        ],
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const dropFiles = async (dropped: File[]) => {
    setError(undefined);
    const added: QuickEntryDraftState['files'] = [];
    for (const file of dropped) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const token = await captureStageFile(draft.batchId, file.name, bytes);
        added.push({ id: token.id, name: token.originalName, size: token.size, staged: token });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
    if (added.length) {
      setDraft((prev) => ({ ...prev, files: [...prev.files, ...added] }));
    }
  };

  const submit = async () => {
    if (busy) return;
    if (!published?.vaultRoot) {
      setError('Open a vault in Epizen first. Your draft is preserved.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const stagedFiles = draft.files
        .map((item) => item.staged)
        .filter((token): token is StagedFileToken => Boolean(token));
      await quickEntrySubmit({
        requestId: draft.requestId,
        batchId: draft.batchId,
        text: draft.text,
        url: draft.url,
        urlTitle: draft.urlTitle,
        mentions: draft.mentions,
        destination: draft.destination,
        files: stagedFiles,
        pendingInboxId,
      });
      if (pendingInboxId) {
        await captureAckPending(pendingInboxId).catch(() => undefined);
      }
      setPendingInboxId(undefined);
      setPendingSource(undefined);
      setDraft(createEmptyQuickEntryDraft(todayDate));
      await hideQuickEntry(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const clearDraft = () => {
    void captureDiscardBatch(draft.batchId).catch(() => undefined);
    if (pendingInboxId) {
      void captureAckPending(pendingInboxId).catch(() => undefined);
    }
    setPendingInboxId(undefined);
    setPendingSource(undefined);
    setError(undefined);
    setDraft(createEmptyQuickEntryDraft(todayDate));
  };

  return (
    <main className="capture-shell" data-testid="capture-window">
      <header className="capture-shell-head">
        <h1 className="capture-shell-title">Quick Entry</h1>
        {pendingSource && (
          <span className="capture-shell-badge" data-testid="capture-source-badge">
            {pendingSource === 'deep-link' ? 'Review link' : 'From Services'}
          </span>
        )}
      </header>
      <QuickEntryComposer
        draft={draft}
        onChange={setDraft}
        onSubmit={submit}
        onDismiss={dismiss}
        onClear={clearDraft}
        onPickFiles={() => void pickFiles()}
        onDropFiles={(dropped) => void dropFiles(dropped)}
        vaultName={published?.vaultName}
        files={published?.files ?? []}
        vaultTags={published?.vaultTags ?? []}
        today={todayDate}
        busy={busy}
        error={error}
      />
    </main>
  );
}
