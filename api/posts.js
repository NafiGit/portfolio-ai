// BlogLLM's public article feed includes views as well as publication dates.
const feed = 'https://blogllm.com/api/feed';
const omitted = new Set([
  'text-to-sql-schema-one-line-per-table',
  'kimi-k32-flash-cache-hits-50x-cheaper',
  'mistral-vibe-harness-nano-31-to-42-no-new-weights',
]);

function selectPosts(items) {
  const published = items.filter(item =>
    item?.published === true &&
    typeof item.slug === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(item.slug) &&
    !omitted.has(item.slug) && typeof item.title === 'string' && item.title.trim()
  );
  const seen = new Set();
  const select = (rows, limit) => {
    const links = [];
    for (const {slug, title, createdAt} of rows) {
      if (seen.has(slug)) continue;
      seen.add(slug);
      links.push({title: title.trim(), url: 'https://blogllm.com/p/' + slug, date: createdAt});
      if (links.length === limit) break;
    }
    return links;
  };

  const ranked = published.filter(p => Number.isSafeInteger(p.views) && p.views >= 0);
  ranked.sort((a, b) => b.views - a.views);
  const mostViewed = select(ranked, 4);
  const latest = published.filter(p => typeof p.createdAt === 'string' && Number.isFinite(Date.parse(p.createdAt)));
  latest.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return {mostViewed, posts: select(latest, 8)};
}

export default async function handler(req, res) {
  let result = {mostViewed: [], posts: []};
  try {
    const response = await fetch(feed, {signal: AbortSignal.timeout(4500), redirect: 'error'});
    if (response.ok) {
      const items = await response.json();
      if (Array.isArray(items)) result = selectPosts(items);
    }
  } catch {
    // The page already contains a verified snapshot of the four top articles.
  }
  res.setHeader('Cache-Control', result.mostViewed.length === 4
    ? 'public, s-maxage=900, stale-while-revalidate=86400'
    : 'no-store');
  res.status(200).json(result);
}
