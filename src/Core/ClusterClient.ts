import { Serializable } from "child_process";
import EventEmitter from "events";

import { ClusterManager as Manager } from "../Core/ClusterManager";
import { ChildClient } from "../Structures/Child";
import { getInfo } from "../Structures/Data";
import { ClusterClientHandler } from "../Structures/IPCHandler";
import { BaseMessage, IPCMessage, RawMessage } from "../Structures/IPCMessage";
import { PromiseHandler } from "../Structures/PromiseHandler";
import { WorkerClient } from "../Structures/Worker";
import {
	Awaitable, ClusterClientEvents, DjsDiscordClient, evalOptions, SingleClusterEvalOptions, Events, messageType, Serialized
} from "../types/shared";
import { generateNonce } from "../Util/Util";

///communicates between the master workers and the process
export class ClusterClient<DiscordClient = DjsDiscordClient> extends EventEmitter {
    client: DiscordClient;
    mode: 'process' | 'worker';
    shardList: number[];
    queue: { mode: 'auto' | string | undefined };
    maintenance: string | undefined | Boolean;
    ready: boolean;
    process: ChildClient | WorkerClient | null;
    messageHandler: ClusterClientHandler<DiscordClient>;
    promise: PromiseHandler;
    private _clusterReadyEmitted = false;
    constructor(client: DiscordClient) {
        super();
        /**
         * Client for the Cluster
         */
        this.client = client;

        /**
         * Mode the Cluster was spawned with
         */
        this.mode = this.info.CLUSTER_MANAGER_MODE;
        const mode = this.mode;

        /**
         * Shard list with a number of shard ids
         */
        this.shardList = this.info.SHARD_LIST;

        /**
         * If the Cluster is spawned automatically or with an own controller
         */
        this.queue = {
            mode: this.info.CLUSTER_QUEUE_MODE,
        };

        /**
         * If the Cluster is under maintenance
         */
        this.maintenance = this.info.MAINTENANCE;
        if (this.maintenance === 'undefined' || this.maintenance === 'false') this.maintenance = false;
        if (!this.maintenance) {
            // Wait 100ms so listener can be added
            setTimeout(() => this.triggerClusterReady(), 100);
        }

        this.ready = false;

        this.process = null;

        if (mode === 'process') this.process = new ChildClient();
        else if (mode === 'worker') this.process = new WorkerClient();

        this.messageHandler = new ClusterClientHandler<DiscordClient>(this, this.process);

        this.promise = new PromiseHandler();

        this.process?.ipc?.on('message', this._handleMessage.bind(this));
    }
    /**
     * cluster's id
     */
    public get id() {
        return this.info.CLUSTER;
    }

    /**
     * Array of shard IDs of this client
     * @deprecated use client.cluster.shards for getting a collection of ws shards or client.cluster.shardList for an array of ids
     */
    public get ids() {
        const client = this.client as any;

        // Modern or decoupled gateway structure
        if (client?.ws?.shards) return client.ws.shards;
        if (client?.gateway?.shards) return client.gateway.shards;

        return this.info.SHARD_LIST;
    }

    /**
     * Gateway websocket shards belonging to this client or fallback shard list
     */
    public get shards() {
        const client = this.client as any;

        // Classic Discord.js Client.ws.shards
        if (client?.ws?.shards) {
            return client.ws.shards;
        }

        // Decoupled @discordjs/ws WebSocketManager on client
        if (client?.gateway?.shards) {
            return client.gateway.shards;
        }

        // Direct WebSocketManager (if client itself wraps or is a gateway manager)
        if (client?.shards) {
            return client.shards;
        }

        // Graceful fallback for non-monolithic / decoupled architectures
        return this.info.SHARD_LIST;
    }

    /**
     * Total number of clusters
     */
    public get count() {
        return this.info.CLUSTER_COUNT;
    }
    /**
     * Gets some Info like Cluster_Count, Number, Total shards...
     */
    public get info() {
        return getInfo();
    }
    /**
     * Sends a message to the master process.
     * @fires Cluster#message
     */
    public send(message: Serializable) {
        if (message !== null && typeof message === 'object') message = new BaseMessage(message).toJSON();
        return this.process?.send(message);
    }
    /**
     * Fetches a client property value of each cluster, or a given cluster.
     * @example
     * client.cluster.fetchClientValues('guilds.cache.size')
     *   .then(results => console.log(`${results.reduce((prev, val) => prev + val, 0)} total guilds`))
     *   .catch(console.error);
     * @see {@link ClusterManager#fetchClientValues}
     */
    public fetchClientValues(prop: string, cluster?: number) {
        return this.broadcastEval(`this.${prop}`, { cluster });
    }

