import proj4 from 'proj4';
import { TUTUPAN_CALIBRATION } from '../constants/layers';
import { SourceCrs, TargetCrs } from '../types/spatial';

const EPSG_32750_PROJ = '+proj=utm +zone=50 +south +datum=WGS84 +units=m +no_defs +type=crs';
const EPSG_4326_PROJ = 'EPSG:4326';

proj4.defs('EPSG:32750', EPSG_32750_PROJ);

/**
 * Exact port of Python Ttp2UTM(easting, northing, elevation)
 * Transforms Local Tutupan Site-Calibration coordinates -> UTM Zone 50S (EPSG:32750)
 */
export function ttp2Utm(
  easting: number,
  northing: number,
  elevation = 0
): [number, number, number] {
  const { rotDeg, dx, dy, sf, ox, oy, olocx, olocy, inclinedPlane } = TUTUPAN_CALIBRATION;

  const x1 = (easting - olocx) / sf + olocx;
  const y1 = (northing - olocy) / sf + olocy;
  const x2 = x1 - dx;
  const y2 = y1 - dy;

  const rad = (-rotDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);

  const x3 = (x2 - ox) * cosR - (y2 - oy) * sinR + ox;
  const y3 = (y2 - oy) * cosR + (x2 - ox) * sinR + oy;

  const z1 =
    ((northing - inclinedPlane.originNorthing) * -inclinedPlane.slopeNorthing) / 1_000_000 +
    ((easting - inclinedPlane.originEasting) * -inclinedPlane.slopeEasting) / 1_000_000 +
    inclinedPlane.zOffset +
    elevation;

  return [
    Math.round(x3 * 1000) / 1000,
    Math.round(y3 * 1000) / 1000,
    Math.round(z1 * 1000) / 1000,
  ];
}

/**
 * Mathematical inverse of Ttp2UTM: UTM Zone 50S (EPSG:32750) -> Local Tutupan coordinates
 * Used for live map cursor telemetry and reverse validation checks.
 */
export function utm2Ttp(
  utmX: number,
  utmY: number,
  utmZ = 0
): [number, number, number] {
  const { rotDeg, dx, dy, sf, ox, oy, olocx, olocy, inclinedPlane } = TUTUPAN_CALIBRATION;

  const invRad = (rotDeg * Math.PI) / 180;
  const cosR = Math.cos(invRad);
  const sinR = Math.sin(invRad);

  const x2 = (utmX - ox) * cosR - (utmY - oy) * sinR + ox;
  const y2 = (utmY - oy) * cosR + (utmX - ox) * sinR + oy;

  const x1 = x2 + dx;
  const y1 = y2 + dy;

  const easting = (x1 - olocx) * sf + olocx;
  const northing = (y1 - olocy) * sf + olocy;

  const elevation =
    utmZ -
    (((northing - inclinedPlane.originNorthing) * -inclinedPlane.slopeNorthing) / 1_000_000 +
      ((easting - inclinedPlane.originEasting) * -inclinedPlane.slopeEasting) / 1_000_000 +
      inclinedPlane.zOffset);

  return [
    Math.round(easting * 1000) / 1000,
    Math.round(northing * 1000) / 1000,
    Math.round(elevation * 1000) / 1000,
  ];
}

export function utm50SToWgs84(x: number, y: number): [number, number] {
  const [lon, lat] = proj4('EPSG:32750', EPSG_4326_PROJ, [x, y]);
  return [lon, lat];
}

export function wgs84ToUtm50S(lon: number, lat: number): [number, number] {
  const [x, y] = proj4(EPSG_4326_PROJ, 'EPSG:32750', [lon, lat]);
  return [x, y];
}

/**
 * Transforms a single [x, y] coordinate from sourceCrs to targetCrs (strictly 2D).
 */
export function transformCoord2D(
  coord: number[],
  sourceCrs: SourceCrs,
  targetCrs: TargetCrs
): [number, number] {
  const x = coord[0];
  const y = coord[1];

  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return [x, y];
  }

  let utmX: number;
  let utmY: number;

  if (sourceCrs === 'local_tutupan') {
    const [tx, ty] = ttp2Utm(x, y, coord[2] ?? 0);
    utmX = tx;
    utmY = ty;
  } else if (sourceCrs === 'EPSG:32750') {
    if (targetCrs === 'EPSG:32750') {
      return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
    }
    utmX = x;
    utmY = y;
  } else {
    // Source is EPSG:4326
    if (targetCrs === 'EPSG:4326') {
      return [x, y];
    }
    const [ux, uy] = wgs84ToUtm50S(x, y);
    return [Math.round(ux * 1000) / 1000, Math.round(uy * 1000) / 1000];
  }

  if (targetCrs === 'EPSG:32750') {
    return [Math.round(utmX * 1000) / 1000, Math.round(utmY * 1000) / 1000];
  }

  const [lon, lat] = utm50SToWgs84(utmX, utmY);
  return [lon, lat];
}

function mapCoordsRecursive(
  coords: unknown,
  sourceCrs: SourceCrs,
  targetCrs: TargetCrs
): unknown {
  if (!Array.isArray(coords)) return coords;
  if (coords.length > 0 && typeof coords[0] === 'number') {
    return transformCoord2D(coords as number[], sourceCrs, targetCrs);
  }
  return coords.map((item) => mapCoordsRecursive(item, sourceCrs, targetCrs));
}

export function transformGeometryTo2D(
  geometry: GeoJSON.Geometry,
  sourceCrs: SourceCrs,
  targetCrs: TargetCrs
): GeoJSON.Geometry {
  if (geometry.type === 'GeometryCollection') {
    return {
      type: 'GeometryCollection',
      geometries: geometry.geometries.map((g) => transformGeometryTo2D(g, sourceCrs, targetCrs)),
    };
  }
  return {
    type: geometry.type,
    coordinates: mapCoordsRecursive(geometry.coordinates, sourceCrs, targetCrs),
  } as GeoJSON.Geometry;
}

export function transformFeatureCollectionTo4326(
  fc: GeoJSON.FeatureCollection,
  sourceCrs: SourceCrs
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: fc.features.map((f) => ({
      type: 'Feature',
      properties: f.properties ? { ...f.properties } : {},
      geometry: f.geometry ? transformGeometryTo2D(f.geometry, sourceCrs, 'EPSG:4326') : (null as unknown as GeoJSON.Geometry),
    })),
  };
}
