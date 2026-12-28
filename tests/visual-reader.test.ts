import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  frameStem,
  candidateName,
  framesPrompt,
  parseClock,
  parseFrameChoices,
  parseMoments,
  renderVisualSection,
  sectionImages,
  upsertVisualSection,
  wantsVisual,
  visualSettingState,
  wantsVisualBefore,
} from '../src/core/VisualSection';

void test('clock strings and seconds both read', () => {
  assert.equal(parseClock('5:58'), 358);
  assert.equal(parseClock('05:58'), 358);
  assert.equal(parseClock('1:02:03'), 3723);
  assert.equal(parseClock(12.5), 12.5);
  assert.equal(parseClock('soon'), null);
  assert.equal(parseClock('1:2:3:4'), null);
});

void test('the screen is read before writing when the type is known up front', () => {
  assert.equal(wantsVisualBefore('always', 'auto'), true);
  assert.equal(wantsVisualBefore('lessons', 'tutorial'), true);
  // Automatic typing: the type is known only after writing, so the lessons mode reads then.
  assert.equal(wantsVisualBefore('lessons', 'auto'), false);
  assert.equal(wantsVisualBefore('off', 'tutorial'), false);
});

void test('only tutorials and courses are read in the lessons mode', () => {
  assert.equal(wantsVisual('lessons', 'tutorial'), true);
  assert.equal(wantsVisual('lessons', 'course'), true);
  assert.equal(wantsVisual('lessons', 'interview'), false);
  assert.equal(wantsVisual('always', 'interview'), true);
  assert.equal(wantsVisual('off', 'tutorial'), false);
});

void test('moments come out of a fenced reply, sorted, without near duplicates', () => {
  const reply = [
    'Here you go:',
    '```json',
    JSON.stringify({
      moments: [
        { t: '06:10', title: '插件列表', what: '社区插件五个', exact: true },
        { t: '00:22', title: '字体', what: '回退顺序', exact: false },
        { t: '06:11', title: '重复', what: '同一屏', exact: true },
        { t: 'later', title: '坏的', what: '' },
        { t: '99:00', title: '超出时长', what: '' },
      ],
    }),
    '```',
  ].join('\n');
  const moments = parseMoments(reply, 708);
  assert.deepEqual(
    (moments ?? []).map((moment) => [moment.seconds, moment.title, moment.exact]),
    [
      [22, '字体', false],
      [370, '插件列表', true],
    ],
  );
  assert.equal(parseMoments('no json at all'), null);
  assert.deepEqual(parseMoments('{"moments":[]}'), []);
});

void test('the picked candidate frame is kept per moment, and unmatched moments drop out', () => {
  const choices = parseFrameChoices(
    JSON.stringify({
      moments: [
        { n: 1, file: 'm01_c.jpg', title: '插件', what: '核心插件', text: 'Canvas\nSync' },
        { n: 2, file: '', title: '', what: '', text: '' },
        { n: 3, file: '../etc/passwd', text: 'x' },
      ],
    }),
  );
  assert.deepEqual([...choices.keys()], [1]);
  assert.equal(choices.get(1)?.text, 'Canvas\nSync');
  assert.equal(candidateName(0, 2), 'm01_c.jpg');
  const prompt = framesPrompt(
    [{ title: '插件', what: '列表', files: ['m01_a.jpg', 'm01_b.jpg'] }],
    'zh',
  );
  assert.match(prompt, /Candidates: m01_a\.jpg, m01_b\.jpg/);
  assert.match(prompt, /Simplified Chinese/);
  assert.match(prompt, /do not list its words or describe the layout/);
});

void test('the section links each moment to its second and fences code safely', () => {
  const section = renderVisualSection(
    [
      {
        seconds: 370,
        title: '插件列表',
        what: '社区插件。',
        exact: true,
        image: '附件/a-画面-610.jpg',
        text: 'Chord…\n```bash\nls\n```',
      },
      { seconds: 22, title: '无图', what: '', exact: false, text: '' },
    ],
    'https://www.youtube.com/watch?v=abc',
    'agy (gemini-4-neon-medium)',
  );
  assert.match(
    section,
    /### \[6:10\]\(https:\/\/www\.youtube\.com\/watch\?v=abc&t=370s\) 插件列表/,
  );
  assert.match(section, /!\[\[a-画面-610\.jpg\]\]/);
  assert.match(section, /````text\nChord…\n```bash\nls\n```\n````/);
  assert.doesNotMatch(section, /!\[\[undefined/);
});

void test('a second run replaces the section instead of adding another', () => {
  const first = upsertVisualSection(
    '# note\n\nbody\n',
    '<!-- video-summary-visual:start -->\nA\n<!-- video-summary-visual:end -->',
  );
  assert.equal(
    first,
    '# note\n\nbody\n\n<!-- video-summary-visual:start -->\nA\n<!-- video-summary-visual:end -->\n',
  );
  const second = upsertVisualSection(
    first,
    '<!-- video-summary-visual:start -->\nB\n<!-- video-summary-visual:end -->',
  );
  assert.equal(second.match(/visual:start/g)?.length, 1);
  assert.match(second, /\nB\n/);
  assert.doesNotMatch(second, /\nA\n/);
});

void test('the section goes before the folded transcript and moves there on a rerun', () => {
  const note =
    '# n\n\nsummary\n\n<!-- video-summary-transcript:start -->\nT\n<!-- video-summary-transcript:end -->\n';
  const section = '<!-- video-summary-visual:start -->\nV\n\n<!-- video-summary-visual:end -->';
  const placed = upsertVisualSection(note, section);
  assert.ok(placed.indexOf('visual:start') < placed.indexOf('transcript:start'));
  const old = `${note}\n${section}\n`;
  const moved = upsertVisualSection(old, section.replace('V', 'W'));
  assert.equal(moved.match(/visual:start/g)?.length, 1);
  assert.ok(moved.indexOf('visual:start') < moved.indexOf('transcript:start'));
  assert.match(moved, /\nW\n/);
});

void test('the frames of the current section are listed for clean-up on a rerun', () => {
  const note =
    'x ![[keep.jpg]]\n<!-- video-summary-visual:start -->\n![[a-画面-1219.jpg]]\n![[b.jpg|300]]\n<!-- video-summary-visual:end -->';
  assert.deepEqual(sectionImages(note), ['a-画面-1219.jpg', 'b.jpg']);
  assert.deepEqual(sectionImages('no section ![[c.jpg]]'), []);
});

void test('frame names drop characters a file name or wikilink cannot hold', () => {
  assert.equal(frameStem('a/b: c#d [e] | f'), 'a b c d e f');
  assert.equal(frameStem('   '), 'video');
});

void test('the screen-reading choice shows only where it can run, or once it is on', () => {
  assert.equal(visualSettingState('off', null), 'show');
  assert.equal(visualSettingState('always', null), 'show');
  assert.equal(visualSettingState('off', 'agy'), 'hide');
  assert.equal(visualSettingState('lessons', 'agy'), 'warn');
  // Still checking: nothing is shown yet for someone who never turned it on.
  assert.equal(visualSettingState('off', undefined), 'hide');
});
