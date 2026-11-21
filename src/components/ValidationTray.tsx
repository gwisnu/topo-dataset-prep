import React, { useEffect, useMemo, useState } from 'react';
import * as turf from '@turf/turf';
import {
  AlertTriangle,
  Calculator,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crosshair,
  Maximize2,
  Minimize2,
  Plus,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import { LAYER_CATALOG } from '../constants/layers';
import {
  coerceAttributeValue,
  FieldSqlType,
  sanitizeFieldName,
} from '../engine/attributeCalculator';
import {
  IngestedLayerData,
  LayerId,
  MapFlyToTarget,
  OutputLayerId,
  ProcessedLayerResult,
  ValidationIssue,
} from '../types/spatial';
import { FieldCalculatorModal } from './FieldCalculatorModal';

function extractFirstNumericCoord4326(coords: unknown): [number, number] | null {
  if (!Array.isArray(coords)) return null;
  if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    const x = coords[0];
    const y = coords[1];
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
  }
  for (const child of coords) {
    const found = extractFirstNumericCoord4326(child);
    if (found) return found;
  }
  return null;
}

function getFeatureCentroid4326(feature: GeoJSON.Feature | undefined): [number, number] | null {
  if (!feature?.geometry) return null;
  try {
    const c = turf.centroid(feature as turf.AllGeoJSON);
    const [x, y] = c.geometry.coordinates;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return [x, y];
    }
  } catch {
    // fallback below
  }
  if (feature.geometry.type !== 'GeometryCollection') {
    return extractFirstNumericCoord4326(feature.geometry.coordinates);
  }
  return null;
}

interface ValidationTrayProps {
  issues: ValidationIssue[];
  hasValidated: boolean;
  processedLayers: ProcessedLayerResult[];
  ingested: Partial<Record<LayerId, IngestedLayerData>>;
  selectedPreviewLayer: OutputLayerId | LayerId | null;
  onSelectPreviewLayer: (id: OutputLayerId | LayerId) => void;
  onFlyToIssue: (issue: ValidationIssue) => void;
  onFlyToFeature: (target: MapFlyToTarget) => void;
  onUpdateAttributeCell: (params: {
    layerId: string;
    isProcessed: boolean;
    featureIndex: number;
    fieldName: string;
    value: string | number | null;
  }) => void;
  onAddAttributeField: (params: {
    layerId: string;
    isProcessed: boolean;
    fieldName: string;
    fieldType: FieldSqlType;
    defaultValue: string | number | null;
  }) => void;
  onDeleteAttributeField: (params: {
    layerId: string;
    isProcessed: boolean;
    fieldName: string;
  }) => void;
  onBatchCalculateField: (params: {
    layerId: string;
    isProcessed: boolean;
    targetField: string;
    isNewField: boolean;
    fieldType: FieldSqlType;
    rowIndices: number[];
    values: (string | number | null)[];
  }) => void;
}

type TrayTab = 'issues' | 'attributes' | 'summary';
const PAGE_SIZE = 50;

