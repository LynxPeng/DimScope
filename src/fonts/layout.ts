import { configureTextBuilder } from 'troika-three-text';
import * as T from 'three';
import { type Font } from 'three/examples/jsm/libs/opentype.module.js';
import normal from './DimScopeSansSC-Regular.woff?url';
import bold from './DimScopeSansSC-Bold.woff?url';
import mono from '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff?url';
import math from '@fontsource/noto-sans-math/files/noto-sans-math-latin-400-normal.woff?url';

export type Face = 'normal' | 'bold' | 'mono';
export const urls = { normal, bold, mono, math };
type FontName = keyof typeof urls;
let fonts: Record<FontName, Font>;

export async function loadFonts() {
  const { default: opentype } = await import('three/examples/jsm/libs/opentype.module.js');
  const [regular, title, code, symbols] = await Promise.all(
    [normal, bold, mono, math].map(async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw Error('缺少内置字体');
      return opentype.parse(await res.arrayBuffer());
    }),
  );
  configureTextBuilder({ defaultFontURL: normal, unicodeFontsURL: new URL('/fonts/', location.href).href });
  fonts = { normal: regular, bold: title, mono: code, math: symbols };
}

type Glyph = { advance: number; positions: Float32Array; indices: Uint16Array };
const cache = new Map<string, Glyph>();
export function glyph(char: string, face: FontName): Glyph {
  const key = face + char;
  const hit = cache.get(key);
  if (hit) return hit;
  const font = fonts[face];
  const g = font.charToGlyph(char);
  const path = new T.ShapePath();
  // Use the original Y-up TrueType contours. The winding of counters (O, 田)
  // is opposite to that of the surrounding strokes.
  for (const cmd of g.path.commands) {
    switch (cmd.type) {
      case 'M':
        path.moveTo(cmd.x, cmd.y);
        break;
      case 'L':
        path.lineTo(cmd.x, cmd.y);
        break;
      case 'Q':
        path.quadraticCurveTo(cmd.x1, cmd.y1, cmd.x, cmd.y);
        break;
      case 'Z':
        path.currentPath?.closePath();
        break;
    }
  }
  const geometry = new T.ShapeGeometry(path.toShapes(false), 8);
  const pos = geometry.getAttribute('position');
  const positions = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    positions[2 * i] = pos.getX(i) / font.unitsPerEm;
    positions[2 * i + 1] = pos.getY(i) / font.unitsPerEm;
  }
  const outline = {
    advance: g.advanceWidth / font.unitsPerEm,
    positions,
    indices: new Uint16Array(geometry.index!.array),
  };
  geometry.dispose();
  if (cache.size >= 4096) cache.delete(cache.keys().next().value!);
  cache.set(key, outline);
  return outline;
}

// Resolve fallback fonts before rendering so Troika and outlines share the
// same glyph advances, line breaks and alignment, even when working offline.
function measure(char: string, preferred: Face, size: number) {
  let face: FontName = preferred;
  if (!fonts[face].charToGlyphIndex(char)) {
    face = fonts.normal.charToGlyphIndex(char) ? 'normal' : 'math';
    if (face === 'math' && !fonts.math.charToGlyphIndex(char)) char = '□';
  }
  const font = fonts[face];
  return { char, face, width: font.charToGlyph(char).advanceWidth * size / font.unitsPerEm };
}

export type TextRun = { text: string; face: FontName; offset: number };

export function fitLine(text: string, face: Face, size: number, maxWidth: number) {
  const letters = [];
  let width = 0;
  for (const raw of text) {
    const letter = measure(/\s/.test(raw) ? ' ' : raw, face, size);
    if (width + letter.width > maxWidth || letters.length === 256) {
      const dots = measure('…', face, size);
      while (letters.length && width + dots.width > maxWidth) width -= letters.pop()!.width;
      if (dots.width <= maxWidth) letters.push(dots);
      break;
    }
    letters.push(letter);
    width += letter.width;
  }
  const runs: TextRun[] = [];
  let offset = 0;
  for (const letter of letters) {
    const last = runs.at(-1);
    if (last?.face === letter.face) last.text += letter.char;
    else runs.push({ text: letter.char, face: letter.face, offset });
    offset += letter.width;
  }
  return { runs, width: offset, value: runs.map(run => run.text).join('') };
}
