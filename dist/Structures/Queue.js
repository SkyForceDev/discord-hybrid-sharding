"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Queue = void 0;
const Util_1 = require("../Util/Util");
class Queue {
    queue;
    options;
    paused;
    _emptyResolvers;
    _resumeResolvers;
    constructor(options) {
        this.options = options;
        this.queue = [];
        this.paused = false;
        this._emptyResolvers = [];
        this._resumeResolvers = [];
    }
    flushEmptyResolvers() {
        const resolvers = this._emptyResolvers.splice(0);
        for (const resolve of resolvers)
            resolve('Queue finished');
    }
    /**
     * Starts the queue and run's the item functions
     */
    async start() {
        if (!this.options.auto) {
            if (this.queue.length === 0)
                return 'Queue finished';
            return new Promise(resolve => {
                this._emptyResolvers.push(resolve);
            });
        }
        while (this.queue.length > 0) {
            if (this.paused) {
                await new Promise(resolve => {
                    this._resumeResolvers.push(resolve);
                });
                continue;
            }
            const head = this.queue[0];
            if (!head)
                break;
            const timeout = head.timeout;
            await this.next();
            if (this.queue.length > 0) {
                await (0, Util_1.delayFor)(timeout);
            }
        }
        return this;
    }
    /**
     * Goes to the next item in the queue
     */
    async next() {
        if (this.paused)
            return;
        const item = this.queue.shift();
        if (!item) {
            this.flushEmptyResolvers();
            return true;
        }
        try {
            return await item.run(...item.args);
        }
        finally {
            if (this.queue.length === 0) {
                this.flushEmptyResolvers();
            }
        }
    }
    /**
     * Stop's the queue and blocks the next item from running
     */
    stop() {
        this.paused = true;
        return this;
    }
    /**
     * Resume's the queue
     */
    resume() {
        this.paused = false;
        const resolvers = this._resumeResolvers.splice(0);
        for (const resolve of resolvers)
            resolve();
        return this;
    }
    /**
     * Adds an item to the queue
     */
    add(item) {
        this.queue.push({
            run: item.run,
            args: item.args,
            timeout: item.timeout ?? this.options.timeout,
        });
        return this;
    }
}
exports.Queue = Queue;
