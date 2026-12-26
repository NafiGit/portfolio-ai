import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import handler from '../api/posts.js';

function article(slug, views, day = 1) {
  return {slug, title: 'Post ' + slug, views, published: true, createdAt: new Date(Date.UTC(2026, 11, day)).toISOString()};
}

async function request(t, feed) {
  const fetch = t.mock.method(globalThis, 'fetch', feed);
  const response = {
    setHeader(name, value) { this[name] = value; },
    status(n) { this.code = n; return this; },
    json(body) { this.body = body; },
  };
  await handler({}, response);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://blogllm.com/api/feed');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(response.code, 200);
  return response;
}

test('rank published articles numerically and keep recent links unique and chronological', async t => {
  const feed = [
    article('second', 76), article('first', 107), article('third', 44),
    article('fourth', 21), article('first', 10),
    ...Array.from({length: 10}, (_, i) => article('recent-' + i, 3, i+1)),
    {...article('draft', 900), published: false}, article('bad-url/../../', 500),
    article('https://example.com/post', 900), article('bad-count', '900'),
    article('mistral-vibe-harness-nano-31-to-42-no-new-weights', 900, 24),
    {...article('blank', 999), title: '   '}, null,
  ];
  const response = await request(t, async () => Response.json(feed));
  const {mostViewed, posts} = response.body;
  assert.match(response['Cache-Control'], /public, s-maxage=900, stale-while-revalidate=/);
  assert.deepEqual(mostViewed.map(p => p.title), ['Post first', 'Post second', 'Post third', 'Post fourth']);
  assert.deepEqual(posts.map(p => p.title), [9,8,7,6,5,4,3,2].map(i => 'Post recent-' + i));
  for (const item of [...mostViewed, ...posts]) {
    assert.deepEqual(Object.keys(item).sort(), ['date', 'title', 'url']);
    assert.match(item.url, /^https:\/\/blogllm\.com\/p\/[a-zA-Z0-9-]+$/);
  }
});

test('do not cache incomplete rankings', async t => {
  const response = await request(t, async () => Response.json([article('one', 1)]));
  assert.equal(response['Cache-Control'], 'no-store');
});

for (const [name, feed] of [
  ['offline', async () => { throw new Error('offline'); }],
  ['upstream error', async () => new Response('', {status: 503})],
  ['invalid JSON', async () => new Response('not JSON')],
  ['unexpected schema', async () => Response.json({unavailable: true})],
]) {
  test(name + ' keeps the static ranking and prevents caching', async t => {
    const response = await request(t, feed);
    assert.equal(response['Cache-Control'], 'no-store');
    assert.deepEqual(response.body, {mostViewed: [], posts: []});
  });
}

test('writing page includes four distinct, directly linked articles before scripts run', () => {
  const html = readFileSync(new URL('../blog.html', import.meta.url), 'utf8');
  const ranked = html.split('id="most-viewed"')[1].split('</section>')[0];
  const links = [...ranked.matchAll(/href="(https:\/\/blogllm\.com\/p\/[a-zA-Z0-9-]+)"/g)];
  assert.equal(links.length, 4);
  assert.equal(new Set(links.map(m => m[1])).size, 4);
});
