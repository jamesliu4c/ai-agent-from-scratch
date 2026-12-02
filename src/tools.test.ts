import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mathJsTool,
  wikipediaArticleTool,
  wikipediaSearchTool,
} from "./main.ts";

// These hit the real Wikipedia API.

test("mathjs evaluates and reports errors", async () => {
  assert.deepEqual(await mathJsTool.execute({ expression: "sqrt(3^2 + 4^2)" }), {
    content: "5",
    isError: false,
  });
  const bad = await mathJsTool.execute({ expression: "1 +" });
  assert.equal(bad.isError, true);
});

test("search then fetch article", async () => {
  const search = await wikipediaSearchTool.execute({
    searchTerm: "Boston marathon",
    limit: 3,
  });
  console.log(search.content);
  assert.equal(search.isError, false);
  const results = JSON.parse(search.content);
  assert.equal(results.length, 3);
  assert.ok(!results[0].snippet.includes("<span"));

  const article = await wikipediaArticleTool.execute({
    pageid: String(results[0].pageid),
  });
  console.log(article.content.slice(0, 300), "...", article.content.length);
  assert.equal(article.isError, false);
  assert.ok(article.content.startsWith(`# ${results[0].title}`));
  assert.ok(article.content.endsWith("[truncated]"));
});

test("search with no results is not an error", async () => {
  const r = await wikipediaSearchTool.execute({
    searchTerm: "zzxqjkvwpqzzxqjkvw",
    limit: 5,
  });
  assert.equal(r.isError, false);
  assert.match(r.content, /No results/);
});

test("article with unknown pageid is an error", async () => {
  const r = await wikipediaArticleTool.execute({ pageid: "999999999999" });
  assert.equal(r.isError, true);
  console.log(r.content);
});
