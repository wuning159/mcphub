import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { GitCommitHorizontal, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { GitHubIcon } from '@/components/icons/GitHubIcon';
import { StatusDot } from '@/components/ui/StatusDot';
import { useGroupData } from '@/hooks/useGroupData';
import { createMockSkillBatchImport } from '@/services/mockSkillBatchImport';
import {
  confirmSkillBatch,
  githubSkillDirectory,
  type SkillBatchPreview,
  type SkillBatchResults,
} from '@/services/skillBatchImport';

const statusLabels = {
  imported: 'skills.imported',
  failed: 'skills.batch.failed',
  invalid: 'skills.batch.invalid',
  conflict: 'skills.batch.conflict',
  skipped: 'skills.batch.skipped',
  unreported: 'skills.batch.unreported',
  pending: 'skills.batch.pending',
};

export default function SkillBatchImportDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: (pending: boolean) => void;
}) {
  const { t } = useTranslation();
  const { groups, loading, error: groupError } = useGroupData();
  const [api] = useState(createMockSkillBatchImport);
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<SkillBatchPreview>();
  const [groupId, setGroupId] = useState('');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState(new Set<string>());
  const [results, setResults] = useState<SkillBatchResults>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, [open]);

  if (!open) return null;
  const close = () =>
    onClose(!!results && [...results.items.values()].some((item) => item?.status === 'pending'));

  const hasCandidates = !!preview?.candidates.length;
  const term = filter.trim().toLowerCase();
  const visible =
    preview?.candidates.filter(({ id, name, path }) =>
      results ? results.items.has(id) : `${name} ${path}`.toLowerCase().includes(term),
    ) ?? [];
  const available = visible.filter((item) => item.status === 'ready').map((item) => item.id);
  const checked = available.filter((id) => selected.has(id)).length;
  const group = groups.find((item) => item.id === groupId);
  const canConfirm = !busy && !loading && !groupError && !!group && selected.size > 0;

  const toggle = (ids: string[], include: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (include) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || hasCandidates) return;
    const source = url.trim();
    if (githubSkillDirectory(source) === null) {
      setError(t('skills.batch.invalidUrl'));
      return;
    }
    setBusy(true);
    setError('');
    setPreview(undefined);
    try {
      setPreview(await api.preview({ url: source }));
    } catch {
      setError(t('skills.batch.inaccessible'));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (ids: string[]) => {
    if (!preview || !canConfirm) return;
    setBusy(true);
    setError('');
    try {
      const next = await confirmSkillBatch(api, preview, groupId, ids, results);
      if (next.items.size) setResults(next);
      else setError(t('skills.requestFailed'));
    } catch {
      setError(t('skills.requestFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="skill-batch-title"
      aria-describedby="skill-batch-demo"
      className={`hub-card fixed inset-0 m-auto max-h-[calc(100%-2rem)] w-[calc(100%-2rem)] overflow-auto p-4 text-[var(--hub-ink)] shadow-xl backdrop:bg-black/50 sm:p-5 ${hasCandidates ? 'max-w-2xl' : 'max-w-lg'}`}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4 text-[13px]">
        <header>
          <h2 id="skill-batch-title" className="hub-h1 flex items-center gap-2" aria-live="polite">
            <GitHubIcon width={22} height={22} className="shrink-0" aria-hidden="true" />
            {t(results ? 'skills.batch.results' : 'skills.batch.title')}
          </h2>
          <p id="skill-batch-demo" className="hub-sub">
            {t('skills.batch.mock')}
          </p>
        </header>
        {!hasCandidates ? (
          <div className="space-y-1.5">
            <label className="block font-medium" htmlFor="skill-batch-url">
              {t('skills.batch.url')}
            </label>
            <input
              id="skill-batch-url"
              aria-describedby="skill-batch-example"
              autoFocus
              className="hub-input w-full"
              type="url"
              placeholder="https://github.com/owner/repo"
              required
              readOnly={busy}
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
                setError('');
                setPreview(undefined);
              }}
            />
            <p
              id="skill-batch-example"
              className="text-xs text-[var(--hub-ink-2)] [overflow-wrap:anywhere]"
            >
              {t('skills.batch.example')}{' '}
              <code dir="ltr">https://github.com/samanhappy/skills</code>
            </p>
            {preview && (
              <p role="status" className="pt-2">
                {t('skills.batch.empty')}
              </p>
            )}
          </div>
        ) : (
          <>
            <div className="hub-bg-2 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2">
              <strong
                dir="ltr"
                className="font-semibold [overflow-wrap:anywhere]"
                title={url.trim()}
              >
                {new URL(url).pathname.split('/').slice(1, 3).join('/')}
              </strong>
              <span
                className="hub-mono flex items-center gap-1 text-xs text-[var(--hub-ink-2)]"
                title={preview.commit}
                dir="ltr"
              >
                <GitCommitHorizontal size={16} aria-hidden="true" />
                SHA {preview.commit.slice(0, 12)}
              </span>
            </div>
            <div className="space-y-1.5">
              <label className="flex flex-wrap items-center gap-2 font-medium">
                {t('skills.batch.group')}
                <select
                  className="hub-input min-w-0 flex-1 basis-44 font-normal"
                  aria-describedby="skill-batch-scope"
                  value={group?.id ?? ''}
                  disabled={busy || !!results || loading || !!groupError || !groups.length}
                  onChange={(event) => setGroupId(event.target.value)}
                >
                  <option value="" disabled>
                    {loading
                      ? t('app.loading')
                      : t(groups.length ? 'skills.batch.chooseGroup' : 'skills.batch.noGroups')}
                  </option>
                  {groups.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <p id="skill-batch-scope" className="text-xs text-[var(--hub-ink-2)]">
                {t('skills.batch.scope')}
              </p>
            </div>
            {groupError && (
              <p role="alert" className="text-[var(--hub-err)]">
                {groupError}
              </p>
            )}
            <div className="hub-border hub-divider overflow-hidden rounded-lg">
              {!results && (
                <div className="space-y-2 px-3 py-2.5">
                  <label className="skill-search block">
                    <Search size={16} aria-hidden="true" />
                    <input
                      type="search"
                      className="hub-input"
                      aria-label={t('skills.batch.filter')}
                      placeholder={t('skills.batch.filter')}
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                    />
                  </label>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-3 font-medium">
                      <input
                        type="checkbox"
                        disabled={busy || !available.length}
                        ref={(input) => {
                          if (input)
                            input.indeterminate = checked > 0 && checked < available.length;
                        }}
                        checked={checked > 0 && checked === available.length}
                        onChange={(event) => toggle(available, event.target.checked)}
                      />
                      {t('skills.batch.selectAll')}
                    </label>
                    <span role="status" className="hub-num text-xs text-[var(--hub-ink-2)]">
                      {t('skills.batch.selected', { count: selected.size })}
                    </span>
                  </div>
                </div>
              )}
              {!visible.length && (
                <p role="status" className="p-3">
                  {t('skills.noResults')}
                </p>
              )}
              <ul
                key={results ? 'results' : 'preview'}
                className="hub-divider max-h-[min(43dvh,24rem)] overflow-y-auto"
                aria-live="polite"
              >
                {visible.map((item) => {
                  const result = results?.items.get(item.id);
                  const status = results ? (result?.status ?? 'unreported') : item.status;
                  const reason = results ? result?.reason : item.reason;
                  return (
                    <li key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <label className="flex min-w-0 flex-1 basis-40 items-start gap-3">
                        {!results && (
                          <input
                            type="checkbox"
                            className="mt-1 shrink-0"
                            disabled={busy || item.status !== 'ready'}
                            checked={selected.has(item.id)}
                            onChange={(event) => toggle([item.id], event.target.checked)}
                          />
                        )}
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          <span className="flex flex-wrap items-center justify-between gap-x-2">
                            <span className="font-medium">{item.name}</span>
                            {status !== 'ready' && (
                              <StatusDot
                                className="max-w-full"
                                kind={
                                  status === 'imported'
                                    ? 'ok'
                                    : status === 'failed' || status === 'invalid'
                                      ? 'err'
                                      : 'warn'
                                }
                                label={t(statusLabels[status])}
                              />
                            )}
                          </span>
                          <span
                            dir="ltr"
                            className="hub-mono block text-xs text-[var(--hub-ink-2)]"
                          >
                            {item.path || '.'}
                          </span>
                          {reason && <span className="block text-xs">{reason}</span>}
                        </span>
                      </label>
                      {status === 'failed' && (
                        <button
                          type="button"
                          className="hub-btn sm"
                          disabled={!canConfirm}
                          onClick={() => void confirm([item.id])}
                        >
                          {t('skills.batch.retry')}
                          <span className="sr-only"> {item.name}</span>
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-[13px] text-[var(--hub-err)]">
            {error}
          </p>
        )}
        <footer className="flex flex-wrap justify-end gap-2">
          {hasCandidates && !results && (
            <button
              type="button"
              className="hub-btn ghost mr-auto"
              disabled={busy}
              onClick={() => {
                setPreview(undefined);
                setFilter('');
                setSelected(new Set());
                setGroupId('');
                setError('');
              }}
            >
              {t('common.back')}
            </button>
          )}
          <button type="button" className="hub-btn" disabled={busy} onClick={close}>
            {t(results ? 'common.close' : 'common.cancel')}
          </button>
          {!hasCandidates && (
            <button type="submit" className="hub-btn primary" disabled={busy || !url.trim()}>
              {busy ? t('app.loading') : t('skills.batch.preview')}
            </button>
          )}
          {hasCandidates && !results && (
            <button
              type="button"
              className="hub-btn primary"
              disabled={!canConfirm}
              onClick={() => void confirm([...selected])}
            >
              {busy ? t('common.submitting') : t('skills.batch.confirm', { count: selected.size })}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );
}
