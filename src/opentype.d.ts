declare module 'three/examples/jsm/libs/opentype.module.js' {
  type Point = { x: number; y: number };
  type Command =
    | ({ type: 'M' | 'L' } & Point)
    | ({ type: 'Q'; x1: number; y1: number } & Point)
    | { type: 'Z' };
  export interface Font {
    unitsPerEm: number;
    charToGlyphIndex(char: string): number;
    charToGlyph(char: string): { advanceWidth: number; path: { commands: Command[] } };
  }
  const opentype: { parse(buffer: ArrayBuffer): Font };
  export default opentype;
}
