import {
	arraysAreTheSame, Cluster, ClusterClient, ClusterManager, DjsDiscordClient, fetchRecommendedShards,
	messageType
} from "../";

export interface AutoResharderSendData {
    clusterId: number;
    shardData: {
        shardId: number;
        guildCount: number;
    }[];
}

interface sendDataMessage {
    data: AutoResharderSendData;
    _type: messageType;
}

interface AutoResharderClusterClientOptions {
    /**
     * How often to send the data (the faster the bot grows, the more often you should send the data)
     * @default 60e3
     */
    sendDataIntervalMS: number;
    /**
     * Function to send the required Data for the AUTORESHARDING
     * @param cluster
     * @returns sendData can be either sync or async
     *
     * @example
     * ```ts
     * sendDataFunction: (cluster:ClusterClient<DjsDiscordClient>) => {
     *       return {
     *           clusterId: cluster.id,
     *           shardData: cluster.info.SHARD_LIST.map(shardId => ({ shardId, guildCount: cluster.client.guilds.cache.filter(g => g.shardId === shardId).size }))
     *       }
     * }
     * ```
     */
    sendDataFunction: (
        cluster: ClusterClient<DjsDiscordClient>,
    ) => Promise<AutoResharderSendData> | AutoResharderSendData;
    debug?: boolean;
}

interface AutoResharderManagerOptions {
    /**
     * How many shards to be set per cluster
     */
    ShardsPerCluster: number | 'useManagerOption';
    /**
     * This Number declares how many new shards should spawn.
     * if set to 1500 it aims to create as many shards that on avg. per shard 1500 guilds are set
     * If set to "auto" it uses the recommendation amount of discord-gateway.
     * If set to "auto" then MaxGuildsPerShard must be at least 2000
    */
    MinGuildsPerShard: 'auto' | number;
    /** If this number is reached, autoresharding starts */
    MaxGuildsPerShard: number;
    /** Restart Options for reclustering */
    restartOptions?: {
        /** The restartMode of the clusterManager, gracefulSwitch = waits until all new clusters have spawned with maintenance mode, rolling = Once the Cluster is Ready, the old cluster will be killed  */
        restartMode?: 'gracefulSwitch' | 'rolling';
        /** The delay to wait between each cluster spawn */
        delay?: number;
        /** The readyTimeout to wait until the cluster spawn promise is rejected */
        timeout?: number;
    };
    debug?: boolean;
}

export class AutoResharderClusterClient {
    private clusterClient: ClusterClient<DjsDiscordClient>;
    /** The Options of the AutoResharderClusterClient */
    private options: AutoResharderClusterClientOptions = {
        sendDataIntervalMS: 60e3,
        debug: false,
        sendDataFunction: (cluster: ClusterClient<DjsDiscordClient>) => {
            const guildCounts = new Map<number, number>();
            for (const guild of cluster.client.guilds.cache.values()) {
                guildCounts.set(guild.shardId, (guildCounts.get(guild.shardId) ?? 0) + 1);
            }
            return {
                clusterId: cluster.id,
                shardData: cluster.info.SHARD_LIST.map(shardId => ({
                    shardId,
                    guildCount: guildCounts.get(shardId) ?? 0,
                })),
            };
        },
    };
    /** The Stored Interval */
    private interval: NodeJS.Timeout | null = null;
    /** Wether it is running or not */
    private started = false;

