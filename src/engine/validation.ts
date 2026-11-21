import * as turf from '@turf/turf';
import { LAYER_CATALOG } from '../constants/layers';
import {
  IngestedLayerData,
  LayerId,
  LayerValidationSummary,
  ValidationIssue,
} from '../types/spatial';
import { transformCoord2D } from './crsTransform';
import { parseElevationToInteger } from './geoprocessor';
import { extractFirstZFromGeometry, Z_COORD_SYNTHETIC_FIELD } from './vectorParser';

function extractNumericCoordSample(coords: unknown): number[] | null {
  if (!Array.isArray(coords)) return null;
  if (coords.length > 0 && typeof coords[0] === 'number') {
    return coords as number[];
  }
  for (const child of coords) {
    const found = extractNumericCoordSample(child);
    if (found) return found;
  }
  return null;
}

function hasInvalidNumbers(coords: unknown): boolean {
  if (!Array.isArray(coords)) return true;
  if (coords.length > 0 && typeof coords[0] === 'number') {
    const c = coords as number[];
    return c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1]);
  }
  if (coords.length === 0) return true;
  return coords.some((child) => hasInvalidNumbers(child));
}

function computeSafeCentroid4326(
  feature: GeoJSON.Feature,
  sourceCrs: IngestedLayerData['sourceCrs']
): [number, number] | null {
  if (!feature.geometry) return null;
  try {
    const c = turf.centroid(feature as turf.AllGeoJSON);
    const [x, y] = c.geometry.coordinates;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return transformCoord2D([x, y], sourceCrs, 'EPSG:4326');
  } catch {
    if (feature.geometry.type !== 'GeometryCollection') {
      const sample = extractNumericCoordSample(feature.geometry.coordinates);
      if (sample && Number.isFinite(sample[0]) && Number.isFinite(sample[1])) {
        return transformCoord2D(sample, sourceCrs, 'EPSG:4326');
      }
    }
    return null;
  }
}

function ringIsClosed(ring: number[][]): boolean {
  if (ring.length < 4) return false;
  const first = ring[0];
  const last = ring[ring.length - 1];
  return (
    Math.abs(first[0] - last[0]) < 1e-9 &&
    Math.abs(first[1] - last[1]) < 1e-9
  );
}

