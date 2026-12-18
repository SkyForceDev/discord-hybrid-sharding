import { Cluster } from "../Core/Cluster";
import { ClusterManager } from "../Core/ClusterManager";
import { chunkArray, fetchRecommendedShards } from "../Util/Util";

export type ReClusterRestartMode = 'gracefulSwitch' | 'rolling';

export interface ReClusterOptions {
    /** The delay to wait between each cluster spawn */
    delay?: number;
    /** The readyTimeout to wait until the cluster spawn promise is rejected*/
    timeout?: number;
    /** The new totalShards of the bot*/
    totalShards?: number | 'auto';
    /** The amount of totalClusters to spread the shards over all clusters */
    totalClusters?: number;
    /** The amount of shards per cluster */
    shardsPerClusters?: number;
    /** The shardList chunked over the clusters */
    shardList?: number[];
    /** The new shardList of the Cluster Manager */
    shardClusterList?: number[][];
    /** The restartMode of the clusterManager, gracefulSwitch = waits until all new clusters have spawned with maintenance mode, rolling = Once the Cluster is Ready, the old cluster will be killed*/
    restartMode?: ReClusterRestartMode;
}

export class ReClusterManager {
    options: ReClusterOptions;
    name: 'recluster';
    onProgress: boolean;
    manager?: ClusterManager;
    constructor(options?: ReClusterOptions) {
        if (!options) this.options = {};
        else this.options = options;
        this.name = 'recluster';
        this.onProgress = false;
    }
    build(manager: ClusterManager) {
        manager[this.name] = this;
        this.manager = manager;
        return this;
    }

    /**
     * Execute a Zero Downtime Restart on all Clusters with an updated totalShards (count) or a scheduled restart.
     * @param options
     * @param options.delay
     * @param options.timeout
     * @param options.totalShards
     * @param options.totalClusters
     * @param options.shardsPerClusters
     * @param options.shardClusterList
     * @param options.shardList
     * @param options.restartMode
     */
    public async start(options?: ReClusterOptions) {
        if (this.onProgress) throw new Error('Zero Downtime Reclustering is already in progress');
        if (!this.manager) throw new Error('Manager is missing on ReClusterManager');

        const mergedOptions: ReClusterOptions = {
            ...this.options,
            ...options,
        };
        const {
            delay,
            timeout,
            totalClusters,
            shardsPerClusters,
            shardClusterList,
            shardList = this.manager.shardList,
            restartMode = 'gracefulSwitch',
        } = mergedOptions;
        let totalShards = mergedOptions.totalShards;

        this.onProgress = true;
        try {

        process.emitWarning(
            'ReCluster rolling/graceful restarts cause simultaneous Discord Gateway sessions for identical shard IDs. ' +
            'Discord terminates duplicate sessions (Opcode 7 / 4000), triggering reconnect storms and duplicated event execution ' +
            'unless a standalone Gateway layer (@discordjs/ws or Gateway proxy) is used.',
            {
                code: 'DISCORD_GATEWAY_SESSION_COLLISION_RISK',
                detail: 'Running rolling reclustering with monolithic Gateway clients violates Discord single-session-per-shard constraints.',
            },
        );
        this.manager._debug('[WARNING][ReClustering] Rolling/graceful restarts risk Discord Gateway session collisions and reconnect storms when using monolithic client gateway connections.');
        if (totalShards !== undefined) {
            if (totalShards === 'auto' || totalShards === -1) {
                if (!this.manager.token)
                    throw new Error('Token must be defined on manager, when totalShards is set on auto');
                totalShards = await fetchRecommendedShards(this.manager.token);
            } else if (typeof totalShards !== 'number' || !Number.isInteger(totalShards) || totalShards < 1) {
                throw new RangeError('totalShards must be "auto", -1, or a positive integer >= 1');
            }
            this.manager.totalShards = totalShards;
        }
        if (totalClusters !== undefined) this.manager.totalClusters = totalClusters;
        if (shardsPerClusters !== undefined) {
            this.manager.shardsPerClusters = shardsPerClusters;
            this.manager.totalClusters = Math.ceil(this.manager.totalShards / this.manager.shardsPerClusters);
        }
        if (this.manager.totalClusters <= 0 || !Number.isInteger(this.manager.totalClusters)) {
            throw new RangeError('totalClusters must be a positive integer > 0 (did you call recluster.start() before manager.spawn()?)');
        }

        if (shardList && shardList.length > 0) this.manager.shardList = shardList;
        else this.manager.shardList = Array.from(Array(this.manager.totalShards).keys());
        if (shardClusterList) this.manager.shardClusterList = shardClusterList;
        else
            this.manager.shardClusterList = chunkArray(
                this.manager.shardList,
                Math.ceil(this.manager.shardList.length / this.manager.totalClusters),
            );

        if (this.manager.shardClusterList.length !== this.manager.totalClusters) {
            this.manager.totalClusters = this.manager.shardClusterList.length;
        }
        this.manager._debug(
            [
                '[↻][ReClustering] Starting... Zerodowntime Reclustering',
                `├── Mode: ${restartMode}`,
                `├── Total Shards: ${this.manager.totalShards}`,
                `├── Total Clusters: ${this.manager.totalClusters}`,
                `├── Shards Per Cluster: ${this.manager.shardsPerClusters}`,
                `├── Shard Cluster List: ${this.manager.shardClusterList.join(', ')}`,
                `└── Shard List: ${this.manager.shardList.join(', ')}`,
            ].join('\n'),
        );
        return await this._start({ restartMode, timeout, delay });
        } finally {
            this.onProgress = false;
            delete process.env.MAINTENANCE;
        }
    }