    /**
     * Evaluates a script or function on the Cluster Manager
     * @example
     * client.cluster.evalOnManager('process.uptime')
     *   .then(result => console.log(result))
     *   .catch(console.error);
     * @see {@link ClusterManager#evalOnManager}
     */
    public evalOnManager(script: string): Promise<any[]>;
    public evalOnManager(script: string, options?: evalOptions): Promise<any>;
    public evalOnManager<T>(fn: (manager: Manager) => T, options?: evalOptions): Promise<T>;
    public evalOnManager<T>(fn: (manager: Manager) => T, options?: evalOptions): Promise<any[]>;
    public async evalOnManager<T>(script: string | ((manager: Manager) => T), options?: evalOptions) {
        const evalOptions = { ...options, _type: messageType.CLIENT_MANAGER_EVAL_REQUEST };

        return await this.broadcastEval(script as string, evalOptions);
    }

    /**
     * Evaluates a script or function on all clusters, or a given cluster, in the context of the {@link DjsDiscordClient}s.
     * @example
     * client.cluster.broadcastEval('this.guilds.cache.size')
     *   .then(results => console.log(`${results.reduce((prev, val) => prev + val, 0)} total guilds`))
     *   .catch(console.error);
     * @see {@link ClusterManager#broadcastEval}
     */
    public broadcastEval<T = any>(script: string, options: SingleClusterEvalOptions): Promise<T>;
    public broadcastEval<T = any>(script: string, options?: evalOptions): Promise<T[]>;
    public broadcastEval<T, P>(
        fn: (client: DiscordClient, context: P) => Awaitable<T>,
        options: SingleClusterEvalOptions<P>,
    ): Promise<Serialized<T>>;
    public broadcastEval<T, P>(
        fn: (client: DiscordClient, context: P) => Awaitable<T>,
        options?: evalOptions<P>,
    ): Promise<Serialized<T>[]>;
    public broadcastEval<T>(
        fn: (client: DiscordClient) => Awaitable<T>,
        options: { cluster: number; timeout?: number },
    ): Promise<Serialized<T>>;
    public broadcastEval<T>(
        fn: (client: DiscordClient) => Awaitable<T>,
        options?: { cluster?: number | number[]; timeout?: number },
    ): Promise<Serialized<T>[]>;
    public async broadcastEval<T, P>(
        script: string | ((client: DiscordClient, context?: P) => Awaitable<T> | Promise<Serialized<T>>),
        options?: evalOptions | evalOptions<P>,
    ) {
        if (!script || (typeof script !== 'string' && typeof script !== 'function'))
            throw new TypeError(
                'Script for BroadcastEvaling has not been provided or must be a valid String/Function!',
            );

        const broadcastOptions = options ? { ...options } : { context: undefined, _type: undefined, timeout: undefined };
        script =
            typeof script === 'function' ? `(${script})(this, ${JSON.stringify(broadcastOptions.context)})` : script;
        const nonce = generateNonce();
        const message = {
            nonce,
            _eval: script,
            options: broadcastOptions,
            _type: broadcastOptions._type || messageType.CLIENT_BROADCAST_REQUEST,
        };
        await this.send(message);

        return await this.promise.create(message, broadcastOptions);
    }
    /**
     * Sends a Request to the ParentCluster and returns the reply
     * @example
     * client.cluster.request({content: 'hello'})
     *   .then(result => console.log(result)) //hi
     *   .catch(console.error);
     * @see {@link IPCMessage#reply}
     */
    public async request(message: RawMessage) {
        if (!this.process) return Promise.reject(new Error('CLUSTERING_NO_PROCESS_EXISTS'));
        const rawMessage: RawMessage = { ...(message || {}), _type: messageType.CUSTOM_REQUEST };
        if (!rawMessage.nonce) rawMessage.nonce = generateNonce();
        const promise = this.promise.create(rawMessage, {});
        try {
            await Promise.resolve(this.send(rawMessage));
        } catch (err) {
            const stored = this.promise.nonce.get(rawMessage.nonce);
            if (stored) {
                if (stored.timeout) clearTimeout(stored.timeout);
                this.promise.nonce.delete(rawMessage.nonce);
            }
            throw err;
        }
        return await promise;
    }

    /**
     * Requests a respawn of all clusters.
     * @see {@link ClusterManager#respawnAll}
     */
    public respawnAll(options: { clusterDelay?: number; respawnDelay?: number; timeout?: number } = {}) {
        return this.send({ _type: messageType.CLIENT_RESPAWN_ALL, options });
    }

