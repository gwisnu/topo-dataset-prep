import React, { useEffect, useState } from 'react';
import {
  FileUp,
  Layers,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { LAYER_CATALOG } from '../constants/layers';
import { transformFeatureCollectionTo4326 } from '../engine/crsTransform';
import { parseVectorFiles, Z_COORD_SYNTHETIC_FIELD } from '../engine/vectorParser';
import {
  GeometryCategory,
  IngestedLayerData,
  LayerId,
  SourceCrs,
} from '../types/spatial';

interface IngestionModalProps {
  isOpen: boolean;
  initialFocusLayerId?: LayerId | null;
  ingested: Partial<Record<LayerId, IngestedLayerData>>;
  onUpsertLayer: (layerId: LayerId, data: IngestedLayerData) => void;
  onRemoveLayer: (layerId: LayerId) => void;
  onClose: () => void;
}

const CATEGORIES: GeometryCategory[] = ['Polyline', 'Polygon', 'Point'];

export const IngestionModal: React.FC<IngestionModalProps> = ({
  isOpen,
  initialFocusLayerId,
  ingested,
  onUpsertLayer,
  onRemoveLayer,
  onClose,
}) => {
  const [activeCategory, setActiveCategory] = useState<GeometryCategory>('Polyline');
  const [loadingLayerId, setLoadingLayerId] = useState<LayerId | null>(null);
  const [errorByLayer, setErrorByLayer] = useState<Partial<Record<LayerId, string>>>({});

  useEffect(() => {
    if (isOpen && initialFocusLayerId) {
      const cat = LAYER_CATALOG.find((l) => l.id === initialFocusLayerId)?.category;
      if (cat) setActiveCategory(cat);
    }
  }, [isOpen, initialFocusLayerId]);

  if (!isOpen) return null;

  const handleFileUpload = async (layerId: LayerId, fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setLoadingLayerId(layerId);
    setErrorByLayer((prev) => ({ ...prev, [layerId]: undefined }));

    try {
      const existing = ingested[layerId];
      const parsed = await parseVectorFiles(files, layerId, existing?.sourceCrs);
      onUpsertLayer(layerId, parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to parse vector file.';
      setErrorByLayer((prev) => ({ ...prev, [layerId]: msg }));
    } finally {
      setLoadingLayerId(null);
    }
  };

  const handleSourceCrsChange = (layerId: LayerId, newCrs: SourceCrs) => {
    const existing = ingested[layerId];
    if (!existing) return;
    const updatedPreview = transformFeatureCollectionTo4326(existing.rawGeoJson, newCrs);
    onUpsertLayer(layerId, {
      ...existing,
      sourceCrs: newCrs,
      previewGeoJson: updatedPreview,
    });
  };

  const handleLabelFieldChange = (layerId: LayerId, fieldName: string) => {
    const existing = ingested[layerId];
    if (!existing) return;
    onUpsertLayer(layerId, {
      ...existing,
      selectedFields: fieldName ? [fieldName] : [],
    });
  };

  const handleContourElevChange = (layerId: LayerId, fieldName: string) => {
    const existing = ingested[layerId];
    if (!existing) return;
    onUpsertLayer(layerId, {
      ...existing,
      contourElevationField: fieldName,
    });
  };

  const categoryLayers = LAYER_CATALOG.filter((l) => l.category === activeCategory);
  const totalIngested = Object.keys(ingested).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[90vh] bg-[#0B0E17] border border-[#1E293B] rounded-lg flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#1E293B] flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Data Ingestion Form
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Assign Shapefile (.zip or .shp+.dbf), DXF, KML/KMZ, or GeoJSON datasets and map PostGIS schema fields
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Data Ingestion Form"
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="px-6 py-3 border-b border-[#1E293B] bg-[#07090E] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-[#111827] border border-[#1E293B] rounded-md">
            {CATEGORIES.map((cat) => {
              const group = LAYER_CATALOG.filter((l) => l.category === cat);
              const loaded = group.filter((l) => Boolean(ingested[l.id])).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveCategory(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    activeCategory === cat
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cat} ({loaded}/{group.length})
                </button>
              );
            })}
          </div>

          <div className="text-xs text-slate-400 font-mono tabular-nums">
            {totalIngested} / 15 layers assigned
          </div>
        </div>

        {/* Layer Upload & Mapping List */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {categoryLayers.map((def) => {
            const data = ingested[def.id];
            const isLoading = loadingLayerId === def.id;
            const err = errorByLayer[def.id];
            const isFocused = initialFocusLayerId === def.id;

            return (
              <div
                key={def.id}
                className={`border rounded-md p-4 transition-colors ${
                  isFocused
                    ? 'bg-[#111827] border-cyan-500/60'
                    : 'bg-[#111827] border-[#1E293B]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  {/* Layer Identity */}
                  <div className="flex items-start gap-3 min-w-[220px]">
                    <span
                      className="w-3 h-3 mt-1 rounded-xs shrink-0"
                      style={{ backgroundColor: def.color }}
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-100">{def.label}</h3>
                        <span className="text-[11px] font-mono text-slate-500">
                          -&gt; {def.outputTableName}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {def.isContourParticipant
                          ? 'Contour merge workflow: Z/M strip, singlepart, merge minor+major, convert "elev" (INTEGER), assign "level" (1–6), drop others.'
                          : 'Standard workflow: Z/M strip, singlepart, rename selected field -> "label", drop others, CRS transform.'}
                      </p>
                    </div>
                  </div>

                  {/* Upload & CRS Controls */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    {data && (
                      <select
                        value={data.sourceCrs}
                        onChange={(e) => handleSourceCrsChange(def.id, e.target.value as SourceCrs)}
                        aria-label={`Source CRS for ${def.label}`}
                        className="px-2.5 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-200 rounded focus:outline-none focus:border-cyan-500"
                      >
                        <option value="local_tutupan">Source: Tutupan Local</option>
                        <option value="EPSG:32750">Source: EPSG:32750</option>
                        <option value="EPSG:4326">Source: EPSG:4326</option>
                      </select>
                    )}

                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#07090E] border border-[#1E293B] hover:border-cyan-500/60 text-slate-200 rounded cursor-pointer transition-colors whitespace-nowrap">
                      <FileUp className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{isLoading ? 'Parsing...' : data ? 'Replace File' : 'Select Vector File'}</span>
                      <input
                        type="file"
                        multiple
                        accept=".zip,.shp,.dbf,.prj,.shx,.dxf,.kml,.kmz,.geojson,.json"
                        onChange={(e) => {
                          handleFileUpload(def.id, e.target.files);
                          e.target.value = '';
                        }}
                        className="sr-only"
                      />
                    </label>

                    {data && (
                      <button
                        type="button"
                        onClick={() => onRemoveLayer(def.id)}
                        title={`Remove ${def.label} dataset`}
                        className="p-1.5 text-slate-400 hover:text-rose-400 border border-[#1E293B] rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {err && (
                  <div className="mt-3 px-3 py-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded">
                    {err}
                  </div>
                )}

                {!data && !err && (
                  <div className="mt-3 border border-dashed border-[#1E293B] rounded px-4 py-2.5 flex items-center justify-between text-xs text-slate-500">
                    <span className="flex items-center gap-2">
                      <UploadCloud className="w-3.5 h-3.5" />
                      Supports Shapefile (.zip or .shp + .dbf), DXF (.dxf), KML/KMZ, or GeoJSON
                    </span>
                    <span className="font-mono text-[11px]">{def.expectedTypes[0]}</span>
                  </div>
                )}

                {/* Schema Field Mapping Section when File is Loaded */}
                {data && (
                  <div className="mt-4 pt-3.5 border-t border-[#1E293B] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
                      <div className="flex items-center gap-2">
                        <Layers className="w-3.5 h-3.5 text-cyan-400" />
                        <span className="font-mono text-slate-200">{data.fileName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{data.rawGeoJson.features.length} features</span>
                        <span aria-hidden="true">·</span>
                        <span>{data.multipartCount} multipart</span>
                        <span aria-hidden="true">·</span>
                        <span>{data.hasZVertices || data.hasMValues ? 'Contains Z/M (will strip)' : '2D'}</span>
                      </div>
                    </div>

                    {def.isContourParticipant ? (
                      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#07090E] border border-[#1E293B] rounded p-3">
                        <div className="space-y-0.5">
                          <div className="text-xs font-medium text-slate-200">
                            Elevation Source Field -&gt; <span className="font-mono text-amber-400">"elev" (INTEGER)</span>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Text or numeric source values will be converted to integer "elev"; all other attributes will be dropped after merge.
                          </div>
                        </div>
                        <select
                          value={data.contourElevationField}
                          onChange={(e) => handleContourElevChange(def.id, e.target.value)}
                          aria-label={`Elevation field mapping for ${def.label}`}
                          className="min-w-[220px] px-3 py-1.5 text-xs font-mono bg-[#111827] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                        >
                          <option value="">-- Select source field --</option>
                          {data.detectedFields.map((field) => (
                            <option key={field.name} value={field.name}>
                              {field.name === Z_COORD_SYNTHETIC_FIELD
                                ? `Geometry Z Coordinate (e.g. ${field.sample})`
                                : `${field.name} (${field.type}, e.g. ${field.sample})`}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#07090E] border border-[#1E293B] rounded p-3">
                        <div className="space-y-0.5">
                          <div className="text-xs font-medium text-slate-200">
                            Source Field -&gt; <span className="font-mono text-cyan-400">"label" (TEXT)</span>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Selected field will be renamed to "label"; remaining{' '}
                            {Math.max(
                              0,
                              data.detectedFields.filter((f) => f.name !== Z_COORD_SYNTHETIC_FIELD).length -
                                (data.selectedFields[0] ? 1 : 0)
                            )}{' '}
                            attributes will be dropped.
                          </div>
                        </div>

                        {data.detectedFields.filter((f) => f.name !== Z_COORD_SYNTHETIC_FIELD).length === 0 ? (
                          <span className="text-xs text-slate-500">No attribute columns detected</span>
                        ) : (
                          <select
                            value={data.selectedFields[0] ?? ''}
                            onChange={(e) => handleLabelFieldChange(def.id, e.target.value)}
                            aria-label={`Label field mapping for ${def.label}`}
                            className="min-w-[220px] px-3 py-1.5 text-xs font-mono bg-[#111827] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                          >
                            <option value="">-- None (fid, geom only) --</option>
                            {data.detectedFields
                              .filter((f) => f.name !== Z_COORD_SYNTHETIC_FIELD)
                              .map((field) => (
                                <option key={field.name} value={field.name}>
                                  {field.name} ({field.type}, e.g. {field.sample})
                                </option>
                              ))}
                          </select>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-[#1E293B] bg-[#0B0E17] flex items-center justify-between shrink-0">
          <span className="text-xs text-slate-400">
            After ingestion, run <strong className="text-slate-200">Validate</strong> and{' '}
            <strong className="text-slate-200">Run Workflow</strong> in the left panel.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 transition-colors cursor-pointer"
          >
            Apply & Return to Workbench
          </button>
        </div>
      </div>
    </div>
  );
};
