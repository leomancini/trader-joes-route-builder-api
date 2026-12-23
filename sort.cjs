#!/usr/bin/env node
/* Sort a grocery list into walking order for the Long Island City Trader Joe's.

   node sort.cjs list.txt            sorted list, her wording, one item per line
   pbpaste | node sort.cjs           same, from the clipboard
   node sort.cjs --sections list.txt grouped under section names

   Steps: 1. match each line to a store section (core.cjs createMatcher)
          2. find the shortest walk from the entrance through those sections to the registers (core.cjs createRouter)
          3. print the lines in that order; lines with no known shelf go last. */
const fs = require("fs"), path = require("path"), TJ = require("./core.cjs");
const read = f => JSON.parse(fs.readFileSync(path.join(__dirname, f), "utf8"));
const store = read("store.json"), matcher = TJ.createMatcher(read("items.json"), store.secs), router = TJ.createRouter(store);

function sortList(text) {
  const lines = TJ.parseList(text).map(line => ({ line, secs: matcher.matchLine(line).map(r => r.sec).filter(s => s >= 0) }));
  const order = router.route(lines.flatMap(l => l.secs)).order;
  // A line that names two things ("broth & rice") goes at whichever of its sections comes first.
  lines.forEach(l => { l.at = Math.min(Infinity, ...l.secs.map(s => order.indexOf(s)).filter(i => i >= 0)); });
  const name = i => store.secs[i].replace(" (not filmed close up)", "");
  lines.forEach(l => { l.section = l.at === Infinity ? null : name(order[l.at]); });
  return { order, lines: lines.map((l, i) => [l, i]).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]).map(x => x[0]) };
}

if (require.main === module) {
  const args = process.argv.slice(2), sections = args.includes("--sections"), file = args.find(a => !a.startsWith("--"));
  const { order, lines } = sortList(fs.readFileSync(file || 0, "utf8"));
  let last = null;
  for (const l of lines) {
    if (sections && l.at !== last) { console.log((last === null ? "" : "\n") + (l.section || "Not on the map")); last = l.at; }
    console.log("- " + l.line);
  }
}
module.exports = { sortList };
