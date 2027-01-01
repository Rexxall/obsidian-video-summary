import assert from 'node:assert/strict';
import test from 'node:test';

import { siteAddress } from '../src/core/SiteSignIn';

test('a typed site becomes the address of its front page', () => {
  assert.equal(siteAddress(' x.com '), 'https://x.com/');
  assert.equal(siteAddress('https://www.zhihu.com/people/a?b=1'), 'https://www.zhihu.com/');
  assert.equal(siteAddress('http://localhost:3000/a'), 'http://localhost:3000/');
});

test('what is not a web address is refused', () => {
  for (const typed of ['', '  ', 'javascript:alert(1)', 'two words', 'https://me:pw@x.com'])
    assert.equal(siteAddress(typed), null, typed);
});
