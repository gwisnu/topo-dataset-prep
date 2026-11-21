import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Eye,
  EyeOff,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  XCircle,
} from 'lucide-react';
import { LAYER_CATALOG } from '../constants/layers';
import {
  GeometryCategory,
  IngestedLayerData,
  LayerId,
  LayerValidationSummary,
  OutputLayerId,
  ProcessedLayerResult,
  TargetCrs,
} from '../types/spatial';

interface LayerSidebarProps {
  ingested: Partial<Record<LayerId, IngestedLayerData>>;
  validationSummaries: Partial<Record<LayerId, LayerValidationSummary>>;
  processedLayers: ProcessedLayerResult[];
  visibleLayers: Record<string, boolean>;
  targetCrs: TargetCrs;
  isProcessing: boolean;
  hasValidated: boolean;
  onChangeTargetCrs: (crs: TargetCrs) => void;
  onToggleLayerVisibility: (key: string) => void;
  onOpenIngestionForLayer: (layerId?: LayerId) => void;
  onOpenCalibration: () => void;
  onValidate: () => void;
  onRunGeoprocessing: () => void;
  onOpenExport: () => void;
  onSelectPreviewLayer: (layerId: OutputLayerId | LayerId) => void;
  onExportLayerGeoJson: (outputLayerId: OutputLayerId) => void;
}

const CATEGORIES: GeometryCategory[] = ['Polyline', 'Polygon', 'Point'];

