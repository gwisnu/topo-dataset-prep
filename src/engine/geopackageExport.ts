import initSqlJs from 'sql.js';
import { ProcessedLayerResult, TargetCrs } from '../types/spatial';

const WKT_4326 =
  'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AXIS["Latitude",NORTH],AXIS["Longitude",EAST],AUTHORITY["EPSG","4326"]]';

const WKT_32750 =
  'PROJCS["WGS 84 / UTM zone 50S",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",117],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",10000000],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AXIS["Easting",EAST],AXIS["Northing",NORTH],AUTHORITY["EPSG","32750"]]';

let sqlModulePromise: ReturnType<typeof initSqlJs> | null = null;

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getSqlJs() {
  if (!sqlModulePromise) {
    sqlModulePromise = (async () => {
      const { default: wasmBase64 } = await import('virtual:sqljs-wasm-base64');
      const wasmBinary = decodeBase64ToBytes(wasmBase64);

      // Verify standard WebAssembly magic header (\0asm)
      if (
        wasmBinary.length < 4 ||
        wasmBinary[0] !== 0x00 ||
        wasmBinary[1] !== 0x61 ||
        wasmBinary[2] !== 0x73 ||
        wasmBinary[3] !== 0x6d
      ) {
        throw new Error('SQLite WebAssembly binary failed magic header validation.');
      }

      return initSqlJs({ wasmBinary });
    })().catch((err) => {
      sqlModulePromise = null;
      throw err;
    });
  }
  return sqlModulePromise;
}

function sanitizeColumnName(raw: string, used: Set<string>): string {
  let clean = raw.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
  if (!clean || /^[0-9]/.test(clean) || clean === 'fid' || clean === 'geom') {
    clean = `attr_${clean || 'col'}`;
  }
  let candidate = clean;
  let suffix = 1;
  while (used.has(candidate)) {
    candidate = `${clean}_${suffix++}`;
  }
  used.add(candidate);
  return candidate;
}

function encodeWkb2D(geom: GeoJSON.Geometry): Uint8Array {
  if (geom.type === 'Point') {
    const buf = new ArrayBuffer(21);
    const view = new DataView(buf);
    view.setUint8(0, 1); // Little endian
    view.setUint32(1, 1, true); // wkbPoint
    view.setFloat64(5, geom.coordinates[0], true);
    view.setFloat64(13, geom.coordinates[1], true);
    return new Uint8Array(buf);
  }

  if (geom.type === 'LineString') {
    const pts = geom.coordinates;
    const buf = new ArrayBuffer(9 + pts.length * 16);
    const view = new DataView(buf);
    view.setUint8(0, 1);
    view.setUint32(1, 2, true); // wkbLineString
    view.setUint32(5, pts.length, true);
    let offset = 9;
    for (const pt of pts) {
      view.setFloat64(offset, pt[0], true);
      view.setFloat64(offset + 8, pt[1], true);
      offset += 16;
    }
    return new Uint8Array(buf);
  }

  if (geom.type === 'Polygon') {
    const rings = geom.coordinates;
    let totalPoints = 0;
    for (const ring of rings) totalPoints += ring.length;
    const buf = new ArrayBuffer(9 + rings.length * 4 + totalPoints * 16);
    const view = new DataView(buf);
    view.setUint8(0, 1);
    view.setUint32(1, 3, true); // wkbPolygon
    view.setUint32(5, rings.length, true);
    let offset = 9;
    for (const ring of rings) {
      view.setUint32(offset, ring.length, true);
      offset += 4;
      for (const pt of ring) {
        view.setFloat64(offset, pt[0], true);
        view.setFloat64(offset + 8, pt[1], true);
        offset += 16;
      }
    }
    return new Uint8Array(buf);
  }

  throw new Error(`GeoPackage export expects 2D singlepart geometry, received ${geom.type}`);
}

function encodeGeoPackageBinary(geom: GeoJSON.Geometry, srsId: number): Uint8Array {
  const wkb = encodeWkb2D(geom);
  const out = new Uint8Array(8 + wkb.length);
  const view = new DataView(out.buffer);
  out[0] = 0x47; // 'G'
  out[1] = 0x50; // 'P'
  out[2] = 0x00; // version 0
  out[3] = 0x01; // flags: little endian, no envelope
  view.setInt32(4, srsId, true);
  out.set(wkb, 8);
  return out;
}

function computeLayerBounds(fc: GeoJSON.FeatureCollection): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  function scan(node: unknown) {
    if (!Array.isArray(node)) return;
    if (node.length > 0 && typeof node[0] === 'number') {
      const x = node[0] as number;
      const y = node[1] as number;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      return;
    }
    for (const child of node) scan(child);
  }

  for (const f of fc.features) {
    if (f.geometry && f.geometry.type !== 'GeometryCollection') {
      scan(f.geometry.coordinates);
    }
  }

  if (!Number.isFinite(minX)) return [0, 0, 0, 0];
  return [minX, minY, maxX, maxY];
}

function gpkgGeometryTypeName(category: ProcessedLayerResult['category']): string {
  if (category === 'Polyline') return 'LINESTRING';
  if (category === 'Polygon') return 'POLYGON';
  return 'POINT';
}

