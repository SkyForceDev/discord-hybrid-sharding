# Changes

## v3.1.1 (2026-12-18) — Hardening, Bug Fixes & OIDC Release Pipeline

### Structures & Utilities
- **Child / Worker (`src/Structures/Child.ts`, `src/Structures/Worker.ts`)**: Merged `clusterData` with `env` instead of overwriting; fixed TDZ on `canSend` and disconnected-channel hangs in `send()`; preserved falsy numeric/boolean options (`uid: 0`, `timeout: 0`, etc.); removed dead `respawn`/`getData` and unused backpressure branches.
- **Data (`src/Structures/Data.ts`)**: Validated numeric env fields, avoided mutating `workerData`, and guarded undefined `workerData` and empty `shardList`.
- **IPC (`src/Structures/IPCMessage.ts`, `src/Structures/IPCHandler.ts`)**: Avoided mutating input messages, preserved `_type: 0` via nullish coalescing, generated fresh nonces in `IPCMessage.request()`, guarded `null` payloads, avoided duplicating reply keys at top-level in `IPCMessage.reply()`, prevented duplicate IPC responses on `evalOnManager` errors, and guarded fire-and-forget `send()` rejections.
- **PromiseHandler (`src/Structures/PromiseHandler.ts`)**: Clamped `timeoutMs` to 32-bit signed max (`2147483647`), captured caller stacks, and handled non-object `_error` values.
- **Queue (`src/Structures/Queue.ts`)**: Fixed pause/resume in `auto` mode without skipping items, skipped trailing delay after the last item, replaced 200ms polling with resolver-based completion in `manual` mode, and removed unused `time` field.
- **Util (`src/Util/Util.ts`)**: Switched `generateNonce()` to `crypto.randomUUID()`, added `RangeError` guards for `chunkArray`, `shardIdForGuildId`, and `fetchRecommendedShards`, clamped `delayFor` (with early resolve for `<= 0`), and safely serialized `null`/primitive errors in `makePlainError`.

### Core
- **Cluster (`src/Core/Cluster.ts`)**: Reset `thread` on synchronous spawn errors, cleaned up spawn listeners and pending promises in `kill()`, honored `options.force` with `SIGKILL` for `Child`, unref'd restart-reset intervals, fixed `request()` `clusterId` tracking and send error propagation, and updated `ready`/`thread` before emitting `death`.
- **ClusterClient (`src/Core/ClusterClient.ts`)**: Made `triggerClusterReady()` idempotent, made `triggerMaintenance()` `reason` optional, avoided mutating caller `options`/messages in `evalOnManager`/`broadcastEval`/`request`, guarded `null` in `send()`, emitted `Error` instances in `_respond()`, and parsed `'false'` maintenance strings.
- **ClusterManager (`src/Core/ClusterManager.ts`)**: Avoided writing `'undefined'`/`'null'` strings to `process.env`, used `??` for `clusterId: 0` and spawn/queue defaults, rejected unknown `shard` in `broadcastEval` with `CLUSTERING_SHARD_NOT_FOUND`, unwrapped single-cluster `_performOnClusters` results to match TS overloads, avoided mutating `spawnOptions.delay` in `respawnAll()`, and threw `NO_PLUGINS_PROVIDED` in `extend()` when called with 0 arguments.

### Plugins
- **HeartbeatSystem (`src/Plugins/HeartbeatSystem.ts`)**: Avoided mutating caller `options`, used `??` defaults, incremented `cluster.restarts.current` on heartbeat-triggered `stop()`, caught respawn errors, cleared/unref'd intervals, and removed dead `resume()`.
- **ReCluster (`src/Plugins/ReCluster.ts`)**: Enforced `onProgress` concurrency lock with `try/finally` cleanup, merged constructor options, validated `totalShards` and `totalClusters` before chunking, fixed `clusterId: 0` with `??`, and fixed `gracefulSwitch` cluster replacement ordering.
- **AutoResharderSystem (`src/Plugins/AutoResharderSystem.ts`)**: Updated `started` state accurately and caught interval `sendData()` errors, optimized default `sendDataFunction` to O(guilds), tracked listeners via `WeakSet<Cluster>`, fixed `checkReCluster()` cluster count guard and `isReClustering` early return, reset `clusterDatas` after reclustering, and fixed `validate()` error messaging.

---

```diff
- ShardClientUtil.js
+ ClusterClient.js:
   -> Change Shard to Cluster
   -> Add Info Function, which parses out Process.Env or Worker Data
   -> Remove Broadcast Logic of Discord.js
   -> Convert to Typescript
- Shard.js
+ Cluster.js
   -> Change Shard to Cluster
   -> Add new Error Event
   -> Change Spawn Options
   -> Convert to Typescript
- ShardManager.js
+ ClusterManager.js
    --> Change Shard to Cluster
    --> Add Chunk Function
    --> Add Option to Accept Internal Shard List
    --> Add private Properties
    -> Convert to Typescript

+ Util.js
   --> Copy Discord.js Util Functions for making Library zero Dep
   -> Convert to Typescript

+ Util.js
   --> Copy Discord.js Constants for making Library zero Dep
   -> Convert to Typescript

+ interface ClusterManager, Cluster, ClusterClient
  --> Handy Event Emitter Typings from @discordjs/rest
```

**Every file, which is not listed above follows the License of the Repo**
