"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ChildClient = exports.Child = void 0;
const child_process_1 = require("child_process");
function sendIpcMessage(channel, message, resolveValue) {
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
        let canSend = undefined;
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
        canSend = channel.send(message, (err) => {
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
class Child {
    file;
    process;
    processOptions;
    args;
    constructor(file, options) {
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
        if (options.args !== undefined)
            this.args = options.args;
        if (options.cwd !== undefined)
            this.processOptions.cwd = options.cwd;
        if (options.detached !== undefined)
            this.processOptions.detached = options.detached;
        if (options.execArgv !== undefined)
            this.processOptions.execArgv = options.execArgv;
        if (options.execPath !== undefined)
            this.processOptions.execPath = options.execPath;
        if (options.gid !== undefined)
            this.processOptions.gid = options.gid;
        this.processOptions.serialization = options.serialization ?? 'advanced';
        if (options.signal !== undefined)
            this.processOptions.signal = options.signal;
        if (options.killSignal !== undefined)
            this.processOptions.killSignal = options.killSignal;
        if (options.silent !== undefined)
            this.processOptions.silent = options.silent;
        if (options.stdio !== undefined)
            this.processOptions.stdio = options.stdio;
        if (options.uid !== undefined)
            this.processOptions.uid = options.uid;
        if (options.windowsVerbatimArguments !== undefined)
            this.processOptions.windowsVerbatimArguments = options.windowsVerbatimArguments;
        if (options.timeout !== undefined)
            this.processOptions.timeout = options.timeout;
    }
    spawn() {
        return (this.process = (0, child_process_1.fork)(this.file, this.args, this.processOptions));
    }
    kill() {
        this.process?.removeAllListeners();
        return this.process?.kill();
    }
    send(message) {
        if (!this.process)
            return Promise.reject(new Error('Process does not exist'));
        return sendIpcMessage(this.process, message, this);
    }
}
exports.Child = Child;
class ChildClient {
    ipc;
    constructor() {
        this.ipc = process;
    }
    send(message) {
        const proc = this.ipc;
        if (!proc || !proc.send)
            return Promise.reject(new Error('Process IPC channel is not available'));
        return sendIpcMessage(proc, message, undefined);
    }
}
exports.ChildClient = ChildClient;