export async function generateGeoPackageBytes(
  layers: ProcessedLayerResult[],
  targetCrs: TargetCrs
): Promise<Uint8Array> {
  if (layers.length === 0) {
    throw new Error('No processed layers available to export.');
  }

  const SQL = await getSqlJs();
  const db = new SQL.Database();

  try {
    db.run('PRAGMA application_id = 1196444487;'); // 0x47504B47 ('GPKG')
    db.run('PRAGMA user_version = 10300;'); // GeoPackage 1.3.0

    db.run(`
      CREATE TABLE gpkg_spatial_ref_sys (
        srs_name TEXT NOT NULL,
        srs_id INTEGER NOT NULL PRIMARY KEY,
        organization TEXT NOT NULL,
        organization_coordsys_id INTEGER NOT NULL,
        definition TEXT NOT NULL,
        description TEXT
      );
    `);

    db.run(`
      CREATE TABLE gpkg_contents (
        table_name TEXT NOT NULL PRIMARY KEY,
        data_type TEXT NOT NULL,
        identifier TEXT UNIQUE,
        description TEXT DEFAULT '',
        last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        min_x DOUBLE,
        min_y DOUBLE,
        max_x DOUBLE,
        max_y DOUBLE,
        srs_id INTEGER,
        CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id)
      );
    `);

    db.run(`
      CREATE TABLE gpkg_geometry_columns (
        table_name TEXT NOT NULL,
        column_name TEXT NOT NULL,
        geometry_type_name TEXT NOT NULL,
        srs_id INTEGER NOT NULL,
        z TINYINT NOT NULL,
        m TINYINT NOT NULL,
        CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name),
        CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name),
        CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id)
      );
    `);

    const srsRows: [string, number, string, number, string, string][] = [
      ['Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined cartesian coordinate reference system'],
      ['Undefined geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined geographic coordinate reference system'],
      ['WGS 84 geodetic', 4326, 'EPSG', 4326, WKT_4326, 'longitude/latitude coordinates in decimal degrees on the WGS 84 spheroid'],
      ['WGS 84 / UTM zone 50S', 32750, 'EPSG', 32750, WKT_32750, 'WGS 84 / UTM zone 50S projected coordinate system'],
    ];
    for (const row of srsRows) {
      db.run(
        'INSERT INTO gpkg_spatial_ref_sys (srs_name, srs_id, organization, organization_coordsys_id, definition, description) VALUES (?, ?, ?, ?, ?, ?);',
        row
      );
    }

    const srsId = targetCrs === 'EPSG:32750' ? 32750 : 4326;
    const nowIso = new Date().toISOString();

    for (const layer of layers) {
      const table = layer.tableName;
      const usedCols = new Set<string>(['fid', 'geom']);
      const colMapping = layer.fields.map((f) => ({
        sourceName: f.name,
        sqlName: sanitizeColumnName(f.name, usedCols),
        sqlType: f.type,
      }));

      const colDefs = colMapping.map((c) => `"${c.sqlName}" ${c.sqlType}`);
      const createCols = ['"fid" INTEGER PRIMARY KEY AUTOINCREMENT', '"geom" BLOB', ...colDefs];

      db.run(`CREATE TABLE "${table}" (${createCols.join(', ')});`);

      const [minX, minY, maxX, maxY] = computeLayerBounds(layer.exportGeoJson);
      db.run(
        'INSERT INTO gpkg_contents (table_name, data_type, identifier, description, last_change, min_x, min_y, max_x, max_y, srs_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);',
        [
          table,
          'features',
          table,
          `${layer.label} (${layer.stats.sourceLayers.join(', ')})`,
          nowIso,
          minX,
          minY,
          maxX,
          maxY,
          srsId,
        ]
      );

      db.run(
        'INSERT INTO gpkg_geometry_columns (table_name, column_name, geometry_type_name, srs_id, z, m) VALUES (?, ?, ?, ?, 0, 0);',
        [table, 'geom', gpkgGeometryTypeName(layer.category), srsId]
      );

      const insertColNames = ['"geom"', ...colMapping.map((c) => `"${c.sqlName}"`)];
      const placeholders = insertColNames.map(() => '?').join(', ');
      const insertSql = `INSERT INTO "${table}" (${insertColNames.join(', ')}) VALUES (${placeholders});`;

      db.run('BEGIN TRANSACTION;');
      const stmt = db.prepare(insertSql);
      for (const feat of layer.exportGeoJson.features) {
        if (!feat.geometry) continue;
        const gpkgBlob = encodeGeoPackageBinary(feat.geometry, srsId);
        const values: (Uint8Array | string | number | null)[] = [gpkgBlob];
        for (const col of colMapping) {
          const raw = feat.properties?.[col.sourceName];
          if (raw === undefined || raw === null || raw === '') {
            values.push(null);
          } else if (col.sqlType === 'REAL' || col.sqlType === 'INTEGER') {
            const num = Number(raw);
            values.push(Number.isFinite(num) ? num : null);
          } else {
            values.push(String(raw));
          }
        }
        stmt.bind(values);
        stmt.step();
      }
      stmt.free();
      db.run('COMMIT;');
    }

    return db.export();
  } finally {
    db.close();
  }
}

export function buildLayerGeoJsonString(
  layer: ProcessedLayerResult,
  targetCrs: TargetCrs
): string {
  const payload: Record<string, unknown> = {
    type: 'FeatureCollection',
    name: layer.tableName,
  };

  if (targetCrs === 'EPSG:32750') {
    payload.crs = {
      type: 'name',
      properties: {
        name: 'urn:ogc:def:crs:EPSG::32750',
      },
    };
  }

  payload.features = layer.exportGeoJson.features;
  return JSON.stringify(payload, null, 2);
}

export function exportProcessedLayerToGeoJson(
  layer: ProcessedLayerResult,
  targetCrs: TargetCrs
): void {
  const content = buildLayerGeoJsonString(layer, targetCrs);
  const blob = new Blob([content], { type: 'application/geo+json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${layer.tableName}.geojson`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerBinaryDownload(bytes: Uint8Array, filename: string, mimeType: string) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
