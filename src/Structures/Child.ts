import { ChildProcess, fork, ForkOptions, Serializable } from 'child_process';

export interface ChildProcessOptions extends ForkOptions {
    clusterData: NodeJS.ProcessEnv | undefined;
    args?: string[] | undefined;
}

interface IpcChannel {
    connected?: boolean;
    send?: (message: Serializable, callback?: (error: Error | null) => void) => boolean;
    once(event: 'drain' | 'disconnect', listener: () => void): any;
    off(event: 'drain' | 'disconnect', listener: () => void): any;
}

function sendIpcMessage<T>(channel: IpcChannel, message: Serializable, resolveValue: T): Promise<T> {
    return new Promise((resolve, reject) => {
        const isDisconnected = () => channel.connected === false;
        if (isDisconnected()) {
            return reject(new Error('IPC channel disconnected'));
        }
        if (!channel.send) {
            return reject(new Error('Process IPC channel is not available'));
        }

        let drained = false;
        let callbackFired = false;
        let canSend: boolean | undefined = undefined;

        const cleanup = () => {
            channel.off('drain', onDrain);
            channel.off('disconnect', onDisconnect);
        };

        const onDrain = () => {
            drained = true;
            if (callbackFired) {
                cleanup();
                resolve(resolveValue);
            }
        };

        const onDisconnect = () => {
            cleanup();
            reject(new Error('IPC channel disconnected'));
        };

        canSend = channel.send(message, (err: Error | null) => {
            callbackFired = true;
            if (err) {
                cleanup();
                return reject(err);
            }
            if (drained || canSend !== false) {
                cleanup();
                resolve(resolveValue);
            }
        });

        if (canSend === false) {
            if (isDisconnected()) {
                cleanup();
                return reject(new Error('IPC channel disconnected'));
            }
            channel.once('drain', onDrain);
            channel.once('disconnect', onDisconnect);
        }
    });
}

export class Child {
    file: string;
    process: ChildProcess | null;
    processOptions: ForkOptions;
    args?: string[];
    constructor(file: string, options: ChildProcessOptions) {
        this.file = file;
        this.process = null;

        this.processOptions = {};

        // Custom options
        if (options.clusterData || options.env) {
            this.processOptions.env = {
                ...options.clusterData,
                ...options.env,
            };
        }

        if (options.args !== undefined) this.args = options.args;

        if (options.cwd !== undefined) this.processOptions.cwd = options.cwd;
        if (options.detached !== undefined) this.processOptions.detached = options.detached;
        if (options.execArgv !== undefined) this.processOptions.execArgv = options.execArgv;
        if (options.execPath !== undefined) this.processOptions.execPath = options.execPath;
        if (options.gid !== undefined) this.processOptions.gid = options.gid;

        this.processOptions.serialization = options.serialization ?? 'advanced';
        if (options.signal !== undefined) this.processOptions.signal = options.signal;
        if (options.killSignal !== undefined) this.processOptions.killSignal = options.killSignal;
        if (options.silent !== undefined) this.processOptions.silent = options.silent;

        if (options.stdio !== undefined) this.processOptions.stdio = options.stdio;
        if (options.uid !== undefined) this.processOptions.uid = options.uid;

        if (options.windowsVerbatimArguments !== undefined)
            this.processOptions.windowsVerbatimArguments = options.windowsVerbatimArguments;
        if (options.timeout !== undefined) this.processOptions.timeout = options.timeout;
    }

    public spawn() {
        return (this.process = fork(this.file, this.args, this.processOptions));
    }

    public kill() {
        this.process?.removeAllListeners();
        return this.process?.kill();
    }

    public send(message: Serializable) {
        if (!this.process) return Promise.reject(new Error('Process does not exist'));
        return sendIpcMessage(this.process as unknown as IpcChannel, message, this);
    }
}

export class ChildClient {
    ipc: NodeJS.Process;
    constructor() {
        this.ipc = process;
    }
    public send(message: Serializable): Promise<void> {
        const proc = this.ipc;
        if (!proc || !proc.send) return Promise.reject(new Error('Process IPC channel is not available'));
        return sendIpcMessage(proc as unknown as IpcChannel, message, undefined);
    }
}
