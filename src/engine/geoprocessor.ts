import { LAYER_CATALOG, OUTPUT_LAYER_META } from '../constants/layers';
import {
  IngestedLayerData,
  LayerId,
  OutputLayerId,
  ProcessedLayerResult,
  SourceCrs,
  TargetCrs,
} from '../types/spatial';
import { transformCoord2D } from './crsTransform';
import { extractFirstZFromGeometry, Z_COORD_SYNTHETIC_FIELD } from './vectorParser';

function stripZM(coords: number[]): [number, number] {
  return [coords[0], coords[1]];
}

function coordsContainZOrM(geometry: GeoJSON.Geometry): boolean {
  let found = false;
  function scan(node: unknown) {
    if (!Array.isArray(node) || found) return;
    if (node.length > 0 && typeof node[0] === 'number') {
      if (node.length >= 3) found = true;
      return;
    }
    for (const child of node) scan(child);
  }
  if (geometry.type === 'GeometryCollection') {
    return geometry.geometries.some((g) => coordsContainZOrM(g));
  }
  scan(geometry.coordinates);
  return found;
}

/**
 * Step 1 & Step 2: Strip Z & M values and explode any Multipart or GeometryCollection into Singleparts
 */
function to2DSingleparts(
  geometry: GeoJSON.Geometry,
  expectedCategory: 'Polyline' | 'Polygon' | 'Point'
): GeoJSON.Geometry[] {
  if (geometry.type === 'GeometryCollection') {
    const out: GeoJSON.Geometry[] = [];
    for (const sub of geometry.geometries) {
      out.push(...to2DSingleparts(sub, expectedCategory));
    }
    return out;
  }

  if (expectedCategory === 'Point') {
    if (geometry.type === 'Point') {
      return [{ type: 'Point', coordinates: stripZM(geometry.coordinates) }];
    }
    if (geometry.type === 'MultiPoint') {
      return geometry.coordinates.map((pt) => ({
        type: 'Point',
        coordinates: stripZM(pt),
      }));
    }
  }

  if (expectedCategory === 'Polyline') {
    if (geometry.type === 'LineString') {
      return [{ type: 'LineString', coordinates: geometry.coordinates.map(stripZM) }];
    }
    if (geometry.type === 'MultiLineString') {
      return geometry.coordinates.map((line) => ({
        type: 'LineString',
        coordinates: line.map(stripZM),
      }));
    }
  }

  if (expectedCategory === 'Polygon') {
    if (geometry.type === 'Polygon') {
      return [
        {
          type: 'Polygon',
          coordinates: geometry.coordinates.map((ring) => ring.map(stripZM)),
        },
      ];
    }
    if (geometry.type === 'MultiPolygon') {
      return geometry.coordinates.map((poly) => ({
        type: 'Polygon',
        coordinates: poly.map((ring) => ring.map(stripZM)),
      }));
    }
  }

  return [];
}

function transformSinglepartGeometry(
  geom: GeoJSON.Geometry,
  sourceCrs: SourceCrs,
  targetCrs: TargetCrs
): GeoJSON.Geometry {
  if (geom.type === 'Point') {
    return {
      type: 'Point',
      coordinates: transformCoord2D(geom.coordinates, sourceCrs, targetCrs),
    };
  }
  if (geom.type === 'LineString') {
    return {
      type: 'LineString',
      coordinates: geom.coordinates.map((c) => transformCoord2D(c, sourceCrs, targetCrs)),
    };
  }
  if (geom.type === 'Polygon') {
    return {
      type: 'Polygon',
      coordinates: geom.coordinates.map((ring) =>
        ring.map((c) => transformCoord2D(c, sourceCrs, targetCrs))
      ),
    };
  }
  return geom;
}

function sourceCrsDisplayName(crs: SourceCrs): string {
  if (crs === 'local_tutupan') return 'Tutupan Site Calibration';
  if (crs === 'EPSG:32750') return 'EPSG:32750 (UTM 50S)';
  return 'EPSG:4326 (WGS84)';
}

export function parseElevationToInteger(rawElev: unknown): number | null {
  if (rawElev === null || rawElev === undefined || rawElev === '') return null;
  if (typeof rawElev === 'number') {
    return Number.isFinite(rawElev) ? Math.round(rawElev) : null;
  }
  const trimmed = String(rawElev).trim();
  if (!trimmed) return null;

  const direct = Number(trimmed);
  if (Number.isFinite(direct)) {
    return Math.round(direct);
  }

  const unitMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*(?:m|meter|meters|masl)?$/i);
  if (unitMatch) {
    const val = Number(unitMatch[1]);
    return Number.isFinite(val) ? Math.round(val) : null;
  }
  return null;
}

