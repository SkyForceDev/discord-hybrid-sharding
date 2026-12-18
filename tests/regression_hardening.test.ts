import path from 'path';
import {
    chunkArray,
    delayFor,
    generateNonce,
    makePlainError,
    shardIdForGuildId,
} from '../src/Util/Util';
import { BaseMessage, IPCMessage } from '../src/Structures/IPCMessage';
import { Queue } from '../src/Structures/Queue';
import { PromiseHandler } from '../src/Structures/PromiseHandler';
import { Child } from '../src/Structures/Child';
import { ClusterManager } from '../src/Core/ClusterManager';
import { ClusterClient } from '../src/Core/ClusterClient';
import { ReClusterManager } from '../src/Plugins/ReCluster';
import { HeartbeatManager } from '../src/Plugins/HeartbeatSystem';
import { AutoResharderClusterClient } from '../src/Plugins/AutoResharderSystem';
import { messageType } from '../src/types/shared';

const DUMMY_WORKER = path.join(__dirname, 'dummy_worker.js');

describe('Regression & Hardening Suite (Structures/Util, Core, Plugins)', () => {
    describe('Util.ts', () => {
        it('chunkArray throws RangeError on chunkSize <= 0 or NaN', () => {
            expect(() => chunkArray([1, 2, 3], 0)).toThrow(RangeError);
            expect(() => chunkArray([1, 2, 3], -2)).toThrow(RangeError);
            expect(() => chunkArray([1, 2, 3], NaN)).toThrow(RangeError);
            expect(() => chunkArray([1, 2, 3], Infinity)).toThrow(RangeError);
            expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
        });

        it('shardIdForGuildId throws RangeError on totalShards <= 0 and computes BigInt shard IDs accurately', () => {
            expect(() => shardIdForGuildId('123456789012345678', 0)).toThrow(RangeError);
            expect(() => shardIdForGuildId('123456789012345678', -3)).toThrow(RangeError);
            expect(() => shardIdForGuildId('123456789012345678', 1.5)).toThrow(RangeError);

            const guildId = '1029384756102938475';
            const totalShards = 16;
            const expected = Number((BigInt(guildId) >> 22n) % BigInt(totalShards));
            expect(shardIdForGuildId(guildId, totalShards)).toBe(expected);
        });

        it('makePlainError handles null and primitives safely', () => {
            expect(makePlainError(null)).toEqual({ name: 'Error', message: 'null', stack: undefined });
            expect(makePlainError(undefined)).toEqual({ name: 'Error', message: 'undefined', stack: undefined });
            expect(makePlainError('boom')).toEqual({ name: 'Error', message: 'boom', stack: undefined });
            expect(makePlainError(42)).toEqual({ name: 'Error', message: '42', stack: undefined });
        });

        it('delayFor(-1) and delayFor(0) resolve cleanly', async () => {
            await expect(delayFor(-1)).resolves.toBeUndefined();
            await expect(delayFor(0)).resolves.toBeUndefined();
        });

        it('generateNonce() returns unique non-empty strings', () => {
            const nonces = new Set(Array.from({ length: 50 }, () => generateNonce()));
            expect(nonces.size).toBe(50);
            for (const n of nonces) {
                expect(typeof n).toBe('string');
                expect(n.length).toBeGreaterThan(0);
            }
        });
    });

    describe('IPCMessage.ts', () => {
        it('BaseMessage does not mutate input and preserves _type: 0', () => {
            const input = { _type: 0, hello: 'world' };
            const msg = new BaseMessage(input);

            expect(input).toEqual({ _type: 0, hello: 'world' });
            expect(Object.prototype.hasOwnProperty.call(input, 'nonce')).toBe(false);
            expect(msg._type).toBe(0);
            expect(msg.toJSON()._type).toBe(0);
            expect(typeof msg.nonce).toBe('string');
            expect(msg.nonce.length).toBeGreaterThan(0);
        });

        it('IPCMessage.request() generates a fresh nonce', async () => {
            const sent: any[] = [];
            const mockInstance = {
                send: jest.fn(async m => m),
                request: jest.fn(async m => {
                    sent.push(m);
                    return m;
                }),
            } as any;

            const ipcMsg = new IPCMessage(mockInstance, { nonce: 'original-nonce', _type: messageType.CUSTOM_MESSAGE });
            await ipcMsg.request({ action: 'ping' });

            expect(sent).toHaveLength(1);
            expect(sent[0].nonce).toBeDefined();
            expect(sent[0].nonce).not.toBe('original-nonce');
            expect(sent[0]._type).toBe(messageType.CUSTOM_REQUEST);
        });

        it('IPCMessage.reply() does not duplicate payload keys at top-level and rejects null', async () => {
            const sent: any[] = [];
            const mockInstance = {
                send: jest.fn(async m => {
                    sent.push(m);
                    return m;
                }),
            } as any;

            const ipcMsg = new IPCMessage(mockInstance, { nonce: 'req-123', _type: messageType.CUSTOM_REQUEST });
            await expect(ipcMsg.reply(null as any)).rejects.toThrow(TypeError);

            await ipcMsg.reply({ secretKey: 'abc', count: 5 });
            expect(sent).toHaveLength(1);
            expect(sent[0]).toEqual({
                _type: messageType.CUSTOM_REPLY,
                nonce: 'req-123',
                _result: { secretKey: 'abc', count: 5 },
            });
            expect(sent[0].secretKey).toBeUndefined();
            expect(sent[0].count).toBeUndefined();
        });
    });

    describe('Queue.ts', () => {
        it('Queue.start() in auto: true skips trailing delay after last item and pauses/resumes without skipping items', async () => {
            const queue = new Queue({ auto: true, timeout: 10 });
            const executed: number[] = [];

            queue.add({
                run: async () => {
                    executed.push(1);
                    queue.stop();
                },
                args: [],
                timeout: 10,
            });
            queue.add({
                run: async () => {
                    executed.push(2);
                },
                args: [],
                // Huge timeout on last item must NOT be waited because it is the last item
                timeout: 5000,
            });

            const startTime = Date.now();
            const startPromise = queue.start();

            // Wait briefly for item 1 to run and pause the queue
            await new Promise(r => setTimeout(r, 40));
            expect(executed).toEqual([1]);
            expect(queue.paused).toBe(true);

            queue.resume();
            await startPromise;
            const elapsed = Date.now() - startTime;

            expect(executed).toEqual([1, 2]);
            expect(elapsed).toBeLessThan(1000);
        });

        it('Queue.start() in auto: false resolves when next() drains the queue', async () => {
            const queue = new Queue({ auto: false, timeout: 10 });
            const executed: string[] = [];

            queue.add({ run: async () => executed.push('a'), args: [], timeout: 10 });
            queue.add({ run: async () => executed.push('b'), args: [], timeout: 10 });

            let finished = false;
            const startPromise = queue.start().then(res => {
                finished = true;
                return res;
            });

            await queue.next();
            expect(executed).toEqual(['a']);
            expect(finished).toBe(false);

            await queue.next();
            expect(executed).toEqual(['a', 'b']);

            await expect(startPromise).resolves.toBe('Queue finished');
            expect(finished).toBe(true);
        });
    });

    describe('PromiseHandler.ts', () => {
        it('clamps timeout > 2147483647 (e.g. Infinity) without TimeoutOverflowWarning or immediate rejection', async () => {
            const handler = new PromiseHandler();
            const warnSpy = jest.spyOn(process, 'emitWarning').mockImplementation(() => {});

            let rejectedEarly = false;
            const p = handler.create({ nonce: 'inf-nonce' }, { timeout: Infinity }).catch(err => {
                rejectedEarly = true;
                throw err;
            });

            await new Promise(r => setTimeout(r, 25));
            expect(rejectedEarly).toBe(false);
            expect(warnSpy).not.toHaveBeenCalled();

            warnSpy.mockRestore();
            handler.rejectAll('cleanup');
            await expect(p).rejects.toThrow('Operation cancelled: cleanup');
        });

        it('handles string _error in resolve()', async () => {
            const handler = new PromiseHandler();
            const p = handler.create({ nonce: 'str-err-nonce' }, { timeout: 5000 });

            handler.resolve({
                nonce: 'str-err-nonce',
                _error: 'plain string error' as any,
                _result: undefined,
            });

            await expect(p).rejects.toThrow('plain string error');
        });
    });

    describe('Child.ts', () => {
        it('merges clusterData with env and preserves uid: 0 and timeout: 0', () => {
            const child = new Child(DUMMY_WORKER, {
                clusterData: { CLUSTER: '0', FROM_CLUSTER: 'yes' },
                env: { FROM_ENV: 'yes', CLUSTER: 'override' },
                uid: 0,
                timeout: 0,
            });

            expect(child.processOptions.env).toEqual({
                CLUSTER: 'override',
                FROM_CLUSTER: 'yes',
                FROM_ENV: 'yes',
            });
            expect(child.processOptions.uid).toBe(0);
            expect(child.processOptions.timeout).toBe(0);
        });
    });

    describe('ClusterManager.ts', () => {
        it('_performOnClusters returns unwrapped value for { cluster: number }', async () => {
            const manager = new ClusterManager(DUMMY_WORKER, { totalClusters: 1, totalShards: 2, token: 'test' });
            const mockCluster = {
                id: 0,
                shardList: [0, 1],
                eval: jest.fn(async () => 42),
            } as any;
            manager.clusters.set(0, mockCluster);

            const result = await manager.broadcastEval('1 + 1', { cluster: 0 });
            expect(result).toBe(42);
            expect(mockCluster.eval).toHaveBeenCalledTimes(1);
        });

        it('broadcastEval with unknown shard rejects with CLUSTERING_SHARD_NOT_FOUND instead of running on all clusters', async () => {
            const manager = new ClusterManager(DUMMY_WORKER, { totalClusters: 1, totalShards: 2, token: 'test' });
            const mockCluster = {
                id: 0,
                shardList: [0, 1],
                eval: jest.fn(async () => 99),
            } as any;
            manager.clusters.set(0, mockCluster);

            await expect(manager.broadcastEval('1 + 1', { shard: 99 })).rejects.toThrow(
                'CLUSTERING_SHARD_NOT_FOUND',
            );
            expect(mockCluster.eval).not.toHaveBeenCalled();
        });

        it('respawnAll() does not mutate spawnOptions.delay', async () => {
            const manager = new ClusterManager(DUMMY_WORKER, {
                totalClusters: 1,
                totalShards: 1,
                token: 'test',
                spawnOptions: { delay: 750, timeout: 1000 },
            });

            await manager.respawnAll({ clusterDelay: 0, respawnDelay: 0 });
            expect(manager.spawnOptions.delay).toBe(750);
        });

        it('extend() throws NO_PLUGINS_PROVIDED when called with 0 arguments', () => {
            const manager = new ClusterManager(DUMMY_WORKER, { totalClusters: 1, totalShards: 1, token: 'test' });
            expect(() => manager.extend()).toThrow('NO_PLUGINS_PROVIDED');
        });
    });

    describe('ClusterClient.ts', () => {
        const originalEnv = { ...process.env };

        afterEach(() => {
            process.env = { ...originalEnv };
        });

        function createMockClusterClient() {
            process.env.SHARDING_MANAGER = 'true';
            process.env.CLUSTER_MANAGER_MODE = 'process';
            process.env.CLUSTER = '0';
            process.env.CLUSTER_COUNT = '1';
            process.env.SHARD_LIST = '0';
            process.env.TOTAL_SHARDS = '1';
            process.env.MAINTENANCE = 'true';
            return new ClusterClient({} as any);
        }

        it('triggerClusterReady() is idempotent and only emits ready once', () => {
            const client = createMockClusterClient();
            const onReady = jest.fn();
            client.on('ready', onReady);

            expect(client.triggerClusterReady()).toBe(true);
            expect(client.triggerClusterReady()).toBe(false);
            expect(onReady).toHaveBeenCalledTimes(1);
        });

        it('evalOnManager does not mutate caller options', async () => {
            const client = createMockClusterClient();
            const broadcastSpy = jest.spyOn(client, 'broadcastEval').mockResolvedValue('ok' as any);
            const callerOptions = { timeout: 2500 };

            const res = await client.evalOnManager('process.uptime()', callerOptions);
            expect(res).toBe('ok');
            expect(callerOptions).toEqual({ timeout: 2500 });
            expect(Object.prototype.hasOwnProperty.call(callerOptions, '_type')).toBe(false);
            expect(broadcastSpy).toHaveBeenCalledWith('process.uptime()', {
                timeout: 2500,
                _type: messageType.CLIENT_MANAGER_EVAL_REQUEST,
            });
            broadcastSpy.mockRestore();
        });
    });

    describe('ReCluster.ts', () => {
        it('concurrent recluster.start() throws and resets onProgress on error', async () => {
            const manager = new ClusterManager(DUMMY_WORKER, { totalClusters: 1, totalShards: 1, token: 'test' });
            const recluster = new ReClusterManager();
            recluster.build(manager);

            // Stub _start to hold the lock until we resolve it
            let releaseStart!: () => void;
            const startGate = new Promise<void>(resolve => {
                releaseStart = resolve;
            });
            jest.spyOn(recluster as any, '_start').mockImplementation(async () => {
                await startGate;
                throw new Error('simulated recluster failure');
            });

            const warnSpy = jest.spyOn(process, 'emitWarning').mockImplementation(() => {});

            const firstRun = recluster.start({ totalShards: 1, totalClusters: 1 });
            expect(recluster.onProgress).toBe(true);

            await expect(recluster.start({ totalShards: 1, totalClusters: 1 })).rejects.toThrow(
                'Zero Downtime Reclustering is already in progress',
            );

            releaseStart();
            await expect(firstRun).rejects.toThrow('simulated recluster failure');
            expect(recluster.onProgress).toBe(false);

            warnSpy.mockRestore();
        });
    });

    describe('HeartbeatSystem.ts', () => {
        it('HeartbeatManager.stop() increments cluster.restarts.current and does not mutate caller options', () => {
            const callerOptions = { interval: 5000 };
            const heartbeatManager = new HeartbeatManager(callerOptions);

            expect(callerOptions).toEqual({ interval: 5000 });
            expect(Object.prototype.hasOwnProperty.call(callerOptions, 'maxMissedHeartbeats')).toBe(false);

            const mockCluster = {
                id: 0,
                restarts: {
                    current: 0,
                    max: 3,
                    append() {
                        this.current++;
                    },
                },
                respawn: jest.fn().mockResolvedValue(undefined),
            } as any;

            const fakeHeartbeat = { stop: jest.fn() } as any;
            heartbeatManager.clusters.set(0, fakeHeartbeat);

            heartbeatManager.stop(mockCluster, 'missed heartbeats');

            expect(fakeHeartbeat.stop).toHaveBeenCalledTimes(1);
            expect(heartbeatManager.clusters.has(0)).toBe(false);
            expect(mockCluster.restarts.current).toBe(1);
            expect(mockCluster.respawn).toHaveBeenCalledTimes(1);
        });
    });

    describe('AutoResharderSystem.ts', () => {
        it('AutoResharderClusterClient start()/stop()/started state works properly and default sendDataFunction counts guilds per shard', async () => {
            const sentMessages: any[] = [];
            const mockClusterClient = {
                id: 0,
                info: { SHARD_LIST: [0, 1, 2] },
                send: jest.fn(async msg => {
                    sentMessages.push(msg);
                    return msg;
                }),
                client: {
                    guilds: {
                        cache: new Map([
                            ['g1', { shardId: 0 }],
                            ['g2', { shardId: 0 }],
                            ['g3', { shardId: 2 }],
                        ]),
                    },
                },
            } as any;

            const resharderClient = new AutoResharderClusterClient(mockClusterClient, {
                sendDataIntervalMS: 60000,
            });

            // Wait for constructor's async initialize() to mark started = true
            await new Promise(r => setTimeout(r, 10));

            expect(() => resharderClient.start()).toThrow('Already started');

            expect(resharderClient.stop()).toBe(true);
            expect(() => resharderClient.stop()).toThrow('Not running!');

            // Test default sendDataFunction via start(..., true)
            await expect(resharderClient.start(undefined, true)).resolves.toBe(true);
            expect(sentMessages).toHaveLength(1);
            expect(sentMessages[0].data).toEqual({
                clusterId: 0,
                shardData: [
                    { shardId: 0, guildCount: 2 },
                    { shardId: 1, guildCount: 0 },
                    { shardId: 2, guildCount: 1 },
                ],
            });

            // Clean up interval
            expect(resharderClient.stop()).toBe(true);
        });
    });
});
