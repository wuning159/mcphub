import {
  githubSkillDirectory,
  type SkillBatchApi,
  type SkillBatchResult,
} from './skillBatchImport.js';

const commit = '7a1f95a3bf4463ec8b502d4eb8eeac45c1d789f2';
const previewDelayMs = 350;
const roots = [
  { id: 'ship', name: 'ship', status: 'ready' },
  {
    id: 'review',
    name: 'review-pr',
    status: 'ready',
    path: 'platform/developer-experience/continuous-integration/pull-requests/review-pr',
  },
  { id: 'triage', name: 'triage', status: 'conflict' },
  { id: 'broken', name: 'broken-skill', status: 'invalid' },
  { id: 'plan', name: 'test-plan', status: 'ready' },
  { id: 'docs', name: 'write-docs', status: 'ready' },
] as const;

// One disposable fixture per dialog. No GitHub requests or changes to the installed catalog.
export function createMockSkillBatchImport(): SkillBatchApi {
  let previewNumber = 0;
  let reviewFailed = false;
  let source = '';
  return {
    async preview({ url }) {
      const directory = githubSkillDirectory(url);
      if (directory === null) throw new Error('Invalid repository URL');
      await new Promise((resolve) => setTimeout(resolve, previewDelayMs));
      source = url.replace(/\/$/, '');
      if (source === 'https://github.com/example/inaccessible') throw new Error('Not found');
      const samples = source === 'https://github.com/example/empty' ? [] : roots;
      reviewFailed = false;
      return {
        previewId: String(++previewNumber),
        commit,
        candidates: samples.map((root) => ({
          ...root,
          path: [directory || 'skills/engineering', 'path' in root ? root.path : root.name].join(
            '/',
          ),
        })),
      };
    },
    async confirm(input) {
      if (
        !previewNumber ||
        input.previewId !== String(previewNumber) ||
        input.commit !== commit ||
        !input.groupId
      ) {
        throw new Error('Invalid import confirmation');
      }
      const retry = reviewFailed && input.candidateIds.includes('review');
      const results = input.candidateIds.map<SkillBatchResult>((candidateId) => {
        // A transient failure and a name conflict discovered after preview.
        if (candidateId === 'review' && !reviewFailed) {
          reviewFailed = true;
          return { candidateId, status: 'failed', reason: 'HTTP 503' };
        }
        if (candidateId === 'plan') {
          return { candidateId, status: 'skipped', reason: '“test-plan” already exists.' };
        }
        return { candidateId, status: 'imported' };
      });
      if (source === 'https://github.com/example/lost-confirm') {
        throw new TypeError('Connection lost after confirmation');
      }
      if (source === 'https://github.com/example/lost-retry' && retry) {
        throw new DOMException('Response timed out after retry', 'TimeoutError');
      }
      return { results };
    },
  };
}