function computeContourLevel(elev: number | null): number | null {
  if (elev === null || !Number.isFinite(elev)) return null;
  const intElev = Math.round(elev);

  if (intElev % 40 === 0) return 6;
  if (intElev % 20 === 0) return 5;
  if (intElev % 10 === 0) return 4;
  if (intElev % 8 === 0) return 3;
  if (intElev % 4 === 0) return 2;
  if (intElev % 2 === 0) return 1;
  return null;
}

/**
 * Executes the complete automatic geoprocessing workflow:
 * - Standard layers: 1) Remove Z/M, 2) Multipart -> Singlepart, 3) Rename selected field -> "label", 4) Drop others, 5) Transform CRS
 * - Contour minor & major: 1) Ingest, 2) Auto geoprocessing (Z/M strip, singlepart, CRS transform),
 *   3) Merge, 4) Create "elev" (INTEGER), 5) Copy/convert mapped value to "elev", 6) Assign "level" (1-6), 7) Drop all fields except "elev" & "level"
 */
export function runGeoprocessingPipeline(
  ingested: Partial<Record<LayerId, IngestedLayerData>>,
  targetCrs: TargetCrs
): ProcessedLayerResult[] {
  const results: ProcessedLayerResult[] = [];

  // 1. Handle Contour Minor + Contour Major Merge Workflow
  const minor = ingested.contour_minor;
  const major = ingested.contour_major;

  if (minor || major) {
    const contourInputs = [
      ...(minor ? [{ def: LAYER_CATALOG.find((l) => l.id === 'contour_minor')!, data: minor }] : []),
      ...(major ? [{ def: LAYER_CATALOG.find((l) => l.id === 'contour_major')!, data: major }] : []),
    ];

    const exportFeatures: GeoJSON.Feature[] = [];
    const displayFeatures: GeoJSON.Feature[] = [];
    let inputFeatureCount = 0;
    let zmStrippedCount = 0;
    const droppedFieldSet = new Set<string>();
    const sourceLabels: string[] = [];
    const sourceCrsNames = new Set<string>();

    // Collect newly added custom fields across contour participants (never drop on merge/export)
    const customFieldsMap = new Map<string, 'REAL' | 'INTEGER' | 'TEXT'>();
    for (const { data } of contourInputs) {
      for (const cf of data.customAddedFields ?? []) {
        if (cf.name !== 'elev' && cf.name !== 'level' && !customFieldsMap.has(cf.name)) {
          customFieldsMap.set(cf.name, cf.type);
        }
      }
    }
    const customFieldList = Array.from(customFieldsMap.entries()).map(([name, type]) => ({
      name,
      type,
    }));

    for (const { def, data } of contourInputs) {
      sourceLabels.push(def.label);
      sourceCrsNames.add(sourceCrsDisplayName(data.sourceCrs));
      inputFeatureCount += data.rawGeoJson.features.length;

      for (const f of data.detectedFields) {
        if (
          f.name !== 'elev' &&
          f.name !== 'level' &&
          f.name !== Z_COORD_SYNTHETIC_FIELD &&
          !customFieldsMap.has(f.name)
        ) {
          droppedFieldSet.add(f.name);
        }
      }

      for (const feature of data.rawGeoJson.features) {
        if (!feature.geometry) continue;
        if (coordsContainZOrM(feature.geometry)) zmStrippedCount++;

        // Capture elevation value before Z/M removal if mapped to __z_coord
        const mappedField = data.contourElevationField;
        const rawElev =
          mappedField === Z_COORD_SYNTHETIC_FIELD
            ? extractFirstZFromGeometry(feature.geometry)
            : feature.properties?.[mappedField];

        const parsedElev = parseElevationToInteger(rawElev);

        // Steps 1 & 2: Remove Z/M and explode Multipart -> Singlepart
        const singleparts = to2DSingleparts(feature.geometry, 'Polyline');
        for (const sp of singleparts) {
          // Merge -> Create "elev" (INTEGER) -> Assign "level" -> Retain custom added fields -> Drop original fields
          const cleanProps: Record<string, unknown> = {
            elev: parsedElev,
            level: computeContourLevel(parsedElev),
          };
          for (const cf of customFieldList) {
            cleanProps[cf.name] = feature.properties?.[cf.name] ?? null;
          }
          exportFeatures.push({
            type: 'Feature',
            properties: cleanProps,
            geometry: transformSinglepartGeometry(sp, data.sourceCrs, targetCrs),
          });
          displayFeatures.push({
            type: 'Feature',
            properties: { ...cleanProps },
            geometry: transformSinglepartGeometry(sp, data.sourceCrs, 'EPSG:4326'),
          });
        }
      }
    }

    const meta = OUTPUT_LAYER_META.contour;
    const contourFields: { name: string; type: 'REAL' | 'INTEGER' | 'TEXT' }[] = [
      { name: 'elev', type: 'INTEGER' },
      { name: 'level', type: 'INTEGER' },
      ...customFieldList,
    ];
    results.push({
      outputLayerId: 'contour',
      label: meta.label,
      tableName: meta.tableName,
      category: meta.category,
      color: meta.color,
      lineWidth: meta.lineWidth,
      targetCrs,
      exportGeoJson: { type: 'FeatureCollection', features: exportFeatures },
      displayGeoJson: { type: 'FeatureCollection', features: displayFeatures },
      fields: contourFields,
      customFieldNames: customFieldList.map((cf) => cf.name),
      stats: {
        outputLayerId: 'contour',
        outputLabel: meta.label,
        sourceLayers: sourceLabels,
        geometryType: 'Polyline',
        inputFeatureCount,
        outputSinglepartCount: exportFeatures.length,
        zmStrippedCount,
        droppedFields: Array.from(droppedFieldSet),
        keptFields: contourFields.map((f) => f.name),
        sourceCrsLabel: Array.from(sourceCrsNames).join(' + '),
        targetCrs,
      },
    });
  }

  // 2. Handle All Other 13 Standard Layers
  for (const def of LAYER_CATALOG) {
    if (def.isContourParticipant) continue;
    const data = ingested[def.id];
    if (!data) continue;

    const exportFeatures: GeoJSON.Feature[] = [];
    const displayFeatures: GeoJSON.Feature[] = [];
    let zmStrippedCount = 0;

    const customFieldList = (data.customAddedFields ?? []).filter((cf) => cf.name !== 'label');
    const customFieldSet = new Set(customFieldList.map((cf) => cf.name));

    const allFieldNames = data.detectedFields
      .filter((f) => f.name !== Z_COORD_SYNTHETIC_FIELD)
      .map((f) => f.name);
    const sourceLabelField = data.selectedFields.find((f) => allFieldNames.includes(f)) ?? '';
    const droppedFields = allFieldNames.filter(
      (f) => f !== sourceLabelField && !customFieldSet.has(f)
    );

    for (const feature of data.rawGeoJson.features) {
      if (!feature.geometry) continue;
      if (coordsContainZOrM(feature.geometry)) zmStrippedCount++;

      // Steps 3 & 4: Rename selected field to "label", keep custom added fields, drop all other original fields
      const rawVal = sourceLabelField ? feature.properties?.[sourceLabelField] : undefined;
      const labelValue =
        rawVal !== undefined && rawVal !== null && String(rawVal) !== ''
          ? String(rawVal)
          : null;
      const prunedProps: Record<string, unknown> = sourceLabelField ? { label: labelValue } : {};
      for (const cf of customFieldList) {
        prunedProps[cf.name] = feature.properties?.[cf.name] ?? null;
      }

      // Steps 1 & 2: Remove Z/M and explode Multipart -> Singlepart
      const singleparts = to2DSingleparts(feature.geometry, def.category);
      for (const sp of singleparts) {
        exportFeatures.push({
          type: 'Feature',
          properties: { ...prunedProps },
          geometry: transformSinglepartGeometry(sp, data.sourceCrs, targetCrs),
        });
        displayFeatures.push({
          type: 'Feature',
          properties: { ...prunedProps },
          geometry: transformSinglepartGeometry(sp, data.sourceCrs, 'EPSG:4326'),
        });
      }
    }

    const outId: OutputLayerId = def.outputLayerId;
    const meta = OUTPUT_LAYER_META[outId];
    const outputFields: { name: string; type: 'REAL' | 'INTEGER' | 'TEXT' }[] = [
      ...(sourceLabelField ? [{ name: 'label', type: 'TEXT' as const }] : []),
      ...customFieldList,
    ];
    results.push({
      outputLayerId: outId,
      label: meta.label,
      tableName: meta.tableName,
      category: meta.category,
      color: meta.color,
      lineWidth: meta.lineWidth,
      dashArray: meta.dashArray,
      targetCrs,
      exportGeoJson: { type: 'FeatureCollection', features: exportFeatures },
      displayGeoJson: { type: 'FeatureCollection', features: displayFeatures },
      fields: outputFields,
      customFieldNames: customFieldList.map((cf) => cf.name),
      stats: {
        outputLayerId: outId,
        outputLabel: meta.label,
        sourceLayers: [def.label],
        geometryType: def.category,
        inputFeatureCount: data.rawGeoJson.features.length,
        outputSinglepartCount: exportFeatures.length,
        zmStrippedCount,
        droppedFields,
        keptFields: outputFields.map((f) => f.name),
        sourceCrsLabel: sourceCrsDisplayName(data.sourceCrs),
        targetCrs,
      },
    });
  }

  return results;
}

