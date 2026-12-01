declare module '*.wasm?url' {
  const url: string;
  export default url;
}

declare module 'virtual:sqljs-wasm-base64' {
  const base64: string;
  export default base64;
}

declare module 'dxf-parser' {
  export interface DxfVertex {
    x: number;
    y: number;
    z?: number;
    bulge?: number;
  }

  export interface DxfEntity {
    type: string;
    layer?: string;
    color?: number;
    colorIndex?: number;
    handle?: string;
    vertices?: DxfVertex[];
    controlPoints?: DxfVertex[];
    fitPoints?: DxfVertex[];
    position?: DxfVertex;
    startPoint?: DxfVertex;
    endPoint?: DxfVertex;
    center?: DxfVertex;
    radius?: number;
    startAngle?: number;
    endAngle?: number;
    elevation?: number;
    shape?: boolean;
    closed?: boolean;
    text?: string;
    name?: string;
  }

  export interface DxfParsed {
    entities: DxfEntity[];
    tables?: Record<string, unknown>;
    header?: Record<string, unknown>;
  }

  export default class DxfParser {
    parseSync(dxfString: string): DxfParsed;
  }
}

declare module 'tokml' {
  export default function tokml(
    geojson: GeoJSON.GeoJSON,
    options?: {
      name?: string;
      description?: string;
      documentName?: string;
      documentDescription?: string;
    }
  ): string;
}

declare module 'sql.js' {
  export interface SqlStatement {
    bind(values?: (string | number | Uint8Array | null)[]): boolean;
    step(): boolean;
    free(): boolean;
  }

  export interface SqlDatabase {
    run(sql: string, params?: (string | number | Uint8Array | null)[]): SqlDatabase;
    prepare(sql: string): SqlStatement;
    export(): Uint8Array;
    close(): void;
  }

  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Buffer | null) => SqlDatabase;
  }

  export default function initSqlJs(config?: {
    locateFile?: (file: string, prefix?: string) => string;
    wasmBinary?: Uint8Array | ArrayBuffer;
  }): Promise<SqlJsStatic>;
}
