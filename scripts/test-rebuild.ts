import fs from "node:fs";
import { persistCorpusEvents } from "../src/server/database/events";

const file = process.env.CORPUS_JSON || "data/corpus.json";
const articles = JSON.parse(fs.readFileSync(file, "utf8"));
const stats = persistCorpusEvents(articles, { actor: "persistence-test" });
console.log(JSON.stringify({ ok: true, articles: articles.length, stats }, null, 2));
