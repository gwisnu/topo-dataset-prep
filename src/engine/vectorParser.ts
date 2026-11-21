import { kml as kmlToGeoJson } from '@tmcw/togeojson';
import DxfParser, { DxfEntity, DxfVertex } from 'dxf-parser';
import JSZip from 'jszip';
import shp from 'shpjs';
import { DetectedField, IngestedLayerData, LayerId, SourceCrs } from '../types/spatial';
import { transformFeatureCollectionTo4326 } from './crsTransform';

export const Z_COORD_SYNTHETIC_FIELD = '__z_coord';

function normalizeToFeatureCollection(input: unknown): GeoJSON.FeatureCollection {
  if (!input || typeof input !== 'object') {
    throw new Error('Parsed output is not a valid GeoJSON object.');
  }
  const obj = input as Record<string, unknown>;
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    return obj as unknown as GeoJSON.FeatureCollection;
  }
  if (obj.type === 'Feature') {
    return { type: 'FeatureCollection', features: [obj as unknown as GeoJSON.Feature] };
  }
  if (typeof obj.type === 'string' && ('coordinates' in obj || 'geometries' in obj)) {
    return {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: obj as unknown as GeoJSON.Geometry }],
    };
  }
  if (Array.isArray(input)) {
    // shpjs can return an array of FeatureCollections if a zip contains multiple shapefiles
    const merged: GeoJSON.Feature[] = [];
    for (const item of input) {
      if (item && typeof item === 'object' && 'features' in item && Array.isArray((item as GeoJSON.FeatureCollection).features)) {
        merged.push(...(item as GeoJSON.FeatureCollection).features);
      }
    }
    return { type: 'FeatureCollection', features: merged };
  }
  throw new Error('Unsupported GeoJSON structure.');
}

function buildArcPoints(
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  startDeg: number,
  endDeg: number,
  segments = 32
): number[][] {
  let start = (startDeg * Math.PI) / 180;
  let end = (endDeg * Math.PI) / 180;
  if (end <= start) end += Math.PI * 2;
  const pts: number[][] = [];
  for (let i = 0; i <= segments; i++) {
    const a = start + ((end - start) * i) / segments;
    const x = cx + radius * Math.cos(a);
    const y = cy + radius * Math.sin(a);
    pts.push(cz !== 0 ? [x, y, cz] : [x, y]);
  }
  return pts;
}

function dxfBulgeArcPoints(v1: DxfVertex, v2: DxfVertex, bulge: number, defaultZ?: number): number[][] {
  if (!bulge || Math.abs(bulge) < 1e-9) {
    const z = v2.z ?? defaultZ;
    return [z !== undefined ? [v2.x, v2.y, z] : [v2.x, v2.y]];
  }
  const dx = v2.x - v1.x;
  const dy = v2.y - v1.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [];

  const theta = 4 * Math.atan(bulge);
  const radius = Math.abs(chord / (2 * Math.sin(theta / 2)));
  const sagitta = Math.abs(bulge) * (chord / 2);
  const apothem = radius - sagitta;
  const mx = (v1.x + v2.x) / 2;
  const my = (v1.y + v2.y) / 2;
  const nx = -dy / chord;
  const ny = dx / chord;
  const sign = bulge > 0 ? 1 : -1;
  const dir = Math.abs(theta) > Math.PI ? -sign : sign;
  const cx = mx + dir * apothem * nx;
  const cy = my + dir * apothem * ny;

  const a1 = Math.atan2(v1.y - cy, v1.x - cx);
  let a2 = Math.atan2(v2.y - cy, v2.x - cx);
  if (bulge > 0 && a2 < a1) a2 += Math.PI * 2;
  if (bulge < 0 && a2 > a1) a2 -= Math.PI * 2;

  const steps = Math.max(4, Math.ceil((Math.abs(a2 - a1) / (Math.PI * 2)) * 24));
  const z = v2.z ?? defaultZ;
  const pts: number[][] = [];
  for (let i = 1; i <= steps; i++) {
    const a = a1 + ((a2 - a1) * i) / steps;
    const x = cx + radius * Math.cos(a);
    const y = cy + radius * Math.sin(a);
    pts.push(z !== undefined ? [x, y, z] : [x, y]);
  }
  return pts;
}

