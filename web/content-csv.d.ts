export type ContentRow = {
  date: string;
  platform: string;
  title: string;
  url?: string;
  format?: string;
  topic?: string;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  clicks?: number;
};
export const contentTemplate: string;
export function contentRows(text: string): ContentRow[];
