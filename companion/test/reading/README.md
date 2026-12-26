# How well does Pip read a homework screen?

30 made-up homework screens, 9 of them organic chemistry, with what is really on each one written
down beside it. Nothing here is a real page, and nothing here is part of the app.

| Step | Command | What it does |
| --- | --- | --- |
| 1 | `node make.js <folder> <seed>` | Draws the pages. A new seed gives new numbers and molecules. |
| 2 | `npx electron see.js <folder>` | Makes the pictures the AI gets: `window/` and `close/`. Says how often the right question was found. |
| 3 | Let the AI answer `questions.json` from those pictures only | Save its answers as `{ "<page>": ["...", "..."] }` |
| 4 | `node score.js <folder> <answers.json>` | Counts right, "?" (could not read it) and wrong |

`make.js` needs `playwright`, `katex` and `openchemlib` on `NODE_PATH`. They are not installed with the app.
On Linux, put `xvfb-run -a` before step 2 and `--no-sandbox` after `electron`.

A wrong answer is worse than "?". Use a seed nobody has looked at, and never open `truth/` before answering.

Not covered: the place of each word comes from the page itself, so this does not test Apple's text
reader. That has to be run on a Mac.