function dxfEntityToFeature(entity: DxfEntity): GeoJSON.Feature | null {
  const baseProps: Record<string, unknown> = {
    dxf_layer: entity.layer ?? '0',
    entity_type: entity.type,
    handle: entity.handle ?? null,
  };
  if (entity.elevation !== undefined) {
    baseProps.elevation = entity.elevation;
  }
  if (entity.text !== undefined) {
    baseProps.text = entity.text;
  }
  if (entity.name !== undefined) {
    baseProps.block_name = entity.name;
  }

  if (entity.type === 'LINE') {
    const pts = entity.vertices;
    if (pts && pts.length >= 2) {
      const coords = pts.map((v) => (v.z !== undefined ? [v.x, v.y, v.z] : [v.x, v.y]));
      return { type: 'Feature', properties: baseProps, geometry: { type: 'LineString', coordinates: coords } };
    }
    if (entity.startPoint && entity.endPoint) {
      const s = entity.startPoint;
      const e = entity.endPoint;
      const coords = [
        s.z !== undefined ? [s.x, s.y, s.z] : [s.x, s.y],
        e.z !== undefined ? [e.x, e.y, e.z] : [e.x, e.y],
      ];
      return { type: 'Feature', properties: baseProps, geometry: { type: 'LineString', coordinates: coords } };
    }
  }

  if (entity.type === 'LWPOLYLINE' || entity.type === 'POLYLINE') {
    const verts = entity.vertices;
    if (!verts || verts.length < 2) return null;
    const defaultZ = entity.elevation;
    const coords: number[][] = [];
    const firstZ = verts[0].z ?? defaultZ;
    coords.push(firstZ !== undefined ? [verts[0].x, verts[0].y, firstZ] : [verts[0].x, verts[0].y]);

    for (let i = 0; i < verts.length - 1; i++) {
      const curr = verts[i];
      const next = verts[i + 1];
      if (curr.bulge) {
        coords.push(...dxfBulgeArcPoints(curr, next, curr.bulge, defaultZ));
      } else {
        const z = next.z ?? defaultZ;
        coords.push(z !== undefined ? [next.x, next.y, z] : [next.x, next.y]);
      }
    }

    const isClosed = Boolean(entity.shape || entity.closed);
    if (isClosed && coords.length >= 3) {
      const first = coords[0];
      const last = coords[coords.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) {
        coords.push([...first]);
      }
      return {
        type: 'Feature',
        properties: baseProps,
        geometry: { type: 'Polygon', coordinates: [coords] },
      };
    }

    return {
      type: 'Feature',
      properties: baseProps,
      geometry: { type: 'LineString', coordinates: coords },
    };
  }

  if (entity.type === 'SPLINE') {
    const pts = entity.fitPoints?.length ? entity.fitPoints : entity.controlPoints;
    if (!pts || pts.length < 2) return null;
    const coords = pts.map((v) => (v.z !== undefined ? [v.x, v.y, v.z] : [v.x, v.y]));
    return { type: 'Feature', properties: baseProps, geometry: { type: 'LineString', coordinates: coords } };
  }

  if (entity.type === 'CIRCLE' && entity.center && entity.radius) {
    const pts = buildArcPoints(entity.center.x, entity.center.y, entity.center.z ?? entity.elevation ?? 0, entity.radius, 0, 360, 48);
    return { type: 'Feature', properties: baseProps, geometry: { type: 'Polygon', coordinates: [pts] } };
  }

  if (entity.type === 'ARC' && entity.center && entity.radius) {
    const pts = buildArcPoints(
      entity.center.x,
      entity.center.y,
      entity.center.z ?? entity.elevation ?? 0,
      entity.radius,
      entity.startAngle ?? 0,
      entity.endAngle ?? 360,
      32
    );
    return { type: 'Feature', properties: baseProps, geometry: { type: 'LineString', coordinates: pts } };
  }

  if ((entity.type === 'POINT' || entity.type === 'TEXT' || entity.type === 'MTEXT' || entity.type === 'INSERT') && entity.position) {
    const p = entity.position;
    const coord = p.z !== undefined ? [p.x, p.y, p.z] : [p.x, p.y];
    return { type: 'Feature', properties: baseProps, geometry: { type: 'Point', coordinates: coord } };
  }

  return null;
}

function parseDxfText(dxfContent: string): GeoJSON.FeatureCollection {
  const parser = new DxfParser();
  const parsed = parser.parseSync(dxfContent);
  const features: GeoJSON.Feature[] = [];
  for (const entity of parsed.entities ?? []) {
    const feat = dxfEntityToFeature(entity);
    if (feat) features.push(feat);
  }
  return { type: 'FeatureCollection', features };
}

function coordsContainZOrM(coords: unknown): { hasZ: boolean; hasM: boolean } {
  let hasZ = false;
  let hasM = false;

  function scan(node: unknown) {
    if (!Array.isArray(node)) return;
    if (node.length > 0 && typeof node[0] === 'number') {
      if (node.length >= 3 && node[2] !== undefined && node[2] !== null) hasZ = true;
      if (node.length >= 4 && node[3] !== undefined && node[3] !== null) hasM = true;
      return;
    }
    for (const child of node) scan(child);
  }

  scan(coords);
  return { hasZ, hasM };
}

