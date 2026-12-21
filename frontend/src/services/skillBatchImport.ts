export interface SkillBatchPreview {
  previewId: string;
  commit: string;
  candidates: {
    id: string;
    name: string;
    path: string;
    status: 'ready' | 'invalid' | 'conflict';
    reason?: string;
  }[];
}

export interface SkillBatchResult {
  candidateId: string;
  status: 'imported' | 'skipped' | 'failed';
  reason?: string;
}

interface SkillBatchPin {
  previewId: string;
  commit: string;
  groupId: string;
}

interface SkillBatchSubmission extends SkillBatchPin {
  candidateIds: string[];
}

// POST /api/skills/import/repository/{preview,confirm} data payloads.
// The server publishes to one group only and skips conflicts. Neither policy is configurable.
export interface SkillBatchApi {
  preview(input: { url: string }): Promise<SkillBatchPreview>;
  confirm(input: SkillBatchSubmission): Promise<{ results: SkillBatchResult[] }>;
}

const githubSource = /^https:\/\/github\.com\/[a-z0-9-]+\/([\w.-]+)(?:\/tree\/(.+?))?\/?$/i;
const commitSha = /^[a-f0-9]{40}$/i;

// Return the repository-relative directory (empty for the root) without resolving the ref.
export function githubSkillDirectory(url: string): string | null {
  const match = githubSource.exec(url);
  if (!match || /[\s?#\\]/.test(url)) return null;
  const [, repo, subtree] = match;
  if (repo === '.' || repo === '..') return null;
  if (!subtree) return '';
  try {
    const [ref, ...directory] = subtree.split('/').map(decodeURIComponent);
    if (!directory.length) return null;
    // Only refs may contain an encoded slash. Validate each part before joining.
    const segments = [...ref.split('/'), ...directory];
    if (segments.some((part) => !part || part === '.' || part === '..' || /[/\\\0]/.test(part))) {
      return null;
    }
    return directory.join('/');
  } catch {
    return null;
  }
}

interface PendingResult {
  status: 'pending';
  submission: SkillBatchSubmission;
  reason?: never;
}

export interface SkillBatchResults extends SkillBatchPin {
  items: Map<string, SkillBatchResult | PendingResult | undefined>;
}

export async function confirmSkillBatch(
  api: SkillBatchApi,
  preview: SkillBatchPreview,
  groupId: string,
  selected: string[],
  previous?: SkillBatchResults,
): Promise<SkillBatchResults> {
  const { previewId, commit, candidates } = preview;
  if (
    previous &&
    (previous.previewId !== previewId || previous.commit !== commit || previous.groupId !== groupId)
  ) {
    throw new Error('Retry must use the original preview, commit and group');
  }
  const next = { previewId, commit, groupId, items: new Map(previous?.items) };
  if (!groupId.trim() || !previewId.trim() || !commitSha.test(commit)) return next;

  const requested = new Set(selected);
  const candidateIds = candidates
    .filter(
      ({ id, status }) =>
        status === 'ready' &&
        requested.has(id) &&
        (!previous || previous.items.get(id)?.status === 'failed'),
    )
    .map(({ id }) => id);
  if (!candidateIds.length) return next;

  const submission = { previewId, commit, groupId, candidateIds };
  let results: SkillBatchResult[];
  try {
    ({ results } = await api.confirm(submission));
  } catch {
    // The server may have committed. Keep this attempt until it can be reconciled safely.
    const pending: PendingResult = { status: 'pending', submission };
    for (const candidateId of candidateIds) next.items.set(candidateId, pending);
    return next;
  }
  const byId = new Map(results.map((result) => [result.candidateId, result]));
  for (const candidateId of candidateIds) {
    next.items.set(candidateId, byId.get(candidateId));
  }
  return next;
}
