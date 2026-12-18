import { randomUUID } from 'crypto';
import { DefaultOptions, Endpoints } from "../types/shared";

const MAX_TIMEOUT_MS = 2147483647;

export function generateNonce() {
    return randomUUID();
}

export function chunkArray<T>(array: T[], chunkSize: number): T[][] {
    if (chunkSize <= 0 || !Number.isFinite(chunkSize)) {
        throw new RangeError(`chunkSize must be a positive finite number, received ${chunkSize}`);
    }
    const R: T[][] = [];
    for (let i = 0; i < array.length; i += chunkSize) R.push(array.slice(i, i + chunkSize));
    return R;
}

export function arraysAreTheSame(firstArray: any[], secondArray: any[]) {
    return firstArray.length === secondArray.length && firstArray.every((element, index) => element === secondArray[index]);
}

export function delayFor(ms: number): Promise<void> {
    if (!(ms > 0)) return Promise.resolve();
    const clamped = Math.min(ms, MAX_TIMEOUT_MS);
    return new Promise(resolve => {
        setTimeout(resolve, clamped);
    });
}

export function makePlainError(err: unknown) {
    if (err instanceof Error) {
        return {
            name: err.name,
            message: err.message,
            stack: err.stack,
        };
    }
    if (err !== null && typeof err === 'object') {
        const obj = err as Record<string, unknown>;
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

export function shardIdForGuildId(guildId: string, totalShards = 1) {
    if (!Number.isInteger(totalShards) || totalShards < 1) {
        throw new RangeError(`totalShards must be a positive integer, received ${totalShards}`);
    }
    const shard = Number((BigInt(guildId) >> 22n) % BigInt(totalShards));
    if (shard < 0)
        throw new Error(
            'SHARD_MISCALCULATION_SHARDID_SMALLER_THAN_0 ' +
                `Calculated Shard: ${shard}, guildId: ${guildId}, totalShards: ${totalShards}`,
        );
    return shard;
}

export async function fetchRecommendedShards(token: string, guildsPerShard = 1000): Promise<number> {
    if (!token) throw new Error('DISCORD_TOKEN_MISSING');
    if (!Number.isFinite(guildsPerShard) || guildsPerShard <= 0) {
        throw new RangeError(`guildsPerShard must be a positive finite number, received ${guildsPerShard}`);
    }

    const url = `${DefaultOptions.http.api}/v${DefaultOptions.http.version}${Endpoints.botGateway}`;
    const res = await fetch(url, {
        method: 'GET',
        headers: {
            Authorization: `Bot ${token.replace(/^Bot\s*/i, '')}`,
        },
        signal: AbortSignal.timeout(15000),
    });

    if (res.status === 200) {
        const responseData = (await res.json()) as { shards: number };
        return Math.ceil(responseData.shards * (1000 / guildsPerShard));
    } else if (res.status === 401) {
        throw new Error('DISCORD_TOKEN_INVALID');
    } else {
        throw new Error(`Failed to fetch data. Status code: ${res.status}`);
    }
}