    /**
     * @param options
     * @param options.delay The delay to wait between each cluster spawn
     * @param options.timeout The readyTimeout to wait until the cluster spawn promise is rejected
     * @param options.restartMode The restartMode of the clusterManager, gracefulSwitch = waits until all new clusters have spawned with maintenance mode, rolling = Once the Cluster is Ready, the old cluster will be killed
     */
    public async _start({ restartMode = 'gracefulSwitch', timeout = 30000 * 6, delay = 7000 }) {
        if (!this.manager) throw new Error('Manager is missing on ReClusterManager');
        this.onProgress = true;
        process.env.MAINTENANCE = 'recluster';
        const newClusters: Map<number, Cluster> = new Map();
        const oldClusters: Map<number, Cluster> = new Map();
        try {
            this.manager.triggerMaintenance('recluster');
            this.manager._debug('[↻][ReClustering] Enabling Maintenance Mode on all clusters');

            const switchClusterAfterReady = restartMode === 'rolling'; //gracefulSwitch, spawn all clusters and kill all old clusters, when new clusters are ready

            Array.from(this.manager.clusters.values()).forEach(cluster => {
                oldClusters.set(cluster.id, cluster);
            });
            for (let i = 0; i < this.manager.totalClusters; i++) {
                const length =
                    this.manager.shardClusterList[i]?.length || this.manager.totalShards / this.manager.totalClusters;
                const clusterId = this.manager.clusterList[i] ?? i;
                const readyTimeout = timeout !== -1 ? timeout + delay * length : timeout;
                const spawnDelay = delay * length;
                this.manager.queue.add({
                    run: (...a) => {
                        if (!this.manager) throw new Error('Manager is missing on ReClusterManager');
                        const cluster = this.manager.createCluster(
                            clusterId,
                            this.manager.shardClusterList[i] as number[],
                            this.manager.totalShards,
                            true,
                        );
                        newClusters.set(clusterId, cluster);
                        this.manager._debug(`[↻][ReClustering][${clusterId}] Spawning... Cluster`);
                        return cluster.spawn(...a).then(c => {
                            if (!this.manager) throw new Error('Manager is missing on ReClusterManager');
                            this.manager._debug(`[↻][ReClustering][${clusterId}] Cluster Ready`);
                            if (switchClusterAfterReady) {
                                const oldCluster = this.manager.clusters.get(clusterId);
                                if (oldCluster) {
                                    oldCluster.kill({ force: true, reason: 'reclustering' });
                                    oldClusters.delete(clusterId);
                                }
                                this.manager.clusters.set(clusterId, cluster);
                                cluster.triggerMaintenance(undefined);
                                this.manager._debug(
                                    `[↻][ReClustering][${clusterId}] Switched OldCluster to NewCluster and exited Maintenance Mode`,
                                );
                            }
                            return c;
                        });
                    },
                    args: [readyTimeout],
                    timeout: spawnDelay,
                });
            }
            await this.manager.queue.start();
            if (!switchClusterAfterReady) {
                this.manager._debug(
                    '[↻][ReClustering] Starting exiting Maintenance Mode on all clusters and killing old clusters',
                );
                for (let i = 0; i < this.manager.totalClusters; i++) {
                    const clusterId = this.manager.clusterList[i] ?? i;
                    const cluster = newClusters.get(clusterId);
                    if (!cluster) continue;
                    const oldCluster = oldClusters.get(clusterId);
                    if (oldCluster) {
                        oldCluster.kill({ force: true, reason: 'reclustering' });
                        oldClusters.delete(clusterId);
                    }
                    this.manager.clusters.set(clusterId, cluster);
                    cluster.triggerMaintenance();
                    this.manager._debug(
                        `[↻][ReClustering][${clusterId}] Switched OldCluster to NewCluster and exited Maintenance Mode`,
                    );
                }
            }
            if (oldClusters.size) {
                this.manager._debug('[↻][ReClustering] Killing old clusters');
                for (const [id, cluster] of Array.from(oldClusters)) {
                    cluster.kill({ force: true, reason: 'reclustering' });
                    this.manager._debug(`[↻][ReClustering][${id}] Killed OldCluster`);
                    if (!newClusters.has(id)) {
                        this.manager.clusters.delete(id);
                    }
                }
                oldClusters.clear();
            }

            newClusters.clear();
            this.manager._debug('[↻][ReClustering] Finished ReClustering');
            return { success: true };
        } finally {
            this.onProgress = false;
            delete process.env.MAINTENANCE;
        }
    }
}
