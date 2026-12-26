# nahfid-portfolio

Source for my personal site: **https://nahfid.vercel.app**

- `index.html`: the static homepage with styles and interactions in `assets/home.css` and `assets/home.js`. No build step.
- `bragsheet.html`: my brag sheet, at [/bragsheet](https://nahfid.vercel.app/bragsheet)
- `blog.html` lists writing from BlogLLM.
- `book.html` and `assets/book.js` handle 15-minute call requests in the visitor’s time zone. Every future minute is selectable.
- `api/book.js` emails the owner through Resend using `RESEND_API_KEY` and `CHAT_NOTIFY_TO`. Requests include a reply address, the reason and a tentative calendar attachment. A request does not reserve a calendar slot.
- `api/chat.js`: the "Ask about Nahfid" chat, a serverless function that answers from my resume via OpenRouter free models. Needs `OPENROUTER_API_KEY`.
- `api/chat-log.js`: emails me a chat transcript when a visitor leaves (Resend). Needs `RESEND_API_KEY` and `CHAT_NOTIFY_TO`.
- `api/geo.js`: returns the visitor's country from Vercel's geo header.
- `api/posts.js` ranks the public BlogLLM feed by article views for `/blog#most-viewed` and returns recent posts separately. The CDN caches successful responses. The four static links remain available if the feed fails.
- `assets/video/` holds the six silent GMAT previews and poster frames.
- `assets/zooni/` holds the app walkthrough, English captions and three Kashmiri listening samples.
- `assets/fonts/` contains the local Nunito Sans and Koshur Round fonts and their licenses.
- `assets/secondary.css` adds the writing and highlights layouts.
- `vercel.json` maps short links like `/resume`, `/academic-resume` and `/bragsheet`.

Deployed on Vercel. Keys live only in Vercel environment variables, never in this repo.