export function extractFirstZFromGeometry(geometry: GeoJSON.Geometry | null): number | null {
  if (!geometry) return null;
  if (geometry.type === 'GeometryCollection') {
    for (const g of geometry.geometries) {
      const val = extractFirstZFromGeometry(g);
      if (val !== null) return val;
    }
    return null;
  }

  function findFirst(node: unknown): number | null {
    if (!Array.isArray(node)) return null;
    if (node.length > 0 && typeof node[0] === 'number') {
      if (node.length >= 3 && typeof node[2] === 'number' && Number.isFinite(node[2])) {
        return node[2];
      }
      return null;
    }
    for (const child of node) {
      const found = findFirst(child);
      if (found !== null) return found;
    }
    return null;
  }

  return findFirst(geometry.coordinates);
}

export function inspectFeatureCollection(fc: GeoJSON.FeatureCollection): {
  detectedFields: DetectedField[];
  hasZVertices: boolean;
  hasMValues: boolean;
  multipartCount: number;
} {
  let hasZVertices = false;
  let hasMValues = false;
  let multipartCount = 0;

  const fieldStats = new Map<
    string,
    { types: Set<string>; sample: string; nonNullCount: number }
  >();

  for (const feature of fc.features) {
    if (feature.geometry) {
      if (
        feature.geometry.type === 'MultiPoint' ||
        feature.geometry.type === 'MultiLineString' ||
        feature.geometry.type === 'MultiPolygon' ||
        feature.geometry.type === 'GeometryCollection'
      ) {
        multipartCount++;
      }
      if (feature.geometry.type !== 'GeometryCollection') {
        const zm = coordsContainZOrM(feature.geometry.coordinates);
        if (zm.hasZ) hasZVertices = true;
        if (zm.hasM) hasMValues = true;
      }
    }

    const props = feature.properties ?? {};
    for (const [key, value] of Object.entries(props)) {
      if (!fieldStats.has(key)) {
        fieldStats.set(key, { types: new Set(), sample: '', nonNullCount: 0 });
      }
      const stat = fieldStats.get(key)!;
      if (value !== null && value !== undefined && value !== '') {
        stat.nonNullCount++;
        const t = typeof value;
        if (t === 'number' || (t === 'string' && !Number.isNaN(Number(value)) && value.trim() !== '')) {
          stat.types.add(t === 'number' ? 'number' : 'string');
        } else if (t === 'boolean') {
          stat.types.add('boolean');
        } else {
          stat.types.add('string');
        }
        if (!stat.sample) {
          stat.sample = String(value).slice(0, 32);
        }
      }
    }
  }

  const total = fc.features.length;
  const detectedFields: DetectedField[] = Array.from(fieldStats.entries()).map(([name, stat]) => {
    let type: DetectedField['type'] = 'string';
    if (stat.types.size === 1) {
      const only = Array.from(stat.types)[0];
      type = only === 'number' ? 'number' : only === 'boolean' ? 'boolean' : 'string';
    } else if (stat.types.size > 1) {
      type = 'mixed';
    }
    return {
      name,
      type,
      sample: stat.sample || '—',
      nullCount: Math.max(0, total - stat.nonNullCount),
    };
  });

  if (hasZVertices) {
    const sampleZ = fc.features
      .map((f) => extractFirstZFromGeometry(f.geometry))
      .find((z) => z !== null);
    detectedFields.push({
      name: Z_COORD_SYNTHETIC_FIELD,
      type: 'number',
      sample: sampleZ !== undefined && sampleZ !== null ? String(Math.round(sampleZ * 1000) / 1000) : '0',
      nullCount: 0,
    });
  }

  return { detectedFields, hasZVertices, hasMValues, multipartCount };
}

function pickDefaultElevationField(fields: DetectedField[]): string {
  const candidates = ['elev', 'elevation', 'z', 'level', 'contour', 'val', 'height', Z_COORD_SYNTHETIC_FIELD];
  for (const candidate of candidates) {
    const match = fields.find((f) => f.name.toLowerCase() === candidate);
    if (match) return match.name;
  }
  const numeric = fields.find((f) => f.type === 'number');
  return numeric ? numeric.name : fields[0]?.name ?? '';
}

function pickDefaultLabelField(fields: DetectedField[]): string {
  const realFields = fields.filter((f) => f.name !== Z_COORD_SYNTHETIC_FIELD);
  const candidates = [
    'label',
    'name',
    'text',
    'annotation',
    'title',
    'code',
    'remark',
    'remarks',
    'description',
    'desc',
    'id',
    'dxf_layer',
  ];
  for (const candidate of candidates) {
    const match = realFields.find((f) => f.name.toLowerCase() === candidate);
    if (match) return match.name;
  }
  return realFields[0]?.name ?? '';
}

