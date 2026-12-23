export type Cell = string | number;
export interface Zip {
  names: string[];
  read(name: string): Promise<Uint8Array | undefined>;
}
export function isZip(bytes: Uint8Array): boolean;
export function unzip(bytes: Uint8Array): Zip;
export function workbook(zip: Zip): Promise<{ name: string; rows: Cell[][] }[]>;