export interface PreExportFieldCheckReport {
  tableName: string;
  label: string;
  retainedCustomFields: string[];
  droppedOriginalFieldsCount: number;
  restoredMissingFields: string[];
  passed: boolean;
}

/**
 * Pre-export verification check: ensures any newly added custom fields
 * (not from the original ingested dataset) are never dropped before GeoPackage export.
 */
export function verifyAndEnsureCustomFieldsBeforeExport(
  processedLayers: ProcessedLayerResult[],
  ingested: Partial<Record<LayerId, IngestedLayerData>>
): {
  verifiedLayers: ProcessedLayerResult[];
  report: PreExportFieldCheckReport[];
} {
  const report: PreExportFieldCheckReport[] = [];

  const verifiedLayers = processedLayers.map((layer) => {
    const expectedCustomMap = new Map<string, 'REAL' | 'INTEGER' | 'TEXT'>();

    // 1. Custom fields already tracked on the processed layer
    for (const customName of layer.customFieldNames ?? []) {
      const existingMeta = layer.fields.find((f) => f.name === customName);
      expectedCustomMap.set(customName, existingMeta?.type ?? 'TEXT');
    }

    // 2. Custom fields registered on the original ingested source layer(s)
    const sourceIds: LayerId[] =
      layer.outputLayerId === 'contour'
        ? ['contour_minor', 'contour_major']
        : [layer.outputLayerId as LayerId];

    for (const sid of sourceIds) {
      const src = ingested[sid];
      if (!src) continue;
      for (const cf of src.customAddedFields ?? []) {
        if (!expectedCustomMap.has(cf.name)) {
          expectedCustomMap.set(cf.name, cf.type);
        }
      }
    }

    const restoredMissingFields: string[] = [];
    let nextFields = [...layer.fields];

    for (const [name, type] of expectedCustomMap.entries()) {
      if (!nextFields.some((f) => f.name === name)) {
        nextFields.push({ name, type });
        restoredMissingFields.push(name);
      }
    }

    const expectedNames = Array.from(expectedCustomMap.keys());
    const expectedSet = new Set(expectedNames);

    // Ensure every exported feature retains all custom field keys (never dropped)
    let featuresMutated = restoredMissingFields.length > 0;
    const nextExportFeatures = layer.exportGeoJson.features.map((feat) => {
      const props = feat.properties ?? {};
      let missingKey = false;
      for (const name of expectedNames) {
        if (!(name in props)) {
          missingKey = true;
          break;
        }
      }
      if (!missingKey) return feat;
      featuresMutated = true;
      const patchedProps = { ...props };
      for (const name of expectedNames) {
        if (!(name in patchedProps)) {
          patchedProps[name] = null;
        }
      }
      return { ...feat, properties: patchedProps };
    });

    const nextDropped = layer.stats.droppedFields.filter((f) => !expectedSet.has(f));

    report.push({
      tableName: layer.tableName,
      label: layer.label,
      retainedCustomFields: expectedNames,
      droppedOriginalFieldsCount: nextDropped.length,
      restoredMissingFields,
      passed: expectedNames.every((name) => nextFields.some((f) => f.name === name)),
    });

    if (!featuresMutated && nextDropped.length === layer.stats.droppedFields.length) {
      return {
        ...layer,
        customFieldNames: expectedNames,
      };
    }

    return {
      ...layer,
      fields: nextFields,
      customFieldNames: expectedNames,
      exportGeoJson: {
        ...layer.exportGeoJson,
        features: nextExportFeatures,
      },
      stats: {
        ...layer.stats,
        keptFields: nextFields.map((f) => f.name),
        droppedFields: nextDropped,
      },
    };
  });

  return { verifiedLayers, report };
}
