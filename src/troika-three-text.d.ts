declare module 'troika-three-text' {
  import { Mesh, MeshBasicMaterial, InstancedBufferGeometry } from 'three';
  export function configureTextBuilder(options: { defaultFontURL: string; unicodeFontsURL: string }): void;
  export class Text extends Mesh<InstancedBufferGeometry, MeshBasicMaterial> {
    text: string;
    font: string;
    fontSize: number;
    color: string;
    anchorX: 'left' | 'right' | 'center';
    anchorY: 'top-baseline';
    whiteSpace: 'nowrap';
    gpuAccelerateSDF: boolean;
    styleRanges: Record<number, { font: string }>;
    textRenderInfo: { blockBounds: number[] } | null;
    sync(callback: (error?: Error) => void): void;
    dispose(): void;
  }
  export class BatchedText extends Text {
    addText(text: Text): void;
    removeText(text: Text): void;
  }
}
