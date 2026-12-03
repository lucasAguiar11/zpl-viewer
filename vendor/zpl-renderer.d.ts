// Only the exports editor/main.ts uses, from zpl-renderer-js@5.0.0 (dist/index.external.esm.js).
export declare function init(options: { wasmModule: WebAssembly.Module }): Promise<unknown>
export declare function zplToBase64MultipleAsync(
  zpl: string,
  widthMm?: number,
  heightMm?: number,
  dpmm?: number,
  options?: { grayscaleOutput?: boolean; enableInvertedLabels?: boolean }
): Promise<string[]>