    /**
     * Handles an IPC message.
     * @private
     */
    private async _handleMessage(message: RawMessage) {
        if (!message) return;
        const emit = typeof message === 'object' ? await this.messageHandler.handleMessage(message as any) : true;
        if (!emit) return;
        let emitMessage;
        if (typeof message === 'object') emitMessage = new IPCMessage(this, message);
        else emitMessage = message;
        /**
         * Emitted upon receiving a message from the parent process/worker.
         * @event ClusterClient#message
         * @param {*} message Message that was received
         */
        this.emit('message', emitMessage);
    }

    public async _eval(script: string) {
        // @ts-ignore
        if (this.client._eval) {
            // @ts-ignore
            return await this.client._eval(script);
        }
        // @ts-ignore
        this.client._eval = function (_: string) {
            return eval(_); // eslint-disable-line no-eval
        }.bind(this.client);
        // @ts-ignore
        return await this.client._eval(script);
    }

    /**
     * Sends a message to the master process, emitting an error from the client upon failure.
     */
    public _respond(type: string, message: Serializable) {
        this.send(message)?.catch(err => {
            const error = new Error(`Error when sending ${type} response to master process: ${err?.message || err}`);
            (error as any).cause = err;
            /**
             * Emitted when the client encounters an error.
             * @event Client#error
             * @param {Error} error The error encountered
             */
            // @ts-ignore
            this.client.emit?.(Events.ERROR, error);
        });
    }

    // Hooks
    public triggerReady() {
        this.process?.send({ _type: messageType.CLIENT_READY });
        this.ready = true;
        return this.ready;
    }

    public triggerClusterReady() {
        if (this._clusterReadyEmitted) return false;
        this._clusterReadyEmitted = true;
        this.emit('ready', this);
        return true;
    }

    /**
     *
     * @param maintenance Whether the cluster should opt in maintenance when a reason was provided or opt-out when no reason was provided.
     * @param all Whether to target it on all clusters or just the current one.
     * @returns The maintenance status of the cluster.
     */
    public triggerMaintenance(maintenance?: string, all = false) {
        let _type = messageType.CLIENT_MAINTENANCE;
        if (all) _type = messageType.CLIENT_MAINTENANCE_ALL;
        this.process?.send({ _type, maintenance });
        this.maintenance = maintenance;
        return this.maintenance;
    }

    /**
     * Manually spawn the next cluster, when queue mode is on 'manual'
     */
    public spawnNextCluster() {
        if (this.queue.mode === 'auto')
            throw new Error('Next Cluster can just be spawned when the queue is not on auto mode.');
        return this.process?.send({ _type: messageType.CLIENT_SPAWN_NEXT_CLUSTER });
    }

    /**
     * gets the total Internal shard count and shard list.
     */
    public static getInfo() {
        return getInfo();
    }
}

// Credits for EventEmitter typings: https://github.com/discordjs/discord.js/blob/main/packages/rest/src/lib/RequestManager.ts#L159 | See attached license
export interface ClusterClient<DiscordClient> {
    emit: (<K extends keyof ClusterClientEvents<DiscordClient>>(
        event: K,
        ...args: ClusterClientEvents<DiscordClient>[K]
    ) => boolean) &
        (<S extends string | symbol>(
            event: Exclude<S, keyof ClusterClientEvents<DiscordClient>>,
            ...args: any[]
        ) => boolean);

    off: (<K extends keyof ClusterClientEvents<DiscordClient>>(
        event: K,
        listener: (...args: ClusterClientEvents<DiscordClient>[K]) => void,
    ) => this) &
        (<S extends string | symbol>(
            event: Exclude<S, keyof ClusterClientEvents<DiscordClient>>,
            listener: (...args: any[]) => void,
        ) => this);

    on: (<K extends keyof ClusterClientEvents<DiscordClient>>(
        event: K,
        listener: (...args: ClusterClientEvents<DiscordClient>[K]) => void,
    ) => this) &
        (<S extends string | symbol>(
            event: Exclude<S, keyof ClusterClientEvents<DiscordClient>>,
            listener: (...args: any[]) => void,
        ) => this);

    once: (<K extends keyof ClusterClientEvents<DiscordClient>>(
        event: K,
        listener: (...args: ClusterClientEvents<DiscordClient>[K]) => void,
    ) => this) &
        (<S extends string | symbol>(
            event: Exclude<S, keyof ClusterClientEvents<DiscordClient>>,
            listener: (...args: any[]) => void,
        ) => this);

    removeAllListeners: (<K extends keyof ClusterClientEvents<DiscordClient>>(event?: K) => this) &
        (<S extends string | symbol>(event?: Exclude<S, keyof ClusterClientEvents<DiscordClient>>) => this);
}
