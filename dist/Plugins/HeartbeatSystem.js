"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Heartbeat = exports.HeartbeatManager = void 0;
const shared_1 = require("../types/shared");
class HeartbeatManager {
    options;
    clusters;
    manager;
    name;
    constructor(options) {
        this.options = {
            ...options,
            interval: options?.interval ?? 20000,
            maxMissedHeartbeats: options?.maxMissedHeartbeats ?? 5,
        };
        this.clusters = new Map();
        this.manager = null;
        this.name = 'heartbeat';
    }
    build(manager) {
        manager[this.name] = this;
        this.manager = manager;
        this.start();
    }
    start() {
        this.manager?.on('clusterReady', (cluster) => {
            if (this.clusters.has(cluster.id))
                this.clusters.get(cluster.id)?.stop();
            this.clusters.set(cluster.id, new Heartbeat(this, cluster, this.options));
        });
    }
    stop(cluster, reason) {
        if (!this.clusters.has(cluster.id))
            return;
        this.clusters.get(cluster.id)?.stop();
        this.clusters.delete(cluster.id);
        this.manager?._debug(`[Heartbeat_MISSING] ${reason}`, cluster.id);
        if (cluster.restarts.current < cluster.restarts.max) {
            cluster.restarts.append();
            cluster.respawn(this.manager?.spawnOptions).catch(err => this.manager?.emit('error', err));
            this.manager?._debug('[Heartbeat_MISSING] Attempted Respawn', cluster.id);
        }
        else {
            this.manager?._debug('[Heartbeat_MISSING] Respawn Rejected | Max Restarts of Cluster Reached', cluster.id);
        }
    }
    ack(id, date) {
        if (!this.clusters.has(id))
            return;
        this.clusters.get(id)?.ack(date);
    }
}
exports.HeartbeatManager = HeartbeatManager;
class Heartbeat {
    manager;
    options;
    interval;
    heartbeats;
    instance;
    constructor(manager, instance, options) {
        this.manager = manager;
        this.options = options;
        this.interval = undefined;
        this.heartbeats = new Map();
        this.instance = instance;
        this.start();
    }
    ack(date) {
        return this.heartbeats.delete(date);
    }
    start() {
        if (this.interval)
            clearInterval(this.interval);
        this.interval = setInterval(() => {
            const start = Date.now();
            this.heartbeats.set(start, true);
            this.instance.send({ _type: shared_1.messageType.HEARTBEAT, date: start })?.catch(() => null);
            if (this.heartbeats.size > this.options.maxMissedHeartbeats) {
                this.manager.stop(this.instance, `Missed ${this.heartbeats.size} Heartbeat Acks | Attempting Respawn`);
            }
        }, this.options.interval);
        this.interval.unref();
        return this.interval;
    }
    stop() {
        this.heartbeats.clear();
        if (this.interval) {
            clearInterval(this.interval);
            this.interval = undefined;
        }
    }
}
exports.Heartbeat = Heartbeat;
