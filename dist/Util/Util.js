"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateNonce = generateNonce;
exports.chunkArray = chunkArray;
exports.arraysAreTheSame = arraysAreTheSame;
exports.delayFor = delayFor;
exports.makePlainError = makePlainError;
exports.shardIdForGuildId = shardIdForGuildId;
exports.fetchRecommendedShards = fetchRecommendedShards;
const crypto_1 = require("crypto");
const shared_1 = require("../types/shared");
const MAX_TIMEOUT_MS = 2147483647;
function generateNonce() {
    return (0, crypto_1.randomUUID)();
}
function chunkArray(array, chunkSize) {
    if (chunkSize <= 0 || !Number.isFinite(chunkSize)) {
        throw new RangeError(`chunkSize must be a positive finite number, received ${chunkSize}`);
    }
    const R = [];
    for (let i = 0; i < array.length; i += chunkSize)
        R.push(array.slice(i, i + chunkSize));
    return R;
}
function arraysAreTheSame(firstArray, secondArray) {
    return firstArray.length === secondArray.length && firstArray.every((element, index) => element === secondArray[index]);
}
function delayFor(ms) {
    if (!(ms > 0))
        return Promise.resolve();
    const clamped = Math.min(ms, MAX_TIMEOUT_MS);
    return new Promise(resolve => {
        setTimeout(resolve, clamped);
    });
}
function makePlainError(err) {
    if (err instanceof Error) {
        return {
            name: err.name,
            message: err.message,
            stack: err.stack,
        };
    }
    if (err !== null && typeof err === 'object') {
        const obj = err;
        return {
            name: typeof obj.name === 'string' ? obj.name : 'Error',
            message: typeof obj.message === 'string' ? obj.message : String(err),
            stack: typeof obj.stack === 'string' ? obj.stack : undefined,
        };
    }
    return {
        name: 'Error',
        message: String(err),
        stack: undefined,
    };
}
function shardIdForGuildId(guildId, totalShards = 1) {
    if (!Number.isInteger(totalShards) || totalShards < 1) {
        throw new RangeError(`totalShards must be a positive integer, received ${totalShards}`);
    }
    const shard = Number((BigInt(guildId) >> 22n) % BigInt(totalShards));
    if (shard < 0)
        throw new Error('SHARD_MISCALCULATION_SHARDID_SMALLER_THAN_0 ' +
            `Calculated Shard: ${shard}, guildId: ${guildId}, totalShards: ${totalShards}`);
    return shard;
}
async function fetchRecommendedShards(token, guildsPerShard = 1000) {
    if (!token)
        throw new Error('DISCORD_TOKEN_MISSING');
    if (!Number.isFinite(guildsPerShard) || guildsPerShard <= 0) {
        throw new RangeError(`guildsPerShard must be a positive finite number, received ${guildsPerShard}`);
    }
    const url = `${shared_1.DefaultOptions.http.api}/v${shared_1.DefaultOptions.http.version}${shared_1.Endpoints.botGateway}`;
    const res = await fetch(url, {
        method: 'GET',
        headers: {
            Authorization: `Bot ${token.replace(/^Bot\s*/i, '')}`,
        },
        signal: AbortSignal.timeout(15000),
    });
    if (res.status === 200) {
        const responseData = (await res.json());
        return Math.ceil(responseData.shards * (1000 / guildsPerShard));
    }
    else if (res.status === 401) {
        throw new Error('DISCORD_TOKEN_INVALID');
    }
    else {
        throw new Error(`Failed to fetch data. Status code: ${res.status}`);
    }
}
