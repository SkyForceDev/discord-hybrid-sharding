import { QueueOptions } from '../types/shared';
import { delayFor } from '../Util/Util';

export interface QueueItem {
    run(...args: any): Promise<any>;
    args: any[];
    time?: number;
    timeout: number;
}

export class Queue {
    queue: QueueItem[];
    options: Required<QueueOptions>;
    paused: boolean;
    private _emptyResolvers: Array<(value: string) => void>;
    private _resumeResolvers: Array<() => void>;
    constructor(options: Required<QueueOptions>) {
        this.options = options;
        this.queue = [];
        this.paused = false;
        this._emptyResolvers = [];
        this._resumeResolvers = [];
    }

    private flushEmptyResolvers() {
        const resolvers = this._emptyResolvers.splice(0);
        for (const resolve of resolvers) resolve('Queue finished');
    }

    /**
     * Starts the queue and run's the item functions
     */
    public async start() {
        if (!this.options.auto) {
            if (this.queue.length === 0) return 'Queue finished';
            return new Promise<string>(resolve => {
                this._emptyResolvers.push(resolve);
            });
        }

        while (this.queue.length > 0) {
            if (this.paused) {
                await new Promise<void>(resolve => {
                    this._resumeResolvers.push(resolve);
                });
                continue;
            }
            const head = this.queue[0];
            if (!head) break;
            const timeout = head.timeout;
            await this.next();
            if (this.queue.length > 0) {
                await delayFor(timeout);
            }
        }
        return this;
    }

    /**
     * Goes to the next item in the queue
     */
    public async next() {
        if (this.paused) return;
        const item = this.queue.shift();
        if (!item) {
            this.flushEmptyResolvers();
            return true;
        }
        try {
            return await item.run(...item.args);
        } finally {
            if (this.queue.length === 0) {
                this.flushEmptyResolvers();
            }
        }
    }

    /**
     * Stop's the queue and blocks the next item from running
     */
    public stop() {
        this.paused = true;
        return this;
    }

    /**
     * Resume's the queue
     */
    public resume() {
        this.paused = false;
        const resolvers = this._resumeResolvers.splice(0);
        for (const resolve of resolvers) resolve();
        return this;
    }

    /**
     * Adds an item to the queue
     */
    public add(item: QueueItem) {
        this.queue.push({
            run: item.run,
            args: item.args,
            timeout: item.timeout ?? this.options.timeout,
        });
        return this;
    }
}
