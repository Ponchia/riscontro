export type ContentRow = {
  date: string;
  platform: string;
  /** Blank only when the export has a link but no text. */
  title: string;
  url?: string;
  format?: string;
  topic?: string;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  clicks?: number;
  engagements?: number;
};
export const contentTemplate: string;
export function contentRows(text: string): ContentRow[];
export type CountName = 'views' | 'likes' | 'comments' | 'shares' | 'clicks' | 'engagements';
export const counts: CountName[];
export const columns: Record<string, string[]>;
export function parseCsv(text: string): string[][];
