import { workerData } from 'worker_threads';
export function getInfo() {
    const clusterMode = process.env.CLUSTER_MANAGER_MODE;
    if (clusterMode !== 'worker' && clusterMode !== 'process')
        throw new Error('NO CHILD/MASTER EXISTS OR SUPPLIED CLUSTER_MANAGER_MODE IS INCORRECT');

    let data: ClusterClientData;

    if (clusterMode === 'process') {
        const totalShards = Number(process.env.TOTAL_SHARDS);
        const clusterCount = Number(process.env.CLUSTER_COUNT);
        const cluster = Number(process.env.CLUSTER);
        if (Number.isNaN(totalShards) || Number.isNaN(clusterCount) || Number.isNaN(cluster)) {
            throw new Error(
                'INVALID CLUSTER ENVIRONMENT VARIABLES: TOTAL_SHARDS, CLUSTER_COUNT, and CLUSTER must be valid numbers',
            );
        }

        const rawShardList = process.env?.SHARD_LIST?.trim();
        const shardList: number[] =
            rawShardList && rawShardList.length > 0
                ? rawShardList
                      .split(',')
                      .filter(c => c.trim().length > 0)
                      .map(c => Number(c))
                : [];
        data = {
            SHARD_LIST: shardList,
            TOTAL_SHARDS: totalShards,
            CLUSTER_COUNT: clusterCount,
            CLUSTER: cluster,
            CLUSTER_MANAGER_MODE: clusterMode,
            MAINTENANCE: process.env.MAINTENANCE,
            CLUSTER_QUEUE_MODE: process.env.CLUSTER_QUEUE_MODE,
            FIRST_SHARD_ID: shardList.length > 0 ? (shardList[0] as number) : (undefined as unknown as number),
            LAST_SHARD_ID:
                shardList.length > 0 ? (shardList[shardList.length - 1] as number) : (undefined as unknown as number),
        };
    } else {
        if (!workerData || typeof workerData !== 'object') {
            throw new Error('WORKER_DATA_MISSING: workerData is null or undefined');
        }
        const shardList: number[] = Array.isArray(workerData.SHARD_LIST) ? workerData.SHARD_LIST : [];
        data = {
            ...workerData,
            SHARD_LIST: shardList,
            FIRST_SHARD_ID: shardList.length > 0 ? (shardList[0] as number) : (undefined as unknown as number),
            LAST_SHARD_ID:
                shardList.length > 0 ? (shardList[shardList.length - 1] as number) : (undefined as unknown as number),
        };
    }
    return data;
}

export interface ClusterClientData {
    SHARD_LIST: number[];
    TOTAL_SHARDS: number;
    LAST_SHARD_ID: number;
    FIRST_SHARD_ID: number;
    CLUSTER_COUNT: number;
    MAINTENANCE?: string;
    CLUSTER_QUEUE_MODE?: 'auto' | string | undefined;
    CLUSTER: number;
    CLUSTER_MANAGER_MODE: ClusterManagerMode;
}

export type ClusterManagerMode = 'process' | 'worker';
