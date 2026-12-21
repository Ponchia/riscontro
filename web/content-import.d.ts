import type { ContentRow } from './content-csv.js';
export interface Mapping {
  sheet?: string;
  platform: string;
  columns: Record<string, number>;
}
export interface Recognized {
  source: string;
  rows: ContentRow[];
  skipped: Record<string, number>;
  from: string;
  to: string;
}
export interface Unknown {
  sheet: string;
  headers: string[];
  example: string[];
  guess: Record<string, number>;
}
export const importFields: string[];
export function readPosts(bytes: Uint8Array): Promise<Recognized | Unknown>;
export function readPosts(bytes: Uint8Array, mapping: Mapping): Promise<Recognized>;
export function batches(rows: ContentRow[], most?: number, bytes?: number): ContentRow[][];