    /**
     * The Cluster client and what it shold contain
     * @param {ClusterClient<DjsDiscordClient>} clusterClient
     * @param {Partial<AutoResharderClusterClientOptions>} [options] the Optional options
     * @param {(cluster:ClusterClient<DjsDiscordClient>) => Promise<AutoResharderSendData> | AutoResharderSendData} options.sendDataFunction Get the relevant data (custom function if you don't use smt like djs, then provide it!)
     * @example
     * ```ts
     * client.cluster = new ClusterManager(client);
     * new AutoResharderClusterClient(client.cluster, {
     *   // optional. Default is 60e3 which sends every minute the data / cluster
     *   sendDataIntervalMS: 60e3,
     *   // optional. Default is a valid function for discord.js Client's
     *   sendDataFunction: (cluster:ClusterClient<DjsDiscordClient>) => {
     *       return {
     *           clusterId: cluster.id,
     *           shardData: cluster.info.SHARD_LIST.map(shardId => ({ shardId, guildCount: cluster.client.guilds.cache.filter(g => g.shardId === shardId).size }))
     *       }
     *   }
     * });
     * ```
     */
    constructor(clusterClient: ClusterClient<DjsDiscordClient>, options?: Partial<AutoResharderClusterClientOptions>) {
        this.clusterClient = clusterClient;
        this.options = {
            ...this.options,
            ...options,
        };
        this.validate();
        this.initialize();
    }
    private validate() {
        if (
            typeof this.clusterClient !== 'object' ||
            typeof this.clusterClient.id !== 'number' ||
            typeof this.clusterClient.info !== 'object' ||
            !Array.isArray(this.clusterClient.info.SHARD_LIST) ||
            typeof this.clusterClient.send !== 'function'
        )
            throw new SyntaxError(
                'clusterClient must be provided with a valid clusterId, send function and info.SHARD_LISt',
            );
        if (typeof this.options.sendDataIntervalMS !== 'number' || this.options.sendDataIntervalMS < 1000)
            throw new SyntaxError('CLIENT_AutoResharderOptions.sendDataIntervalMS must be a number >= 1000');
        if (typeof this.options.sendDataFunction !== 'function')
            throw new SyntaxError(
                'CLIENT_AutoResharderOptions.sendDataFunction must be a function to return the sendData: { clusterId: number, shardData: { shardId: number; guildCount; number }[] }',
            );
    }

    /**
     * Stops the Function and interval
     * @returns
     */
    public stop() {
        // clear the interval just to be sure
        if (this.interval) {
            clearInterval(this.interval);
            this.interval = null;
        }
        if (this.started === false) throw new Error('Not running!');
        this.started = false;
        return true;
    }

    /**
     * Start it manually after you stopped it (on initialization it automatically starts the function)
     * @param newOptions
     * @param executeSendData Wether it should send the data immediately or as normal: after the interval is reached.
     * @returns
     */
    public start(newOptions?: Partial<AutoResharderClusterClientOptions>, executeSendData = false) {
        if (this.started === true) throw new Error('Already started');

        // overide the options
        this.options = {
            ...this.options,
            ...newOptions,
        };
        this.validate();

        return this.initialize(executeSendData);
    }

    /**
     * Restart the function and interval, if needed
     * @param newOptions Optinally change the options to your new options
     * @param executeSendData Wether it should send the data immediately or as normal: after the interval is reached.
     * @returns
     */
    public reStart(newOptions?: Partial<AutoResharderClusterClientOptions>, executeSendData = false) {
        // clear the interval just to be sure
        if (this.interval) {
            clearInterval(this.interval);
            this.interval = null;
        }
        this.started = false;

        // overide the options
        this.options = {
            ...this.options,
            ...newOptions,
        };
        this.validate();

        return this.initialize(executeSendData);
    }
    /**
     * Initializes the interval
     * @param executeSendData Wether it should send the data immediately or as normal: after the interval is reached.
     * @returns
     */
    private async initialize(executeSendData = false) {
        // if interval exists
        if (this.interval) clearInterval(this.interval);

        if (executeSendData === true) {
            await this.sendData();
        }

        this.interval = setInterval(() => {
            this.sendData().catch(err => {
                if (this.options.debug) console.error(err);
            });
        }, this.options.sendDataIntervalMS);
        this.started = true;

        return true;
    }

    private async sendData() {
        this.validate();

        const sendData = await this.options.sendDataFunction(this.clusterClient);

        if (
            typeof sendData !== 'object' ||
            typeof sendData.clusterId !== 'number' ||
            sendData.clusterId < 0 ||
            !Array.isArray(sendData.shardData) ||
            sendData.shardData.some(
                v =>
                    typeof v.guildCount !== 'number' ||
                    v.guildCount < 0 ||
                    typeof v.shardId !== 'number' ||
                    v.shardId < 0,
            )
        )
            throw new SyntaxError(
                'Invalid sendData, must be like this: { clusterId: number, shardData: { shardId: number; guildCount; number }[] }',
            );

        if (this.options.debug === true)
            console.debug(` CLIENT-AUTORESHARDER :: Sending Data for Cluster #${sendData.clusterId}`);

        return await this.clusterClient.send({
            _type: messageType.CLIENT_AUTORESHARDER_SENDDATA,
            data: sendData,
        } as sendDataMessage);
    }
}

