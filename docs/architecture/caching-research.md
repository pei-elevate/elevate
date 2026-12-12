# Caching research

ELEV-92 asks whether to cache the elevator lists, and how. This note collects what large
systems actually do, the named patterns, the in-process Python options, and then ranks what
fits Elevate. Every claim links to a primary source: the paper or blog written by the team
that runs the system, the specification, or the library's own documentation. Where a claim
is my reading rather than a source's, it is marked **[inference]**.

## How the large systems do it

### Meta: memcache in front of MySQL

Facebook uses memcache as a *demand-filled look-aside* cache: the web server asks the cache,
falls back to MySQL on a miss, and fills the cache itself. Writes go to MySQL and then issue
a **delete** to the cache; the paper is explicit that they delete instead of updating
"because deletes are idempotent"
([Scaling Memcache at Facebook](https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf), §2).

Three mechanisms in that paper matter here:

- **Leases** solve stale sets and thundering herds. A miss returns a 64-bit token bound to
  the key; only the holder may set the value, and a token is issued once every 10 seconds per
  key, so concurrent misses wait instead of all hitting MySQL. They report peak database load
  on the affected keys falling from 17K/s to 1.3K/s (§3.2.1).
- **Stale values**: on delete, the old value is kept briefly and may be served, so an
  application that tolerates small staleness does not wait for the refill (§3.2.1).
- **Invalidation travels with the write**: SQL statements are amended with the keys to
  invalidate, and daemons on each database replay those deletes after commit, because the
  database log is more reliable than a web server broadcasting deletes (§4.1). Only 4% of
  the deletes issued result in an actual invalidation (§4.1).

