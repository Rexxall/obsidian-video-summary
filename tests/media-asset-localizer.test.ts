import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { MediaAssetLocalizer, mediaAssetRoot } from '../src/core/MediaAssetLocalizer';

void test('media asset roots stay Vault-relative and reject traversal-shaped settings', () => {
  assert.equal(mediaAssetRoot('Video Notes'), 'Video Notes/_video-summary-assets');
  assert.equal(mediaAssetRoot(''), '_video-summary-assets');
  assert.equal(mediaAssetRoot('../outside'), '_video-summary-assets');
});

void test('pre-existing Vault paths must exist inside the managed asset root', async () => {
  const adapter = {
    exists: async (path: string) => path === '_video-summary-assets/artifact-existing/frame.jpg',
  };
  const localizer = new MediaAssetLocalizer(adapter, '_video-summary-assets');
  const localized = await localizer.localizeResult(
    {
      visual_evidence: [
        {
          id: 'outside',
          start: 1,
          description: 'Outside path',
          keyframe: { id: 'outside-frame', path: 'Private/secret.jpg' },
        },
        {
          id: 'missing',
          start: 2,
          description: 'Missing path',
          keyframe: {
            id: 'missing-frame',
            path: '_video-summary-assets/artifact-existing/missing.jpg',
          },
        },
        {
          id: 'existing',
          start: 3,
          description: 'Existing path',
          keyframe: {
            id: 'existing-frame',
            path: '_video-summary-assets/artifact-existing/frame.jpg',
          },
        },
      ],
    },
    'artifact-existing',
  );

  assert.equal(localized.result.visual_evidence?.[0].keyframe?.path, undefined);
  assert.equal(localized.result.visual_evidence?.[1].keyframe?.path, undefined);
  assert.equal(
    localized.result.visual_evidence?.[2].keyframe?.path,
    '_video-summary-assets/artifact-existing/frame.jpg',
  );
  assert.ok(localized.warnings.some((warning) => warning.includes('outside_managed_root')));
  assert.ok(localized.warnings.some((warning) => warning.includes('path_missing')));
});
