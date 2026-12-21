import {
  confirmSkillBatch,
  githubSkillDirectory,
  type SkillBatchApi,
  type SkillBatchPreview,
} from '../../frontend/src/services/skillBatchImport.js';
import { createMockSkillBatchImport } from '../../frontend/src/services/mockSkillBatchImport.js';

const repo = 'https://github.com/example/skills';
const original = 'a'.repeat(40);
const moved = 'b'.repeat(40);

test('accepts GitHub repositories and subtrees only', () => {
  expect(githubSkillDirectory(repo)).toBe('');
  expect(githubSkillDirectory(repo + '/tree/main/team/docs/')).toBe('team/docs');
  expect(githubSkillDirectory(repo + '/tree/feature%2Fx/team%20docs')).toBe('team docs');
  for (const url of [
    'https://github.com.example.org/me/skills',
    'https://token@github.com/me/skills',
    'http://github.com/me/skills',
    'https://skills.sh/me/skills',
    repo + '/blob/main/SKILL.md',
    repo + '/archive/main.zip',
    repo + '/tree/main/../outside',
    repo + '/tree/main/%2e%2e',
    repo + '/tree/main/team%2Fdocs',
    repo + '/tree/feature%2F..%2Fx/docs',
    repo + '/tree/main/%zz',
    repo + '?token=secret',
  ]) {
    expect(githubSkillDirectory(url)).toBeNull();
  }
});

test('previews locally without confirming, and rejects stale or altered pins', async () => {
  const api = createMockSkillBatchImport();
  const confirm = jest.spyOn(api, 'confirm');
  const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
  try {
    const first = await api.preview({ url: repo });
    const second = await api.preview({ url: repo + '/tree/main/team' });
    expect(fetch).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(second.candidates.every(({ path }) => path.startsWith('team/'))).toBe(true);
    const selection = { candidateIds: [second.candidates[0].id], groupId: 'group-id' };
    await expect(
      api.confirm({ ...selection, previewId: first.previewId, commit: first.commit }),
    ).rejects.toThrow();
    await expect(
      api.confirm({ ...selection, previewId: second.previewId, commit: moved }),
    ).rejects.toThrow();
  } finally {
    fetch.mockRestore();
  }
});

test('distinguishes an inaccessible source from an empty scan and shows nested examples', async () => {
  const api = createMockSkillBatchImport();
  await expect(api.preview({ url: 'https://github.com/example/inaccessible' })).rejects.toThrow();
  const empty = await api.preview({ url: 'https://github.com/example/empty' });
  expect(empty.candidates).toEqual([]);
  const { candidates } = await api.preview({ url: 'https://github.com/samanhappy/skills' });
  expect(candidates.some(({ path }) => path.length > 70)).toBe(true);
  expect(candidates.map(({ status }) => status)).toEqual(
    expect.arrayContaining(['ready', 'conflict', 'invalid']),
  );
});

test('pins the preview across a ref move and retries only the requested failure', async () => {
  let head = original;
  const confirm = jest
    .fn()
    .mockResolvedValueOnce({
      results: [
        { candidateId: 'c', status: 'skipped' },
        { candidateId: 'a', status: 'imported' },
        { candidateId: 'b', status: 'failed', reason: 'Timeout' },
        { candidateId: 'd', status: 'failed' },
      ],
    })
    .mockResolvedValueOnce({ results: [{ candidateId: 'b', status: 'imported' }] });
  const api: SkillBatchApi = {
    preview: async () => ({
      previewId: 'preview-1',
      commit: head,
      candidates: [
        ...['a', 'b', 'c', 'd', 'unchecked'].map((id) => ({
          id,
          name: id,
          path: id,
          status: 'ready' as const,
        })),
        { id: 'bad', name: 'broken', path: 'bad', status: 'invalid' },
        { id: 'taken', name: 'existing', path: 'taken', status: 'conflict' },
      ],
    }),
    confirm,
  };
  const preview = await api.preview({ url: repo + '/tree/main/team' });
  head = moved;
  const selected = ['a', 'b', 'b', 'c', 'd', 'bad', 'taken', 'unknown'];
  const results = await confirmSkillBatch(api, preview, 'group-id', selected);
  const pinned = { previewId: 'preview-1', commit: original, groupId: 'group-id' };
  expect(confirm).toHaveBeenNthCalledWith(1, { ...pinned, candidateIds: ['a', 'b', 'c', 'd'] });
  expect(results.items.get('b')?.reason).toBe('Timeout');

  for (const [source, group] of [
    [preview, 'another-group'],
    [{ ...preview, previewId: 'preview-2' }, 'group-id'],
    [{ ...preview, commit: moved }, 'group-id'],
  ] as const) {
    await expect(confirmSkillBatch(api, source, group, ['b'], results)).rejects.toThrow();
  }
  expect(confirm).toHaveBeenCalledTimes(1);

  const retried = await confirmSkillBatch(api, preview, 'group-id', ['b'], results);
  expect(confirm).toHaveBeenNthCalledWith(2, { ...pinned, candidateIds: ['b'] });
  expect(retried.items.get('a')?.status).toBe('imported');
  expect(retried.items.get('b')?.status).toBe('imported');
  expect(retried.items.get('c')?.status).toBe('skipped');
  expect(retried.items.get('d')?.status).toBe('failed');
  await confirmSkillBatch(api, preview, 'group-id', ['a', 'b', 'c', 'unchecked'], retried);
  expect(confirm).toHaveBeenCalledTimes(2);
});

