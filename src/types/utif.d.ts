declare module 'utif' {
  export interface IFD {
    width?: number;
    height?: number;
    data?: Uint8Array;
    isLE?: boolean;
    [tag: string]: unknown;
  }

  export function decode(buffer: ArrayBufferLike): IFD[];
  export function decodeImage(
    buffer: ArrayBufferLike,
    ifd: IFD,
    ifds?: IFD[]
  ): void;
  export function toRGBA8(ifd: IFD): Uint8Array;
  export function encode(ifds: IFD[]): ArrayBuffer;
  export function encodeImage(
    rgba: ArrayBufferLike | ArrayBufferView,
    width: number,
    height: number,
    metadata?: Record<string, number[] | string[]>
  ): ArrayBuffer;
}