export const ValidationTray: React.FC<ValidationTrayProps> = ({
  issues,
  hasValidated,
  processedLayers,
  ingested,
  selectedPreviewLayer,
  onSelectPreviewLayer,
  onFlyToIssue,
  onFlyToFeature,
  onUpdateAttributeCell,
  onAddAttributeField,
  onDeleteAttributeField,
  onBatchCalculateField,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const [isTall, setIsTall] = useState(false);
  const [activeTab, setActiveTab] = useState<TrayTab>('issues');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'error' | 'warning'>('all');

  // Attribute Editor state
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [editingCell, setEditingCell] = useState<{
    featureIndex: number;
    fieldName: string;
    draft: string;
  } | null>(null);

  const [isAddFieldOpen, setIsAddFieldOpen] = useState(false);
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState<FieldSqlType>('TEXT');
  const [newFieldDefault, setNewFieldDefault] = useState('');
  const [addFieldError, setAddFieldError] = useState<string | null>(null);

  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  const filteredIssues = issues.filter((i) =>
    severityFilter === 'all' ? true : i.severity === severityFilter
  );

  // Determine active dataset for Attribute Table / Editor
  const availablePreviewOptions: {
    id: string;
    isProcessed: boolean;
    label: string;
    shortTitle: string;
    features: GeoJSON.Feature[];
    displayFeatures4326: GeoJSON.Feature[];
    fields: { name: string; type: FieldSqlType }[];
    customFields: Set<string>;
  }[] = useMemo(() => {
    if (processedLayers.length > 0) {
      return processedLayers.map((p) => ({
        id: p.outputLayerId,
        isProcessed: true,
        label: `${p.label} (Processed · ${p.tableName})`,
        shortTitle: p.label,
        features: p.exportGeoJson.features,
        displayFeatures4326: p.displayGeoJson.features,
        fields: p.fields,
        customFields: new Set(p.customFieldNames ?? []),
      }));
    }
    return Object.values(ingested)
      .filter((d): d is IngestedLayerData => Boolean(d))
      .map((d) => {
        const meta = LAYER_CATALOG.find((l) => l.id === d.layerId);
        return {
          id: d.layerId,
          isProcessed: false,
          label: `${meta?.label ?? d.layerId} (Raw Preview)`,
          shortTitle: meta?.label ?? d.layerId,
          features: d.rawGeoJson.features,
          displayFeatures4326: d.previewGeoJson.features,
          fields: d.detectedFields
            .filter((f) => !f.name.startsWith('__'))
            .map((f) => ({
              name: f.name,
              type: (f.type === 'number' ? 'REAL' : 'TEXT') as FieldSqlType,
            })),
          customFields: new Set((d.customAddedFields ?? []).map((cf) => cf.name)),
        };
      });
  }, [processedLayers, ingested]);

  const currentPreview =
    availablePreviewOptions.find((o) => o.id === selectedPreviewLayer) ??
    availablePreviewOptions[0] ??
    null;

  // Reset pagination / selection when active layer changes
  useEffect(() => {
    setPage(0);
    setSelectedRows(new Set());
    setEditingCell(null);
    setSearchQuery('');
  }, [currentPreview?.id, currentPreview?.isProcessed]);

  const filteredRowIndices = useMemo(() => {
    if (!currentPreview) return [];
    const q = searchQuery.trim().toLowerCase();
    const out: number[] = [];
    for (let idx = 0; idx < currentPreview.features.length; idx++) {
      if (!q) {
        out.push(idx);
        continue;
      }
      if (String(idx + 1).includes(q)) {
        out.push(idx);
        continue;
      }
      const props = currentPreview.features[idx].properties ?? {};
      const hit = currentPreview.fields.some((f) => {
        const val = props[f.name];
        return val !== null && val !== undefined && String(val).toLowerCase().includes(q);
      });
      if (hit) out.push(idx);
    }
    return out;
  }, [currentPreview, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRowIndices.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageIndices = filteredRowIndices.slice(
    safePage * PAGE_SIZE,
    (safePage + 1) * PAGE_SIZE
  );

  const commitInlineEdit = () => {
    if (!editingCell || !currentPreview) return;
    const fieldMeta = currentPreview.fields.find((f) => f.name === editingCell.fieldName);
    const coerced = coerceAttributeValue(editingCell.draft, fieldMeta?.type ?? 'TEXT');
    onUpdateAttributeCell({
      layerId: currentPreview.id,
      isProcessed: currentPreview.isProcessed,
      featureIndex: editingCell.featureIndex,
      fieldName: editingCell.fieldName,
      value: coerced,
    });
    setEditingCell(null);
  };

  const handleToggleRowSelect = (idx: number) => {
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleToggleSelectPage = () => {
    if (pageIndices.length === 0) return;
    const allSelected = pageIndices.every((idx) => selectedRows.has(idx));
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const idx of pageIndices) next.delete(idx);
      } else {
        for (const idx of pageIndices) next.add(idx);
      }
      return next;
    });
  };

  const handleCreateField = () => {
    if (!currentPreview) return;
    const clean = sanitizeFieldName(newFieldName);
    if (!clean) {
      setAddFieldError('Enter a valid field name.');
      return;
    }
    if (clean === 'fid' || clean === 'geom') {
      setAddFieldError('"fid" and "geom" are reserved columns.');
      return;
    }
    if (currentPreview.fields.some((f) => f.name.toLowerCase() === clean)) {
      setAddFieldError(`Field "${clean}" already exists.`);
      return;
    }

    const coercedDefault = coerceAttributeValue(newFieldDefault, newFieldType);
    onAddAttributeField({
      layerId: currentPreview.id,
      isProcessed: currentPreview.isProcessed,
      fieldName: clean,
      fieldType: newFieldType,
      defaultValue: coercedDefault,
    });
    setNewFieldName('');
    setNewFieldDefault('');
    setAddFieldError(null);
    setIsAddFieldOpen(false);
  };

  const trayHeightClass = !isExpanded ? 'h-10' : isTall ? 'h-[440px]' : 'h-[250px]';

  return (
    <section
      className={`shrink-0 bg-[#0B0E17] border-t border-[#1E293B] flex flex-col transition-all ${trayHeightClass}`}
    >
      {/* Tray Header Bar */}
      <div className="h-10 px-4 border-b border-[#1E293B] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setActiveTab('issues');
              setIsExpanded(true);
            }}
            className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'issues' && isExpanded
                ? 'bg-[#111827] text-slate-100 border border-[#1E293B]'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Validation Issues ({issues.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('attributes');
              setIsExpanded(true);
            }}
            className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'attributes' && isExpanded
                ? 'bg-[#111827] text-slate-100 border border-[#1E293B]'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Attribute Editor
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('summary');
              setIsExpanded(true);
            }}
            className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'summary' && isExpanded
                ? 'bg-[#111827] text-slate-100 border border-[#1E293B]'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Transformation Log ({processedLayers.length})
          </button>
        </div>

        <div className="flex items-center gap-3">
          {hasValidated && (
            <div className="hidden sm:flex items-center gap-3 text-xs tabular-nums">
              <span className="inline-flex items-center gap-1 text-rose-400">
                <XCircle className="w-3.5 h-3.5" />
                {errorCount} Errors
              </span>
              <span className="inline-flex items-center gap-1 text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5" />
                {warningCount} Warnings
              </span>
            </div>
          )}

          {isExpanded && (
            <button
              type="button"
              onClick={() => setIsTall((v) => !v)}
              title={isTall ? 'Restore standard tray height' : 'Expand tray height'}
              aria-label={isTall ? 'Restore standard tray height' : 'Expand tray height'}
              className="p-1 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
            >
              {isTall ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            aria-label={isExpanded ? 'Collapse diagnostics tray' : 'Expand diagnostics tray'}
            className="p-1 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
          >
            {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Tray Body */}
      {isExpanded && (
        <div className="flex-1 overflow-hidden flex flex-col">
          {activeTab === 'issues' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              {hasValidated && issues.length > 0 && (
                <div className="px-4 py-1.5 border-b border-[#1E293B] bg-[#07090E] flex items-center gap-2 shrink-0">
                  <span className="text-[11px] text-slate-500">Severity:</span>
                  {(['all', 'error', 'warning'] as const).map((sev) => (
                    <button
                      key={sev}
                      type="button"
                      onClick={() => setSeverityFilter(sev)}
                      className={`px-2 py-0.5 text-[11px] rounded cursor-pointer capitalize ${
                        severityFilter === sev
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {sev}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex-1 overflow-y-auto">
                {!hasValidated ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500">
                    Ingest vector layers and click Validate to inspect geometry integrity and schema mapping.
                  </div>
                ) : filteredIssues.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-emerald-400">
                    Zero geometry or attribute issues found for the current filter.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 bg-[#07090E] border-b border-[#1E293B] text-[11px] text-slate-400">
                      <tr>
                        <th className="py-2 px-4 font-medium">Severity</th>
                        <th className="py-2 px-4 font-medium">Layer</th>
                        <th className="py-2 px-4 font-medium text-right">Feature #</th>
                        <th className="py-2 px-4 font-medium">Rule</th>
                        <th className="py-2 px-4 font-medium">Diagnostic</th>
                        <th className="py-2 px-4 font-medium text-right">Locate</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E293B]/60 text-xs">
                      {filteredIssues.slice(0, 300).map((issue) => (
                        <tr
                          key={issue.id}
                          onClick={() => onFlyToIssue(issue)}
                          className="hover:bg-[#111827] cursor-pointer transition-colors"
                        >
                          <td className="py-1.5 px-4 whitespace-nowrap">
                            {issue.severity === 'error' ? (
                              <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                                <XCircle className="w-3.5 h-3.5" />
                                Error
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Warning
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-4 text-slate-200 whitespace-nowrap">
                            {issue.layerLabel}
                          </td>
                          <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-300">
                            {issue.featureIndex + 1}
                          </td>
                          <td className="py-1.5 px-4 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                            {issue.ruleCode}
                          </td>
                          <td className="py-1.5 px-4 text-slate-300 max-w-md truncate">
                            {issue.message}
                          </td>
                          <td className="py-1.5 px-4 text-right">
                            {issue.centroid4326 ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-cyan-400">
                                <Crosshair className="w-3 h-3" />
                                Fly to
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-600">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {activeTab === 'attributes' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Attribute Editor Toolbar */}
              <div className="px-4 py-2 border-b border-[#1E293B] bg-[#07090E] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={currentPreview?.id ?? ''}
                    onChange={(e) => onSelectPreviewLayer(e.target.value as OutputLayerId | LayerId)}
                    aria-label="Select layer for attribute editor"
                    className="px-2.5 py-1 text-xs font-mono bg-[#111827] border border-[#1E293B] text-slate-200 rounded focus:outline-none focus:border-cyan-500"
                  >
                    {availablePreviewOptions.length === 0 ? (
                      <option value="">No layers available</option>
                    ) : (
                      availablePreviewOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))
                    )}
                  </select>

                  {currentPreview && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => {
                          setSearchQuery(e.target.value);
                          setPage(0);
                        }}
                        placeholder="Filter rows..."
                        className="pl-8 pr-2.5 py-1 w-40 text-xs bg-[#111827] border border-[#1E293B] text-slate-200 rounded focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                  )}

                  {selectedRows.size > 0 && (
                    <span className="text-[11px] font-mono text-cyan-300 tabular-nums">
                      {selectedRows.size} selected ·{' '}
                      <button
                        type="button"
                        onClick={() => setSelectedRows(new Set())}
                        className="text-slate-400 hover:text-slate-200 underline cursor-pointer"
                      >
                        Clear
                      </button>
                    </span>
                  )}
                </div>

                {currentPreview && (
                  <div className="flex items-center gap-2">
                    <span className="hidden lg:inline text-[11px] font-mono text-slate-400 tabular-nums mr-1">
                      {filteredRowIndices.length} rows · {currentPreview.fields.length} fields
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddFieldOpen((v) => !v);
                        setAddFieldError(null);
                      }}
                      className="px-2.5 py-1 text-xs font-medium bg-[#111827] border border-[#1E293B] text-slate-200 hover:border-cyan-500/60 rounded inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-cyan-400" />
                      Add Field
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsCalculatorOpen(true)}
                      className="px-2.5 py-1 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 rounded inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Calculator className="w-3.5 h-3.5" />
                      Field Calculator
                    </button>
                  </div>
                )}
              </div>

              {/* Inline Add Field Bar */}
              {isAddFieldOpen && currentPreview && (
                <div className="px-4 py-2 border-b border-[#1E293B] bg-[#111827] flex flex-wrap items-center gap-2 shrink-0">
                  <span className="text-xs font-medium text-slate-300">New Field:</span>
                  <input
                    type="text"
                    value={newFieldName}
                    onChange={(e) => {
                      setNewFieldName(e.target.value);
                      setAddFieldError(null);
                    }}
                    placeholder="field_name"
                    className="w-36 px-2.5 py-1 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                  />
                  <select
                    value={newFieldType}
                    onChange={(e) => setNewFieldType(e.target.value as FieldSqlType)}
                    aria-label="New field SQL type"
                    className="px-2 py-1 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                  >
                    <option value="TEXT">TEXT</option>
                    <option value="INTEGER">INTEGER</option>
                    <option value="REAL">REAL</option>
                  </select>
                  <input
                    type="text"
                    value={newFieldDefault}
                    onChange={(e) => setNewFieldDefault(e.target.value)}
                    placeholder="Default value (optional)"
                    className="w-44 px-2.5 py-1 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={handleCreateField}
                    className="px-3 py-1 text-xs font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 rounded cursor-pointer"
                  >
                    Create
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddFieldOpen(false);
                      setAddFieldError(null);
                    }}
                    className="px-2.5 py-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  {addFieldError && (
                    <span className="text-xs text-rose-400">{addFieldError}</span>
                  )}
                </div>
              )}

              {/* Editable Attribute Grid */}
              <div className="flex-1 overflow-auto">
                {!currentPreview ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500">
                    No layer data ingested yet.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-[#07090E] border-b border-[#1E293B] text-[11px] font-mono text-slate-400">
                      <tr>
                        <th className="py-2 pl-4 pr-2 w-8">
                          <input
                            type="checkbox"
                            aria-label="Select all visible rows"
                            checked={
                              pageIndices.length > 0 &&
                              pageIndices.every((idx) => selectedRows.has(idx))
                            }
                            onChange={handleToggleSelectPage}
                            className="accent-cyan-500 cursor-pointer"
                          />
                        </th>
                        <th className="py-2 px-3 font-medium w-14">fid</th>
                        {currentPreview.fields.map((field) => (
                          <th
                            key={field.name}
                            className="py-2 px-3 font-medium whitespace-nowrap"
                          >
                            <div className="inline-flex items-center gap-2">
                              <span
                                className={
                                  currentPreview.customFields.has(field.name)
                                    ? 'text-cyan-300'
                                    : 'text-slate-200'
                                }
                              >
                                {field.name}
                              </span>
                              <span className="text-[10px] text-slate-500">{field.type}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  onDeleteAttributeField({
                                    layerId: currentPreview.id,
                                    isProcessed: currentPreview.isProcessed,
                                    fieldName: field.name,
                                  })
                                }
                                title={`Delete field "${field.name}"`}
                                aria-label={`Delete field ${field.name}`}
                                className="p-0.5 text-slate-500 hover:text-rose-400 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </th>
                        ))}
                        <th className="py-2 px-3 font-medium text-right whitespace-nowrap">
                          Locate
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E293B]/60 text-xs font-mono tabular-nums">
                      {pageIndices.map((idx) => {
                        const f = currentPreview.features[idx];
                        const feat4326 = currentPreview.displayFeatures4326[idx];
                        const centroid4326 = getFeatureCentroid4326(feat4326);
                        const isChecked = selectedRows.has(idx);
                        return (
                          <tr
                            key={idx}
                            className={
                              isChecked ? 'bg-cyan-500/10' : 'hover:bg-[#111827]'
                            }
                          >
                            <td className="py-1 pl-4 pr-2">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                aria-label={`Select row ${idx + 1}`}
                                onChange={() => handleToggleRowSelect(idx)}
                                className="accent-cyan-500 cursor-pointer"
                              />
                            </td>
                            <td className="py-1 px-3 text-slate-500">{idx + 1}</td>
                            {currentPreview.fields.map((field) => {
                              const rawVal = f.properties?.[field.name];
                              const isEditing =
                                editingCell?.featureIndex === idx &&
                                editingCell?.fieldName === field.name;

                              return (
                                <td
                                  key={field.name}
                                  onClick={() => {
                                    if (!isEditing) {
                                      setEditingCell({
                                        featureIndex: idx,
                                        fieldName: field.name,
                                        draft:
                                          rawVal !== undefined && rawVal !== null
                                            ? String(rawVal)
                                            : '',
                                      });
                                    }
                                  }}
                                  className="py-1 px-3 text-slate-200 whitespace-nowrap cursor-text min-w-[110px]"
                                >
                                  {isEditing ? (
                                    <input
                                      type="text"
                                      autoFocus
                                      value={editingCell.draft}
                                      onChange={(e) =>
                                        setEditingCell({
                                          ...editingCell,
                                          draft: e.target.value,
                                        })
                                      }
                                      onBlur={commitInlineEdit}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          commitInlineEdit();
                                        } else if (e.key === 'Escape') {
                                          setEditingCell(null);
                                        }
                                      }}
                                      className="w-full px-1.5 py-0.5 text-xs font-mono bg-[#07090E] border border-cyan-500 text-slate-100 rounded focus:outline-none"
                                    />
                                  ) : rawVal !== undefined && rawVal !== null && rawVal !== '' ? (
                                    <span>{String(rawVal)}</span>
                                  ) : (
                                    <span className="text-slate-600 italic">NULL</span>
                                  )}
                                </td>
                              );
                            })}
                            <td className="py-1 px-3 text-right whitespace-nowrap">
                              {centroid4326 ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onFlyToFeature({
                                      centroid4326,
                                      title: `${currentPreview.shortTitle} · fid #${idx + 1}`,
                                      attributes: f.properties ?? {},
                                      severity: 'info',
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-sans text-cyan-400 hover:text-cyan-300 cursor-pointer"
                                >
                                  <Crosshair className="w-3 h-3" />
                                  Fly to
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-600">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Pagination Footer when > PAGE_SIZE */}
              {currentPreview && filteredRowIndices.length > PAGE_SIZE && (
                <div className="px-4 py-1.5 border-t border-[#1E293B] bg-[#07090E] flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                  <span>
                    Rows {safePage * PAGE_SIZE + 1}–
                    {Math.min((safePage + 1) * PAGE_SIZE, filteredRowIndices.length)} of{' '}
                    {filteredRowIndices.length} (click any cell to edit)
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={safePage === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      className="p-1 border border-[#1E293B] rounded disabled:opacity-40 hover:border-slate-600 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2">
                      Page {safePage + 1} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages - 1}
                      onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                      className="p-1 border border-[#1E293B] rounded disabled:opacity-40 hover:border-slate-600 cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'summary' && (
            <div className="flex-1 overflow-y-auto">
              {processedLayers.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-500">
                  Run automatic geoprocessing to generate 2D singlepart transformation metrics.
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-[#07090E] border-b border-[#1E293B] text-[11px] text-slate-400">
                    <tr>
                      <th className="py-2 px-4 font-medium">PostGIS Table</th>
                      <th className="py-2 px-4 font-medium">Source Layers</th>
                      <th className="py-2 px-4 font-medium text-right">Raw</th>
                      <th className="py-2 px-4 font-medium text-right">Singlepart 2D</th>
                      <th className="py-2 px-4 font-medium text-right">Z/M Stripped</th>
                      <th className="py-2 px-4 font-medium">Kept Schema</th>
                      <th className="py-2 px-4 font-medium">CRS Transform</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B]/60 text-xs tabular-nums">
                    {processedLayers.map((layer) => (
                      <tr key={layer.outputLayerId} className="hover:bg-[#111827]">
                        <td className="py-1.5 px-4 font-mono text-cyan-300 whitespace-nowrap">
                          {layer.tableName}
                        </td>
                        <td className="py-1.5 px-4 text-slate-300 whitespace-nowrap">
                          {layer.stats.sourceLayers.join(' + ')}
                        </td>
                        <td className="py-1.5 px-4 text-right font-mono text-slate-300">
                          {layer.stats.inputFeatureCount}
                        </td>
                        <td className="py-1.5 px-4 text-right font-mono text-emerald-400">
                          {layer.stats.outputSinglepartCount}
                        </td>
                        <td className="py-1.5 px-4 text-right font-mono text-slate-300">
                          {layer.stats.zmStrippedCount}
                        </td>
                        <td className="py-1.5 px-4 font-mono text-[11px] text-slate-300">
                          {layer.fields.length > 0
                            ? layer.fields.map((f) => f.name).join(', ')
                            : '(fid, geom only)'}
                        </td>
                        <td className="py-1.5 px-4 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {layer.stats.sourceCrsLabel} -&gt; {layer.stats.targetCrs}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}

      {/* Field Calculator Modal */}
      {currentPreview && (
        <FieldCalculatorModal
          isOpen={isCalculatorOpen}
          layerLabel={currentPreview.label}
          features={currentPreview.features}
          fields={currentPreview.fields}
          selectedRowIndices={Array.from(selectedRows).sort((a, b) => a - b)}
          onApply={(res) =>
            onBatchCalculateField({
              layerId: currentPreview.id,
              isProcessed: currentPreview.isProcessed,
              ...res,
            })
          }
          onClose={() => setIsCalculatorOpen(false)}
        />
      )}
    </section>
  );
};