test('never confirms without a target group, a valid pin and a selection', async () => {
  const api = { preview: jest.fn(), confirm: jest.fn() };
  const preview: SkillBatchPreview = {
    previewId: 'preview-1',
    commit: original,
    candidates: [{ id: 'a', name: 'one', path: 'one', status: 'ready' }],
  };
  await confirmSkillBatch(api, preview, '', ['a']);
  await confirmSkillBatch(api, { ...preview, commit: 'main' }, 'group-id', ['a']);
  await confirmSkillBatch(api, { ...preview, previewId: '' }, 'group-id', ['a']);
  await confirmSkillBatch(api, preview, 'group-id', []);
  expect(api.confirm).not.toHaveBeenCalled();
});

test('an omitted result is not a reported failure and cannot be retried', async () => {
  const api = {
    preview: jest.fn(),
    confirm: jest.fn().mockResolvedValue({ results: [{ candidateId: 'a', status: 'imported' }] }),
  };
  const preview: SkillBatchPreview = {
    previewId: 'preview-1',
    commit: original,
    candidates: [
      { id: 'a', name: 'first', path: 'first', status: 'ready' },
      { id: 'b', name: 'second', path: 'second', status: 'ready' },
    ],
  };
  const confirmed = await confirmSkillBatch(api, preview, 'group-id', ['a', 'b']);
  expect(confirmed.items.get('a')?.status).toBe('imported');
  expect(confirmed.items.has('b')).toBe(true);
  await confirmSkillBatch(api, preview, 'group-id', ['b'], confirmed);
  expect(api.confirm).toHaveBeenCalledTimes(1);
});

const pin = { previewId: 'preview-1', commit: original, groupId: 'group-id' };
const batch: SkillBatchPreview = {
  previewId: pin.previewId,
  commit: pin.commit,
  candidates: ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id, path: id, status: 'ready' })),
};

test('a lost response after the first write locks the submitted selection and group', async () => {
  const writes: string[] = [];
  const confirm = jest.fn(async ({ candidateIds }: { candidateIds: string[] }) => {
    writes.push(...candidateIds);
    throw new TypeError('Network disconnected');
  });
  const api = { preview: jest.fn(), confirm };
  const pending = await confirmSkillBatch(api, batch, pin.groupId, ['a', 'b', 'unknown']);
  const submission = { ...pin, candidateIds: ['a', 'b'] };
  expect(confirm).toHaveBeenCalledWith(submission);
  expect([...pending.items.keys()]).toEqual(submission.candidateIds);
  for (const item of pending.items.values()) {
    expect(item).toMatchObject({ status: 'pending', submission });
  }
  await expect(confirmSkillBatch(api, batch, 'other', ['a'], pending)).rejects.toThrow();
  await confirmSkillBatch(api, batch, pin.groupId, ['a', 'b', 'c'], pending);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(writes).toEqual(['a', 'b']);
});

test('a timeout after a retry write replaces only that failure with a pending result', async () => {
  const writes: string[] = [];
  const confirm = jest
    .fn()
    .mockResolvedValueOnce({
      results: [
        { candidateId: 'a', status: 'imported' },
        { candidateId: 'b', status: 'failed', reason: 'HTTP 503' },
        { candidateId: 'c', status: 'skipped', reason: 'Conflict' },
        { candidateId: 'd', status: 'failed' },
      ],
    })
    .mockImplementation(async ({ candidateIds }) => {
      writes.push(...candidateIds);
      throw new DOMException('Response timed out', 'TimeoutError');
    });
  const api = { preview: jest.fn(), confirm };
  const first = await confirmSkillBatch(api, batch, pin.groupId, ['a', 'b', 'c', 'd']);
  const pending = await confirmSkillBatch(api, batch, pin.groupId, ['a', 'b', 'c'], first);
  const submission = { ...pin, candidateIds: ['b'] };
  expect(confirm).toHaveBeenNthCalledWith(2, submission);
  expect(pending.items.get('b')).toMatchObject({ status: 'pending', submission });
  for (const id of ['a', 'c', 'd']) expect(pending.items.get(id)).toEqual(first.items.get(id));
  await confirmSkillBatch(api, batch, pin.groupId, ['b'], pending);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(writes).toEqual(['b']);
});
