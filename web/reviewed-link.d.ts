export declare const feed: string;
type Network = 'LinkedIn' | 'Reddit' | 'X' | 'YouTube';
export declare const metrics: Record<Network, string[]>;
export declare function reviewedLink(
  link: unknown,
): { label: Network; id: string; url: string } | undefined;