export async function parseVectorFiles(
  files: File[],
  layerId: LayerId,
  overrideSourceCrs?: SourceCrs
): Promise<IngestedLayerData> {
  if (files.length === 0) {
    throw new Error('No file provided.');
  }

  const primary = files[0];
  const lower = primary.name.toLowerCase();

  let format: IngestedLayerData['format'];
  let defaultSourceCrs: SourceCrs = overrideSourceCrs ?? 'local_tutupan';
  let fc: GeoJSON.FeatureCollection;

  // Support uploading .shp + .dbf (and optional .cpg / .prj) together
  const shpFile = files.find((f) => f.name.toLowerCase().endsWith('.shp'));
  const dbfFile = files.find((f) => f.name.toLowerCase().endsWith('.dbf'));
  const cpgFile = files.find((f) => f.name.toLowerCase().endsWith('.cpg'));
  const prjFile = files.find((f) => f.name.toLowerCase().endsWith('.prj'));

  if (lower.endsWith('.zip')) {
    format = 'shapefile';
    const buf = await primary.arrayBuffer();
    const parsed = await shp(buf);
    fc = normalizeToFeatureCollection(parsed);
  } else if (shpFile) {
    format = 'shapefile';
    const shpBuf = await shpFile.arrayBuffer();
    const dbfBuf = dbfFile ? await dbfFile.arrayBuffer() : undefined;
    const cpgBuf = cpgFile ? await cpgFile.arrayBuffer() : undefined;
    const prjText = prjFile ? await prjFile.text() : undefined;

    const shpInput = {
      shp: shpBuf,
      ...(dbfBuf ? { dbf: dbfBuf } : {}),
      ...(cpgBuf ? { cpg: cpgBuf } : {}),
      ...(prjText ? { prj: prjText } : {}),
    };
    const parsed = await (shp as unknown as (input: typeof shpInput) => Promise<unknown>)(shpInput);
    fc = normalizeToFeatureCollection(parsed);

    if (!dbfFile) {
      fc = {
        type: 'FeatureCollection',
        features: fc.features.map((feat, idx) => ({
          ...feat,
          properties:
            feat.properties && Object.keys(feat.properties).length > 0
              ? feat.properties
              : { shp_id: idx + 1 },
        })),
      };
    }
  } else if (lower.endsWith('.dxf')) {
    format = 'dxf';
    const text = await primary.text();
    fc = parseDxfText(text);
  } else if (lower.endsWith('.kml')) {
    format = 'kml';
    if (!overrideSourceCrs) defaultSourceCrs = 'EPSG:4326';
    const text = await primary.text();
    const xmlDoc = new DOMParser().parseFromString(text, 'text/xml');
    fc = normalizeToFeatureCollection(kmlToGeoJson(xmlDoc));
  } else if (lower.endsWith('.kmz')) {
    format = 'kml';
    if (!overrideSourceCrs) defaultSourceCrs = 'EPSG:4326';
    const zip = await JSZip.loadAsync(await primary.arrayBuffer());
    const kmlEntry = Object.values(zip.files).find((entry) => entry.name.toLowerCase().endsWith('.kml'));
    if (!kmlEntry) {
      throw new Error('KMZ archive does not contain a .kml document.');
    }
    const text = await kmlEntry.async('string');
    const xmlDoc = new DOMParser().parseFromString(text, 'text/xml');
    fc = normalizeToFeatureCollection(kmlToGeoJson(xmlDoc));
  } else if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    format = 'geojson';
    const text = await primary.text();
    const parsed = JSON.parse(text);
    fc = normalizeToFeatureCollection(parsed);
  } else {
    throw new Error(`Unsupported file format: ${primary.name}. Supported: .zip/.shp, .dxf, .kml/.kmz, .geojson/.json.`);
  }

  if (fc.features.length === 0) {
    throw new Error(`No vector features found in ${primary.name}.`);
  }

  const inspection = inspectFeatureCollection(fc);
  const defaultLabelField = pickDefaultLabelField(inspection.detectedFields);

  const previewGeoJson = transformFeatureCollectionTo4326(fc, defaultSourceCrs);

  return {
    layerId,
    fileName: files.map((f) => f.name).join(' + '),
    format,
    sourceCrs: defaultSourceCrs,
    rawGeoJson: fc,
    previewGeoJson,
    detectedFields: inspection.detectedFields,
    hasZVertices: inspection.hasZVertices,
    hasMValues: inspection.hasMValues,
    multipartCount: inspection.multipartCount,
    selectedFields: defaultLabelField ? [defaultLabelField] : [],
    contourElevationField: pickDefaultElevationField(inspection.detectedFields),
    ingestedAt: new Date().toISOString(),
  };
}
