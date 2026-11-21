export type GeometryCategory = 'Polyline' | 'Polygon' | 'Point';

export type LayerId =
  | 'contour_minor'
  | 'contour_major'
  | 'haul_road'
  | 'mine_road'
  | 'road_annotation'
  | 'crest_line'
  | 'toe_line'
  | 'rom'
  | 'sump'
  | 'settling_pond'
  | 'view_point'
  | 'csa'
  | 'water_fill'
  | 'pal_km'
  | 'workshop';

export type OutputLayerId =
  | 'contour'
  | Exclude<LayerId, 'contour_minor' | 'contour_major'>;

export type SourceCrs = 'local_tutupan' | 'EPSG:32750' | 'EPSG:4326';
export type TargetCrs = 'EPSG:4326' | 'EPSG:32750';
export type BasemapMode = 'dark_vector' | 'satellite' | 'orthophoto';

export interface LayerDefinition {
  id: LayerId;
  label: string;
  category: GeometryCategory;
  expectedTypes: ('LineString' | 'MultiLineString' | 'Polygon' | 'MultiPolygon' | 'Point' | 'MultiPoint')[];
  outputLayerId: OutputLayerId;
  outputTableName: string;
  isContourParticipant: boolean;
  color: string;
  lineWidth?: number;
  dashArray?: number[];
}

export interface DetectedField {
  name: string;
  type: 'number' | 'string' | 'boolean' | 'mixed';
  sample: string;
  nullCount: number;
}

export interface CustomFieldMeta {
  name: string;
  type: 'REAL' | 'INTEGER' | 'TEXT';
}

export interface IngestedLayerData {
  layerId: LayerId;
  fileName: string;
  format: 'shapefile' | 'dxf' | 'kml' | 'geojson';
  sourceCrs: SourceCrs;
  rawGeoJson: GeoJSON.FeatureCollection;
  previewGeoJson: GeoJSON.FeatureCollection; // WGS84 for pre-processing preview if needed
  detectedFields: DetectedField[];
  customAddedFields?: CustomFieldMeta[];
  hasZVertices: boolean;
  hasMValues: boolean;
  multipartCount: number;
  selectedFields: string[];
  contourElevationField: string;
  ingestedAt: string;
}

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  id: string;
  layerId: LayerId | OutputLayerId;
  layerLabel: string;
  featureIndex: number;
  severity: ValidationSeverity;
  ruleCode: string;
  message: string;
  centroid4326: [number, number] | null;
}

export interface MapFlyToTarget {
  centroid4326: [number, number];
  title: string;
  subtitle?: string;
  severity?: 'error' | 'warning' | 'info';
  attributes?: Record<string, unknown>;
  nonce?: number;
}

export interface LayerValidationSummary {
  layerId: LayerId;
  totalFeatures: number;
  validFeatures: number;
  errorCount: number;
  warningCount: number;
  multipartCount: number;
  hasZM: boolean;
}

export interface TransformationStats {
  outputLayerId: OutputLayerId;
  outputLabel: string;
  sourceLayers: string[];
  geometryType: GeometryCategory;
  inputFeatureCount: number;
  outputSinglepartCount: number;
  zmStrippedCount: number;
  droppedFields: string[];
  keptFields: string[];
  sourceCrsLabel: string;
  targetCrs: TargetCrs;
}

export interface ProcessedLayerResult {
  outputLayerId: OutputLayerId;
  label: string;
  tableName: string;
  category: GeometryCategory;
  color: string;
  lineWidth?: number;
  dashArray?: number[];
  targetCrs: TargetCrs;
  exportGeoJson: GeoJSON.FeatureCollection;
  displayGeoJson: GeoJSON.FeatureCollection; // Always EPSG:4326 for MapLibre
  fields: { name: string; type: 'REAL' | 'INTEGER' | 'TEXT' }[];
  customFieldNames?: string[];
  stats: TransformationStats;
}

export interface PostGisConfig {
  host: string;
  port: string;
  dbname: string;
  schema: string;
  user: string;
  password: string;
  gpkgFilename: string;
  scriptFormat: 'sh' | 'bat';
}
