export declare function generateNonce(): `${string}-${string}-${string}-${string}-${string}`;
export declare function chunkArray<T>(array: T[], chunkSize: number): T[][];
export declare function arraysAreTheSame(firstArray: any[], secondArray: any[]): boolean;
export declare function delayFor(ms: number): Promise<void>;
export declare function makePlainError(err: unknown): {
    name: string;
    message: string;
    stack: string | undefined;
};
export declare function shardIdForGuildId(guildId: string, totalShards?: number): number;
export declare function fetchRecommendedShards(token: string, guildsPerShard?: number): Promise<number>;
//# sourceMappingURL=Util.d.ts.map