When the look-aside pattern became the problem, Facebook replaced it with **TAO**, a cache
tier that owns the API: leaders read and write MySQL, followers forward misses, and the
leader that took a write updates the writer synchronously and asynchronously invalidates the
other followers. A version number in the maintenance message lets a late message be ignored,
and association writes send a *refill* instead of a plain invalidation. Because one leader
serialises all requests for a key, it also provides the stampede protection that leases gave
the look-aside design
([TAO](https://www.usenix.org/system/files/conference/atc13/atc13-bronson.pdf), §4.4).

### Twitter/X

Twitter runs Redis and Twemcache clusters for users, tweets and timelines; caches are
partitioned by type and each cluster handles 10M–50M QPS
([The Infrastructure Behind Twitter: Scale](https://blog.x.com/en/engineering/the-infrastructure-behind-twitter-scale)).
The interesting part is **Haplo**, the timeline cache: a modified Redis that stores
materialised timelines. It is read-only from the Timeline Service and written by the
Timeline Service and the Fanout Service (same post). There is no read-path invalidation to
speak of: the timeline is built when it changes, not when it is read. That is the write-time
materialisation trade: cheap reads, expensive and fan-out-heavy writes.

### Netflix

EVCache is a memcached-based cache in front of databases and expensive computations, handling
about 30M requests/s. Writes go through the client library to the local region and are
replicated to other regions asynchronously over Kafka; for caches with few cross-region reads,
the replication message is a **DELETE**, so the other region refills on demand rather than
copying the value
([Caching for a Global Netflix](https://netflixtechblog.com/caching-for-a-global-netflix-7bcc457012f1)).
The stated non-requirement is strong consistency: short-lived divergence between regions is
accepted, and the replication exists partly to avoid cold-cache thundering herds when traffic
moves between regions (same post).

### Google

Zanzibar, Google's authorization service, keeps a distributed cache in front of Spanner and
encodes the **snapshot timestamp in the cache key**, rounded up to one or ten seconds, so a
result computed from one snapshot is never reused for another
([Zanzibar](https://www.usenix.org/system/files/atc19-pang.pdf), §3.2.5).
For the cache stampede it keeps a **lock table** per server: among requests sharing a key,
one computes and the rest block until the value is populated. It reports roughly 200 million
cache lookups per second at peak (same paper).

### Shopify

The storefront renderer uses four layers: an in-process LRU per web worker, a node-local Redis
shared by the workers on that node, a full-page output cache in that Redis, and a cache of
database query results
([Simplify, Batch, and Cache](https://shopify.engineering/simplify-batch-cache-optimized-server-side-storefront-rendering)).
The same post opens the caching section with the warning worth repeating: caching "should
never be the first step towards building performance-oriented software", because it
"can introduce hard to detect bugs".

### Stack Overflow

Stack Overflow serves the network from a handful of servers — nine primary web servers in the
2016 write-up
([The Architecture](https://nickcraver.com/blog/2016/02/17/stack-overflow-the-architecture-2016-edition/)) —
and leans heavily on in-process caching: a "Global" and a "Site" cache in local memory backed
by Redis on a miss, plus a "Local" cache that is never shared
([How Stack Overflow Caches Apps](https://stackoverflow.blog/2019/08/06/how-stack-overflow-caches-apps-for-a-multi-tenant-architecture)).
Invalidation is the useful detail: delete the value in Redis, then publish the key on a Redis
pub/sub channel; every web server's subscriber purges its own local entry. The order matters,
"because reversing this would create a race and end up in a re-fetch of the old value", and
they deliberately publish the key rather than the new value, so servers that never ask again
do no work (same post).

### GitHub

GitHub used Redis as an LRU cache for "the results of expensive computations" — *transient
Redis* — and separately as a persistent store. They removed the persistence and the second
role, because a cache is not a source of truth and MySQL could hold the data
([Moving persistent data out of Redis](https://github.blog/engineering/moving-persistent-data-out-of-redis/)).
The migration detail is also a lesson: the feeds were re-modelled (one key per organisation,
filtering on read) before moving, which cut writes by 65%.

## Patterns

### Cache-aside (lazy loading)

The application checks the cache, loads from the store on a miss, and writes the value back
([Azure cache-aside](https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside);
[AWS ElastiCache strategies](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Strategies.html)).
Invalidation is a delete on write or a TTL. Consistency is the weak point: AWS states plainly
that lazy loading "allows for stale data" (same page). Failure modes: a missed delete leaves
stale data until the TTL, and a cold or just-invalidated key sends every concurrent reader to
the database.

### Read-through

The application talks only to the cache, and the cache loads from the store on a miss, through
a configured loader
([Coherence: Caching Data Sources](https://docs.oracle.com/en/middleware/standalone/coherence/14.1.1.0/develop-applications/caching-data-sources.html)).
It moves the load logic into one place, at the cost of making the cache part of the read path;
a cache outage or a cold start becomes a database problem. TAO is the large-scale version of
this (cache tier in front of MySQL).

### Write-through

Every write updates the store and the cache in the same operation, and the write returns only
when both succeed
([Azure caching guidance](https://learn.microsoft.com/en-us/azure/architecture/best-practices/caching)).
Reads after a write are fresh. The costs are write latency and a cache full of entries nobody
reads: AWS notes write-through "can populate the cache with superfluous data"
([ElastiCache strategies](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Strategies.html)).

### Write-behind (write-back)

The write goes to the cache and is flushed to the store later, after a configured delay
([Coherence](https://docs.oracle.com/en/middleware/standalone/coherence/14.1.1.0/develop-applications/caching-data-sources.html)).
The same page opens by calling a cached data source "a temporary system-of-record", and a
write-behind queue holds the updates in the cache until the delay expires. It buys write
throughput; the cost is that acknowledged writes live only in memory in the meantime, so a
crash in that window loses them **[inference]**.

### Refresh-ahead

A frequently accessed entry close to expiry is reloaded asynchronously before it expires, so
the next reader does not pay the reload
([Coherence](https://docs.oracle.com/en/middleware/standalone/coherence/14.1.1.0/develop-applications/caching-data-sources.html)).
It removes expiry latency for hot keys, at the price of refreshing entries that may not be
read again, and it still serves the old value until the refresh lands.

### TTL expiry

A value is valid for a fixed time and is then recomputed
([RFC 9111 §4.2](https://www.rfc-editor.org/rfc/rfc9111.html#section-4.2)).
TTL bounds staleness without any invalidation code, which is why AWS recommends adding a TTL
on top of lazy loading: it keeps the staleness window bounded while avoiding a cache full of
unused entries
([ElastiCache strategies](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Strategies.html)).
Failure modes: the staleness window is the TTL, and a TTL alone cannot satisfy a
read-your-writes requirement.

### Delete-on-write versus explicit invalidation

Delete-on-write removes the entry when the data changes; the next read refills it. Facebook
prefers it because a delete is idempotent, unlike an update, and because it is safe to lose
(§2 of the memcache paper). Netflix uses the same idea across regions: send a DELETE instead
of the new value when cross-region reads are rare
([EVCache](https://netflixtechblog.com/caching-for-a-global-netflix-7bcc457012f1)).
The classic bug is ordering: deleting before the transaction commits lets a concurrent reader
refill the old value. Facebook avoids it by emitting invalidations from the committed SQL
stream (§4.1); Stack Overflow avoids it by purging Redis before broadcasting the purge
([SO](https://stackoverflow.blog/2019/08/06/how-stack-overflow-caches-apps-for-a-multi-tenant-architecture)).

### Versioned (generational) keys

Every entry's key includes a version or namespace counter, so a bump makes every old entry
unreachable at once, without enumerating keys. Zanzibar puts the snapshot timestamp in the key
for exactly this reason
([Zanzibar §3.2.5](https://www.usenix.org/system/files/atc19-pang.pdf)); TAO carries a version
in its maintenance messages so a late message is ignored
([TAO §4.4](https://www.usenix.org/system/files/conference/atc13/atc13-bronson.pdf)).
The costs: old entries stay in memory until evicted, and the counter must be bumped on every
write path or the guarantee is empty. When it is, invalidation is a single integer increment
and the stale data is unreachable rather than deleted.

### Stale-while-revalidate

`stale-while-revalidate` lets a cache serve a stale response for a bounded time while it
revalidates in the background, without blocking
([RFC 5861 §3](https://www.rfc-editor.org/rfc/rfc5861.html#section-3)).
The SWR library is the client-side version: return cache first, then revalidate
([SWR](https://github.com/vercel/swr)); TanStack Query does the same with `staleTime` and a
background refetch
([TanStack Query caching](https://tanstack.com/query/latest/docs/framework/react/guides/caching)).
It hides latency but deliberately breaks read-your-writes for the duration of the stale
window, so it is wrong wherever a user must see their own write immediately.

### HTTP caching: ETag and Cache-Control private/no-cache

RFC 9111 defines freshness and requires a cache to invalidate the target URI after a
successful unsafe request such as POST or DELETE
([§4.4](https://www.rfc-editor.org/rfc/rfc9111.html#section-4.4)). `private` forbids a shared
cache from storing the response
([§5.2.2.7](https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2.2.7)); `no-cache` allows
storage but forbids reuse without successful validation
([§5.2.2.4](https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2.2.4)). The validator is
the entity tag
([RFC 9110 §8.8.3](https://www.rfc-editor.org/rfc/rfc9110.html#section-8.8.3)), sent back as
`If-None-Match`
([§13.1.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.2)).

The important consequence for a per-user API: `private` keeps the body out of shared caches,
and `no-cache` plus an ETag makes the browser ask every time but transfer nothing when
nothing changed. It saves bytes, not server work — unless the ETag can be computed without
building the response **[inference]**.

### Request coalescing, single-flight and leases

All three collapse concurrent misses on one key into one computation. Facebook's leases are
the production version, with a per-key token rate limit (§3.2.1); Zanzibar's lock table is the
same idea inside the cache (§3.2.5); Go's `singleflight` is the minimal form, a "duplicate
function call suppression mechanism"
([singleflight](https://pkg.go.dev/golang.org/x/sync/singleflight)). Failure modes: waiters
block for as long as the computation takes, so a slow query becomes a latency cliff; and the
lock must be released on error, or the key is poisoned.

### Multi-level caching (in-process L1 plus shared L2)

L1 is per process and free to read; L2 is shared and one network hop away. Stack Overflow
measures that hop at 0.17 ms round-trip and still keeps an L1 in front of it
([SO](https://stackoverflow.blog/2019/08/06/how-stack-overflow-caches-apps-for-a-multi-tenant-architecture));
Shopify runs an in-process LRU plus a node-local Redis
([Shopify](https://shopify.engineering/simplify-batch-cache-optimized-server-side-storefront-rendering));
TAO caches very hot objects in the client as well as in the follower tier (§5.3). The cost is
a second invalidation path: every level must be purged, which is why Stack Overflow publishes
the purge after deleting in Redis.

## In-process Python options

### `functools.lru_cache` and `functools.cache`

The cache is thread-safe, "so that the wrapped function can be used in multiple threads", but
"it is possible for the wrapped function to be called more than once if another thread makes
an additional call before the initial call has been completed" — no coalescing
([docs](https://docs.python.org/3/library/functools.html#functools.lru_cache)). Arguments must
be hashable, so a `Session` or a `User` instance would key by object identity, and the cache
"keeps references to the arguments and return values until they age out" (same page): a
session-keyed cache retains sessions and grows. There is no TTL, and no way to invalidate one
key — only `cache_clear()`, which drops everything. `functools.cache` is
`lru_cache(maxsize=None)`, so "the cache can grow without bound"
([docs](https://docs.python.org/3/library/functools.html#functools.cache)).

### `cachetools`

`TTLCache` is an LRU cache with a per-item time-to-live, evicting expired items lazily; expired
items "may still claim memory" until `expire()` or the next insert
([docs](https://cachetools.readthedocs.io/en/latest/#cachetools.TTLCache)). The same page
states that "all these classes are *not* thread-safe" and that access from several threads
must be synchronized. The `cached()` decorator takes a `lock` to guard the mapping, noting
that the wrapped function still runs outside the lock, and a `condition` variable to wait for
an in-flight computation; without the condition it "may still be subject to cache stampede"
([docs](https://cachetools.readthedocs.io/en/latest/#cachetools.cached)). With a lock alone,
two threads can still compute the same key; with a condition, one computes and the rest wait.

### SQLAlchemy session events

`after_commit` runs after a commit, is not per-flush, and runs when the session is no longer in
a transaction, "and therefore can not emit SQL"
([docs](https://docs.sqlalchemy.org/en/20/orm/events.html#sqlalchemy.orm.SessionEvents.after_commit)).
It is also not conditional on there having been changes: `Session.commit()` with no operations
still begins and commits a logical transaction and "will still invoke event handlers and
object expiration rules"
([Session.commit](https://docs.sqlalchemy.org/en/20/orm/session_api.html#sqlalchemy.orm.Session.commit)).
So "was there a write?" cannot be answered inside `after_commit`.

`after_flush` runs after the SQL is emitted but before object state changes, and there
`Session.new`, `Session.dirty` and `Session.deleted` still show what was flushed;
`after_flush_postexec` runs later, when those collections "are normally completely empty"
([session events](https://docs.sqlalchemy.org/en/20/orm/session_events.html#session-persistence-events)).
The working shape is therefore: note the change in `after_flush` (or `before_flush`), bump the
version in `after_commit`. A Core `update()` or `delete()` bypasses the unit of work and does
not populate those collections
([ORM-enabled DML](https://docs.sqlalchemy.org/en/20/orm/queryguide/dml.html)), so such a
statement would need an explicit bump.

## Fit for Elevate

> Written before ELEV-94, which moved the elevator list's filtering, counts and pagination
> to SQL. The costs described here are the ones measured then; the measurements showed the
> real cause was loading every elevator into Python, so ELEV-92 built no cache for the list.

The relevant properties of the system: one process (no second worker, APScheduler and the
MyDoc poller write in it, `api/main.py`), sync `def` endpoints that FastAPI runs "in an
external threadpool"
([FastAPI](https://fastapi.tiangolo.com/async/)), three GETs that each rebuild the same list
from four batched queries plus Python filtering, and a scope that is shared by every municipal
manager. Values currently hold ORM instances and the session is created per request
(`api/database.py`), so anything cached must be plain data, not ORM objects.

### 1. Cache-aside in-process, keyed by scope, date and a generation counter

Key: `(scope, today, version)`, where `scope` is the role plus the owner id or maintenance
company id, never the `User` object; `version` is a process-wide integer bumped on write.
Values: frozen dataclasses holding detached plain data, not `Elevator`/`Inspection` rows.
Cache bounded with an LRU `maxsize`, TTL only as a safety net.

Why this first: invalidation is one integer increment, so a write cannot be missed in the
cache itself; every old entry becomes unreachable without enumeration; and a listener on the
`Session` class catches the writes the request path does not see — the scheduler and the
MyDoc poller in the same process. The `today` in the key is what makes the midnight
criterion automatic, because both `certificate_status` and `current_inspection_company` take
`today` (`api/elevators/views.py`).

Risks against the acceptance criteria: the bump must be driven by "the session had changes at
flush time", not by `after_commit` alone, since that fires on empty commits; a write through
raw SQL or a second process would not bump it, leaving staleness until the TTL; the dataclasses
must be detached-safe, and the existing `ElevatorView` is not, because it holds ORM objects;
and the key must include the tenant, or one owner's list is served to another.

### 2. Single-flight on the same key

One lock or condition per key; the first thread computes, the others wait and read the result.
Keep it inside the cache, not around the whole endpoint.

Why: after every write the next request recomputes the list, and the threadpool means several
requests can arrive together — the managers' shared scope makes that the common case, not an
edge case. The stampede after a write is the one the acceptance criteria will exercise.

Risks: waiters block for the duration of four queries; a failure inside the computation must
release the lock and propagate, or the key is poisoned; and it adds a concurrency path that
needs its own test. `cachetools`' `condition` is the documented version of this
([docs](https://cachetools.readthedocs.io/en/latest/#cachetools.cached)).

### 3. Explicit delete-on-write of the scope keys

Instead of a counter, delete the keys for the affected scopes in the same hook.

Why: memory is freed at once, and tests read naturally ("write, then read, expect fresh").
Risks: the keys to delete must be enumerable (role × tenant × day), which already hints at the
enumeration the counter avoids; a missed or wrong key leaves stale data with nothing but the
TTL to save it; and the number of call sites grows with every new write. Facebook's argument
for deleting rather than updating applies — a delete is idempotent — but a version bump is the
same guarantee with one operation instead of N
([memcache paper §2](https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf)).

### 4. HTTP validators on the three GETs

`ETag` from `(version, today)`, `Cache-Control: private, no-cache`, answer `If-None-Match`
with `304` without running the queries.

Why: it stops the repeated payloads for a client that already has the list, and if the ETag is
computed from the counter rather than the body, a `304` costs no queries — the only HTTP-level
win here. `private` is mandatory: a shared cache must not store a manager's list
([RFC 9111 §5.2.2.7](https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2.2.7)).
Risks: the React app refetches on mount, so this only helps a client that already has the
body; the browser still makes a round trip; and the ETag must change on every write and at
midnight, which is the same counter and the same `today`. It complements option 1 and does not
replace it.

### Not chosen here

- **TTL alone**: cannot satisfy "after a write the user sees fresh data"; it only bounds how
  long the violation lasts ([RFC 9111 §4.2](https://www.rfc-editor.org/rfc/rfc9111.html#section-4.2)).
- **Write-through / write-behind / read-through**: they need a cache that owns the read or
  write path. There is no such component here, and write-behind trades durability for write
  throughput ([Coherence](https://docs.oracle.com/en/middleware/standalone/coherence/14.1.1.0/develop-applications/caching-data-sources.html)).
- **Stale-while-revalidate**: serves the pre-write list on purpose, which is the opposite of
  the first acceptance criterion ([RFC 5861 §3](https://www.rfc-editor.org/rfc/rfc5861.html#section-3)).
- **A shared L2 (Redis, memcached)**: one process does not need a second copy, and it would
  add a network hop and a second invalidation path to keep coherent — the cost Stack Overflow
  and Shopify accept because they run many processes ([SO](https://stackoverflow.blog/2019/08/06/how-stack-overflow-caches-apps-for-a-multi-tenant-architecture)).
- **Refresh-ahead**: it adds background work for a list that is cheap to rebuild, and it can
  refresh entries nobody reads ([Coherence](https://docs.oracle.com/en/middleware/standalone/coherence/14.1.1.0/develop-applications/caching-data-sources.html)).

### What to measure before choosing

This is a recommendation, not a sourced claim **[inference]**. Count SQL statements per
request (a `before_cursor_execute` listener, the documented hook:
[Core events](https://docs.sqlalchemy.org/en/20/core/events.html#sqlalchemy.events.ConnectionEvents.before_cursor_execute)),
time the three handlers at p50/p95, and record the list length. If the rebuild is a small
fraction of the response time, options 1 and 4 are not worth the invalidation code; the
numbers also give the tests something to assert (a cache hit performs no statements).

### Tests the acceptance criteria imply

- **Hit**: two calls with the same scope and date, then assert the second performs no SQL
  against the elevator tables.
- **Invalidation**: write, commit, call again, assert the new value; also assert that a commit
  with no changes does not bump the version.
- **Isolation**: owner A, owner B and a manager, same date, assert three different lists and
  three keys.
- **Midnight**: same data, `today` and `today + 1 day`, assert the statuses differ and the
  keys differ.