export function validateAllIngestedLayers(
  ingested: Partial<Record<LayerId, IngestedLayerData>>
): {
  issues: ValidationIssue[];
  summaries: Record<LayerId, LayerValidationSummary>;
} {
  const issues: ValidationIssue[] = [];
  const summaries = {} as Record<LayerId, LayerValidationSummary>;

  for (const def of LAYER_CATALOG) {
    const data = ingested[def.id];
    if (!data) continue;

    let errorCount = 0;
    let warningCount = 0;
    const featureErrors = new Set<number>();

    const features = data.rawGeoJson.features;
    for (let i = 0; i < features.length; i++) {
      const feature = features[i];
      const centroid4326 = computeSafeCentroid4326(feature, data.sourceCrs);

      const pushIssue = (
        severity: 'error' | 'warning',
        ruleCode: string,
        message: string
      ) => {
        if (severity === 'error') {
          errorCount++;
          featureErrors.add(i);
        } else {
          warningCount++;
        }
        issues.push({
          id: `${def.id}-${i}-${ruleCode}-${issues.length}`,
          layerId: def.id,
          layerLabel: def.label,
          featureIndex: i,
          severity,
          ruleCode,
          message,
          centroid4326,
        });
      };

      // 1. Null / Empty geometry check
      if (!feature.geometry) {
        pushIssue('error', 'NULL_GEOMETRY', 'Feature has a null or missing geometry.');
        continue;
      }

      const geom = feature.geometry;
      if (geom.type !== 'GeometryCollection' && hasInvalidNumbers(geom.coordinates)) {
        pushIssue('error', 'INVALID_COORDS', 'Geometry contains empty, NaN, or infinite coordinates.');
        continue;
      }

      // 2. Geometry type conformance
      if (geom.type === 'GeometryCollection') {
        pushIssue(
          'warning',
          'GEOM_COLLECTION',
          `GeometryCollection detected; automatic workflow will flatten to ${def.category} singleparts.`
        );
      } else if (!def.expectedTypes.includes(geom.type as typeof def.expectedTypes[number])) {
        pushIssue(
          'error',
          'TYPE_MISMATCH',
          `Expected ${def.category} (${def.expectedTypes.join(' / ')}), found ${geom.type}.`
        );
        continue;
      }

      // 3. Multipart check (auto-remediated by workflow)
      if (
        geom.type === 'MultiPoint' ||
        geom.type === 'MultiLineString' ||
        geom.type === 'MultiPolygon'
      ) {
        pushIssue(
          'warning',
          'MULTIPART_GEOM',
          `${geom.type} contains multiple parts; workflow will explode to singlepart.`
        );
      }

      // 4. Z / M presence check (auto-remediated by workflow)
      const sample = geom.type !== 'GeometryCollection' ? extractNumericCoordSample(geom.coordinates) : null;
      if (sample && sample.length >= 3) {
        pushIssue(
          'warning',
          'HAS_Z_OR_M',
          `Coordinate dimension ${sample.length}D detected; workflow will strip Z and M values.`
        );
      }

      // 5. Category-specific topological integrity
      if (def.category === 'Polyline' && (geom.type === 'LineString' || geom.type === 'MultiLineString')) {
        const lines = geom.type === 'LineString' ? [geom.coordinates] : geom.coordinates;
        for (const line of lines) {
          if (line.length < 2) {
            pushIssue('error', 'DEGENERATE_LINE', 'LineString has fewer than 2 vertices.');
          } else {
            const len = turf.length(turf.lineString(line.map((c) => [c[0], c[1]])), { units: 'meters' });
            if (len === 0) {
              pushIssue('error', 'ZERO_LENGTH', 'LineString has zero spatial length (identical vertices).');
            }
          }
        }
      }

      if (def.category === 'Polygon' && (geom.type === 'Polygon' || geom.type === 'MultiPolygon')) {
        const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
        for (const polyCoords of polys) {
          if (!polyCoords.length || !ringIsClosed(polyCoords[0])) {
            pushIssue('error', 'UNCLOSED_RING', 'Polygon exterior ring is unclosed or has fewer than 4 vertices.');
            continue;
          }
          try {
            const poly2d = turf.polygon(polyCoords.map((ring) => ring.map((c) => [c[0], c[1]])));
            if (turf.area(poly2d) <= 0) {
              pushIssue('error', 'ZERO_AREA', 'Polygon has zero area.');
            }
            const selfIntersections = turf.kinks(poly2d);
            if (selfIntersections.features.length > 0) {
              pushIssue(
                'error',
                'SELF_INTERSECTION',
                `Polygon exhibits ${selfIntersections.features.length} self-intersection(s).`
              );
            }
          } catch {
            pushIssue('error', 'INVALID_POLYGON', 'Polygon geometry failed topological ring validation.');
          }
        }
      }

      // 6. Attribute & Schema Mapping Checks
      const props = feature.properties ?? {};
      if (def.isContourParticipant) {
        const elevField = data.contourElevationField;
        if (!elevField) {
          pushIssue(
            'error',
            'NO_ELEV_MAPPING',
            'No source elevation field mapped for contour -> "elev" normalization.'
          );
        } else {
          const rawVal =
            elevField === Z_COORD_SYNTHETIC_FIELD
              ? extractFirstZFromGeometry(geom)
              : props[elevField];
          const intElev = parseElevationToInteger(rawVal);
          if (intElev === null) {
            pushIssue(
              'error',
              'INVALID_ELEV_VALUE',
              `Mapped elevation field "${elevField}" cannot be converted to an integer.`
            );
          }
        }
      } else {
        const labelField = data.selectedFields[0];
        if (!labelField) {
          if (i === 0) {
            pushIssue(
              'warning',
              'NO_LABEL_MAPPING',
              'No source field mapped to "label"; output PostGIS table will contain only fid and geom.'
            );
          }
        } else {
          const val = props[labelField];
          if (val === null || val === undefined || val === '') {
            pushIssue(
              'warning',
              'NULL_ATTRIBUTE',
              `Mapped source field "${labelField}" (-> "label") is null or empty.`
            );
          }
        }
      }
    }

    summaries[def.id] = {
      layerId: def.id,
      totalFeatures: features.length,
      validFeatures: Math.max(0, features.length - featureErrors.size),
      errorCount,
      warningCount,
      multipartCount: data.multipartCount,
      hasZM: data.hasZVertices || data.hasMValues,
    };
  }

  return { issues, summaries };
}
