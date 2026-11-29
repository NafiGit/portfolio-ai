# nahfid-portfolio

Source for my personal site: **https://nahfid.vercel.app**

- `index.html`: the homepage (single static file, no build step)
- `bragsheet.html`: my brag sheet, at [/bragsheet](https://nahfid.vercel.app/bragsheet)
- `blog.html`: blog index
- `api/chat.js`: the "Ask about Nahfid" chat, a serverless function that answers from my resume via OpenRouter free models. Needs `OPENROUTER_API_KEY`.
- `api/chat-log.js`: emails me a chat transcript when a visitor leaves (Resend). Needs `RESEND_API_KEY` and `CHAT_NOTIFY_TO`.
- `api/geo.js`: returns the visitor's country from Vercel's geo header.
- `vercel.json`: short links like `/resume`, `/academic-resume` and `/bragsheet`.

Deployed on Vercel. Keys live only in Vercel environment variables, never in this repo.
