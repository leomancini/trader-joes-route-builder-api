import express from 'express';
import { createRequire } from 'module';

// The sorter is plain CommonJS so it also runs as a command-line script.
const { sortList } = createRequire(import.meta.url)('./sort.cjs');

const app = express();
const port = 3142;
const MAX_LINES = 200;

app.use(express.text({ type: ['text/*', 'application/x-www-form-urlencoded'], limit: '20kb' }));
app.use(express.json({ limit: '20kb' }));
app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const USAGE = `Trader Joe's route builder (Long Island City, store 565)

Send a grocery list, one item per line, and get it back in walking order
from the entrance to the registers.

  POST /sort             body: the list as plain text, or JSON {"list": "..."}
  GET  /sort?list=...    the list in the query string, lines separated by %0A

Add ?format=json for each line with its store section,
or ?format=sections for plain text grouped under section names.

  curl --data-binary @list.txt -H 'Content-Type: text/plain' https://trader-joes-route-builder-api.noshado.ws/sort
`;

app.get('/', (req, res) => res.type('text/plain').send(USAGE));

function handle(req, res) {
  let list = req.method === 'GET' ? req.query.list : req.body;
  if (list && typeof list === 'object') list = list.list;
  if (Array.isArray(list)) list = list.join('\n');
  if (typeof list !== 'string' || !list.trim()) {
    return res.status(400).type('text/plain').send('Send the grocery list as the request body (plain text, one item per line), or as ?list= on a GET.\n');
  }
  if (list.split('\n').length > MAX_LINES) {
    return res.status(413).type('text/plain').send(`The list is too long. Send at most ${MAX_LINES} lines.\n`);
  }
  const { lines } = sortList(list);
  const format = req.query.format || (req.accepts(['text', 'json']) === 'json' ? 'json' : 'text');
  if (format === 'json') {
    return res.json({ store: 'Long Island City (565)', items: lines.map((l, i) => ({ position: i + 1, item: l.line, section: l.section })) });
  }
  let out = '';
  if (format === 'sections') {
    let last;
    lines.forEach(l => {
      if (l.section !== last) { out += (out ? '\n' : '') + (l.section || 'Not on the map') + '\n'; last = l.section; }
      out += '- ' + l.line + '\n';
    });
  } else {
    out = lines.map(l => '- ' + l.line + '\n').join('');
  }
  res.type('text/plain').send(out);
}

app.get('/sort', handle);
app.post('/sort', handle);

app.use((err, req, res, next) => {
  res.status(err.status || 500).type('text/plain').send(err.status === 413 ? 'The list is too large.\n' : 'Could not read that request.\n');
});

app.listen(port, () => {
  console.log(`Server is running at http://localhost:${port}`);
});