export class AutoResharderManager {
    public name: 'autoresharder';
    private manager?: ClusterManager;
    private clustersListening = new WeakSet<Cluster>();
    public clusterDatas: AutoResharderSendData[] = [];
    public options: AutoResharderManagerOptions = {
        ShardsPerCluster: 'useManagerOption',
        MinGuildsPerShard: 1500,
        MaxGuildsPerShard: 2400,
        restartOptions: {
            restartMode: 'gracefulSwitch',
            delay: 7e3,
            timeout: -1,
        },
        debug: false,
    };
    public isReClustering = false;
    /**
     * @param options The options when to reshard etc.
     * @example
     *
     * ```ts
     * manager.extend(new AutoResharderManager({
     *    ShardsPerCluster: 'useManagerOption',
     *    MinGuildsPerShard: 1500,
     *    MaxGuildsPerShard: 2400,
     *    restartOptions: {
     *        restartMode: 'gracefulSwitch',
     *        delay: 7e3,
     *        timeout: -1,
     *    },
     *    debug: true,
     *  }))
     * ```
     */
    constructor(options?: Partial<AutoResharderManagerOptions>) {
        this.name = 'autoresharder';
        this.options = {
            ...this.options,
            ...options ,
            restartOptions: {
                ...this.options.restartOptions,
                ...options?.restartOptions,
            },
        };
    }
    build(manager: ClusterManager) {
        process.emitWarning(
            'AutoResharder is experimental and unmaintained. Dynamic resharding without standalone Gateway proxying (@discordjs/ws) can exceed Discord Gateway Identify rate limits and cause session invalidation.',
            {
                code: 'AUTORESHARDER_DEPRECATION_WARNING',
                detail: 'Consider migrating to an independent Gateway layer for large-scale shard scaling.',
            },
        );
        manager[this.name] = this;
        this.manager = manager;

        this.validate();
        this.initialize();

        return this;
    }
    public async checkReCluster() {
        if (!this.manager) throw new Error('Manager is missing on AutoResharderManager');
        // check for cross-hosting max cluster amount
        if (this.clusterDatas.length < this.manager.clusters.size) {
            if (this.options.debug === true)
                console.debug('MANAGER-AUTORESHARDER :: Not all cluster data(s) reached yet');
            return;
        }

        if (this.isReClustering === true) {
            if (this.options.debug === true) console.debug('MANAGER-AUTORESHARDER :: Already re-sharding');
            return;
        }

        if (!arraysAreTheSame(Array.from(Array(this.manager.totalShards).keys()), this.manager.shardList)) {
            throw new RangeError(
                "It seems that you are using 'discord-cross-hosting' or a custom shardList specification. With either of those you can't run this plugin (yet)",
            );
        }

        const reachedCluster = this.clusterDatas.find(v =>
            v?.shardData.some(x => x && x.guildCount >= this.options.MaxGuildsPerShard),
        );
        if (reachedCluster) {
            if (typeof this.manager.recluster === 'undefined')
                throw new RangeError('ClusterManager must be extended with the ReCluster Plugin!');
            this.isReClustering = true;

            try {
                /**
                 * The newshards needed amount, calculates based on what you provide for MinGuildsPerShard and MaxGuildsPerShard
                 * If 1 shard of all clusters >= MaxGuildsPerShard -> RESHARD!
                 * It trys to make so many shards, that on avg. every shard has MinGuildsPerShard aka: totalGuilds / MinGuildsPerShard should be equal to the amount of new shards
                 * However the math isn't possible for every situation like that
                 * That's why it's done differently:
                 * It sums up all guilds from the clusterData, devides it with the minguildscount and ceils it to the next round numebr
                 *
                 * But then due to possible data problems, it also checks wether the shard amount is bigger than the current, if not the current get's raised by 20% and ceiled to the next rounded number to increase it nonetheless
                 */
                const newShardsCount =
                    this.options.MinGuildsPerShard === 'auto'
                        ? await fetchRecommendedShards(this.manager.token as string)
                        : Math.ceil(
                              this.clusterDatas
                                  .flatMap(v => v?.shardData)
                                  .filter(d => d !== undefined)
                                  .reduce((a, b) => (!isNaN(b?.guildCount) ? b?.guildCount : 0) + (a || 0), 0) /
                                  this.options.MinGuildsPerShard,
                          );
                const realShardCount =
                    newShardsCount > this.manager.totalShards ? newShardsCount : Math.ceil(this.manager.totalShards * 1.2);
                if (this.options.debug) {
                    const sortedShards = [...reachedCluster.shardData].sort((a, b) => b.guildCount - a.guildCount);
                    console.debug(
                        `MANAGER-AUTORESHARDER :: Reclustering from [${
                            this.manager.totalShards
                        } Shards] to [${realShardCount} Shards], becaused Cluster #${reachedCluster.clusterId} reached ${
                            sortedShards[0]?.guildCount
                        } Guilds on 1 Shard: ${sortedShards
                            .map(x => `[Shard #${x.shardId} - ${x.guildCount} Guilds]`)
                            .join(' - ')}`,
                    );
                }

                const finalShardsPerCluster =
                    this.options.ShardsPerCluster === 'useManagerOption'
                        ? this.manager.shardsPerClusters ||
                          Math.ceil(this.manager.shardList.length / this.manager.totalClusters)
                        : this.options.ShardsPerCluster;

                const data = await this.manager.recluster.start({
                    ...this.options.restartOptions,
                    shardsPerClusters: finalShardsPerCluster,
                    totalShards: realShardCount,
                    totalClusters: Math.ceil(realShardCount / finalShardsPerCluster),
                    shardList: Array.from(Array(realShardCount).keys()),
                });

                this.clusterDatas = [];
                if (this.options.debug === true)
                    console.debug(
                        `MANAGER-AUTORESHARDER :: Finished Autoresharding with following data from Manager.Reclustering:`,
                        data,
                    );
            } finally {
                this.isReClustering = false;
            }
        }
    }
    public getData(clusterData: AutoResharderSendData) {
        const index = this.clusterDatas.findIndex(v => v && v.clusterId === clusterData.clusterId);
        if (index < 0) this.clusterDatas.push(clusterData);
        else this.clusterDatas[index] = clusterData;

        if (this.options.debug === true)
            console.debug(
                `MANAGER-AUTORESHARDER :: Reached sendData of Cluster #${clusterData.clusterId} for:`,
                clusterData,
            );
        this.checkReCluster().catch(err => this.manager?.emit('error', err));
        return;
    }
    private initialize() {
        if (!this.manager) throw new Error('Manager is missing on AutoResharderManager');
        try {
            this.manager.on('clusterCreate', cluster => {
                if (this.clustersListening.has(cluster)) {
                    return;
                }
                this.clustersListening.add(cluster);
                cluster.on('message', message => {
                    if (typeof message !== 'object' || !message) return;

                    const msg = ('raw' in message ? message.raw : message) as sendDataMessage;
                    if (msg._type !== messageType.CLIENT_AUTORESHARDER_SENDDATA) return;

                    this.getData(msg.data);
                });
            });
        } catch (e) {
            console.error(e);
        }
    }
    private validate() {
        if (!this.manager) throw new Error('Manager is missing on AutoResharderManager');
        if (typeof this.options.ShardsPerCluster === 'string' && this.options.ShardsPerCluster !== 'useManagerOption')
            throw new SyntaxError("AutoResharderManagerOptions.ShardsPerCluster must be 'useManagerOption' or a number >= 1",);
        else if (this.options.ShardsPerCluster !== 'useManagerOption' && (typeof this.options.ShardsPerCluster !== 'number' || this.options.ShardsPerCluster < 1))
            throw new SyntaxError("AutoResharderManagerOptions.ShardsPerCluster must be 'useManagerOption' or a number >= 1",);
        if (typeof this.options.MinGuildsPerShard === 'string' && this.options.MinGuildsPerShard !== 'auto')
            throw new SyntaxError("AutoResharderManagerOptions.MinGuildsPerShard must be 'auto' or a number >= 500");
        else if (this.options.MinGuildsPerShard !== 'auto' && (typeof this.options.MinGuildsPerShard !== 'number' || this.options.MinGuildsPerShard < 500))
            throw new SyntaxError("AutoResharderManagerOptions.MinGuildsPerShard must be 'auto' or a number >= 500");
        if (
            typeof this.options.MaxGuildsPerShard !== 'number' ||
            (typeof this.options.MinGuildsPerShard === 'number' &&
                this.options.MaxGuildsPerShard <= this.options.MinGuildsPerShard) ||
            this.options.MaxGuildsPerShard > 2500
        )
            throw new SyntaxError(
                'AutoResharderManagerOptions.MaxGuildsPerShard must be higher than AutoResharderManagerOptions.MinGuildsPerShard and <= 2500',
            );
        if (typeof this.manager.recluster === 'undefined')
            throw new RangeError('ClusterManager must be extended with the ReCluster Plugin!');
        if (
            typeof this.options.MinGuildsPerShard === 'string' &&
            this.options.MinGuildsPerShard === 'auto' &&
            this.options.MaxGuildsPerShard <= 2000
        )
            throw new RangeError(
                "If AutoResharderManagerOptions.MinGuildsPerShard is set to 'auto' than AutoResharderManagerOptions.MaxGuildsPerShard must be a number > 2000",
            );
    }
}
