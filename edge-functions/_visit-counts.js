import { pathFile } from "../link-query.js";
import { linkId } from "./_link-model.js";
import { listedJSON } from "./_listed-json.js";
import { asObject, mapLimit, READ_CONCURRENCY } from "./_store.js";
import { shardPrefix } from "./_visit-shards.js";

export const visitsKey = code => "visits/" + pathFile(code);

export async function legacyCounter(store, code) {
  const value = asObject(await store.get(visitsKey(code), { type: "json", consistency: "strong" }));
  return { count: Number(value?.count) || 0, at: value?.at || null };
}

function add(total, shard) {
  total.count += Number(shard?.count) || 0;
  if (shard?.at && (!total.at || shard.at > total.at)) total.at = shard.at;
}

// LIST, legacy counters and newly discovered shards share one work queue.
// A completed LIST makes its GETs runnable even while other LISTs are pending.
function runReads(jobs) {
  return new Promise((resolve, reject) => {
    let active = 0, failed = false;
    function pump() {
      if (failed) return;
      while (jobs.length && active < READ_CONCURRENCY) {
        active++;
        jobs.pop()().then(() => {
          active--;
          pump();
        }, error => {
          failed = true;
          reject(error);
        });
      }
      if (!active) resolve();
    }
    pump();
  });
}

async function shards(store, id) {
  const { blobs = [] } = await store.list({ prefix: shardPrefix(id), consistency: "strong" });
  return blobs;
}

function merge(record, counter) {
  return { ...record, visits: (Number(record.visits) || 0) + counter.count, lastVisitAt: counter.at };
}

// A detail read fails closed on either source and has no multi-link queue.
export async function withVisitCount(store, record) {
  const [base, blobs] = await Promise.all([legacyCounter(store, record.code), record.url ? shards(store, linkId(record)) : []]);
  await mapLimit(blobs, READ_CONCURRENCY, async blob => add(base, await listedJSON(store, blob)));
  return merge(record, base);
}

export async function withVisitCounts(store, records) {
  const jobs = [], bases = new Array(records.length), totals = new Map();
  for (const [i, record] of records.entries()) {
    jobs.push(async () => {
      bases[i] = await legacyCounter(store, record.code).catch(() => null);
    });
    const id = linkId(record);
    if (!record.url || totals.has(id)) continue;
    const total = { count: 0, at: null };
    totals.set(id, total);
    jobs.push(async () => {
      for (const blob of await shards(store, id)) jobs.push(async () => add(total, await listedJSON(store, blob)));
    });
  }
  await runReads(jobs);
  return records.map((record, i) => {
    const counter = bases[i] ?? { count: 0, at: null };
    add(counter, totals.get(linkId(record)));
    return merge(record, counter);
  });
}