export const LayerSidebar: React.FC<LayerSidebarProps> = ({
  ingested,
  validationSummaries,
  processedLayers,
  visibleLayers,
  targetCrs,
  isProcessing,
  hasValidated,
  onChangeTargetCrs,
  onToggleLayerVisibility,
  onOpenIngestionForLayer,
  onOpenCalibration,
  onValidate,
  onRunGeoprocessing,
  onOpenExport,
  onSelectPreviewLayer,
  onExportLayerGeoJson,
}) => {
  const ingestedCount = Object.keys(ingested).length;
  const processedMap = new Map(processedLayers.map((p) => [p.outputLayerId, p]));

  return (
    <aside className="w-[340px] shrink-0 bg-[#0B0E17] border-r border-[#1E293B] flex flex-col h-full overflow-hidden">
      {/* CRS & Calibration Control Header */}
      <div className="p-4 border-b border-[#1E293B] space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">Target Output CRS</span>
          <button
            type="button"
            onClick={onOpenCalibration}
            className="inline-flex items-center gap-1.5 text-xs text-cyan-400 hover:text-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Tutupan Params
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-[#111827] border border-[#1E293B] rounded-md">
          <button
            type="button"
            onClick={() => onChangeTargetCrs('EPSG:4326')}
            className={`px-2.5 py-1.5 text-xs font-mono font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              targetCrs === 'EPSG:4326'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            EPSG:4326
          </button>
          <button
            type="button"
            onClick={() => onChangeTargetCrs('EPSG:32750')}
            className={`px-2.5 py-1.5 text-xs font-mono font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              targetCrs === 'EPSG:32750'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            EPSG:32750
          </button>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
          <span>{ingestedCount} / 15 layers loaded</span>
          <span aria-hidden="true">·</span>
          <span>{processedLayers.length} PostGIS tables ready</span>
        </div>
      </div>

      {/* 15-Layer Registry */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
        {CATEGORIES.map((category) => {
          const groupLayers = LAYER_CATALOG.filter((l) => l.category === category);
          return (
            <div key={category} className="space-y-1.5">
              <div className="px-2 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-300 tracking-tight">
                  {category} Layers
                </h2>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {groupLayers.filter((l) => Boolean(ingested[l.id])).length}/{groupLayers.length}
                </span>
              </div>

              <div className="space-y-1">
                {groupLayers.map((def) => {
                  const data = ingested[def.id];
                  const summary = validationSummaries[def.id];
                  const processed = processedMap.get(def.outputLayerId);
                  const visibilityKey = processed ? def.outputLayerId : def.id;
                  const isVisible = visibleLayers[visibilityKey] !== false;
                  const hasData = Boolean(data);

                  return (
                    <div
                      key={def.id}
                      className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border transition-colors ${
                        hasData
                          ? 'bg-[#111827] border-[#1E293B] hover:border-slate-700'
                          : 'bg-transparent border-transparent hover:bg-[#111827]/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          hasData
                            ? onSelectPreviewLayer(processed ? def.outputLayerId : def.id)
                            : onOpenIngestionForLayer(def.id)
                        }
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        {/* Geometry Symbology Swatch */}
                        {category === 'Polyline' && (
                          <span
                            className="w-3.5 h-0.5 shrink-0 rounded-full"
                            style={{ backgroundColor: def.color }}
                          />
                        )}
                        {category === 'Polygon' && (
                          <span
                            className="w-3 h-3 shrink-0 rounded-xs border"
                            style={{
                              borderColor: def.color,
                              backgroundColor: `${def.color}33`,
                            }}
                          />
                        )}
                        {category === 'Point' && (
                          <span
                            className="w-2.5 h-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: def.color }}
                          />
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-slate-200 truncate">
                            {def.label}
                          </div>
                          {data ? (
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums truncate">
                              <span className="font-mono">{data.rawGeoJson.features.length}</span>
                              <span aria-hidden="true">·</span>
                              <span className="uppercase">{data.format}</span>
                              {processed && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-emerald-400">Processed</span>
                                </>
                              )}
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-500">Click to ingest file</div>
                          )}
                        </div>
                      </button>

                      {/* Validation status icon + visibility or upload action */}
                      <div className="flex items-center gap-1 shrink-0">
                        {summary && summary.errorCount > 0 && (
                          <span
                            title={`${summary.errorCount} geometry/attribute errors`}
                            className="inline-flex items-center gap-0.5 text-[11px] font-mono text-rose-400 tabular-nums"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            {summary.errorCount}
                          </span>
                        )}
                        {summary && summary.errorCount === 0 && summary.warningCount > 0 && (
                          <span
                            title={`${summary.warningCount} auto-remediated warnings`}
                            className="inline-flex items-center gap-0.5 text-[11px] font-mono text-amber-400 tabular-nums"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {summary.warningCount}
                          </span>
                        )}
                        {summary && summary.errorCount === 0 && summary.warningCount === 0 && (
                          <span title="Valid geometry & schema" className="text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </span>
                        )}

                        {processed && (
                          <button
                            type="button"
                            onClick={() => onExportLayerGeoJson(processed.outputLayerId)}
                            title={`Export ${processed.tableName}.geojson`}
                            aria-label={`Export ${processed.tableName} as GeoJSON`}
                            className="p-1 text-slate-400 hover:text-cyan-300 rounded cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {hasData ? (
                          <button
                            type="button"
                            onClick={() => onToggleLayerVisibility(visibilityKey)}
                            aria-label={`Toggle ${def.label} visibility`}
                            className="p-1 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
                          >
                            {isVisible ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5 text-slate-600" />
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpenIngestionForLayer(def.id)}
                            aria-label={`Upload file for ${def.label}`}
                            className="p-1 text-slate-500 hover:text-cyan-400 rounded cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Pipeline Execution Footer Controls */}
      <div className="p-4 border-t border-[#1E293B] bg-[#0B0E17] space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onValidate}
            disabled={ingestedCount === 0 || isProcessing}
            className={`px-3 py-2 text-xs font-medium rounded-md border flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
              ingestedCount === 0 || isProcessing
                ? 'border-[#1E293B] text-slate-600 cursor-not-allowed'
                : 'border-[#1E293B] bg-[#111827] text-slate-200 hover:border-slate-600 hover:text-white cursor-pointer'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {hasValidated ? 'Re-Validate' : 'Validate'}
          </button>

          <button
            type="button"
            onClick={onRunGeoprocessing}
            disabled={ingestedCount === 0 || isProcessing}
            className={`px-3 py-2 text-xs font-semibold rounded-md flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
              ingestedCount === 0 || isProcessing
                ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer'
            }`}
          >
            <Play className="w-3.5 h-3.5" />
            {isProcessing ? 'Processing...' : 'Run Workflow'}
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenExport}
          disabled={processedLayers.length === 0}
          className={`w-full px-3 py-2 text-xs font-semibold rounded-md border flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
            processedLayers.length === 0
              ? 'border-[#1E293B] text-slate-600 cursor-not-allowed'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 cursor-pointer'
          }`}
        >
          <Database className="w-3.5 h-3.5" />
          Export GeoPackage & OGR2OGR
        </button>
      </div>
    </aside>
  );
};
