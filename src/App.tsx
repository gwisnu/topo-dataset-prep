import { useCallback, useState } from 'react';
import { CalibrationModal } from './components/CalibrationModal';
import { ExportModal } from './components/ExportModal';
import { IngestionModal } from './components/IngestionModal';
import { LayerSidebar } from './components/LayerSidebar';
import { MapDashboard } from './components/MapDashboard';
import { TopBar } from './components/TopBar';
import { ValidationTray } from './components/ValidationTray';
import { DEFAULT_POSTGIS_CONFIG } from './constants/layers';
import { FieldSqlType } from './engine/attributeCalculator';
import { transformGeometryTo2D } from './engine/crsTransform';
import { exportProcessedLayerToGeoJson } from './engine/geopackageExport';
import {
  runGeoprocessingPipeline,
  verifyAndEnsureCustomFieldsBeforeExport,
} from './engine/geoprocessor';
import { validateAllIngestedLayers } from './engine/validation';
import { inspectFeatureCollection } from './engine/vectorParser';
import {
  BasemapMode,
  IngestedLayerData,
  LayerId,
  LayerValidationSummary,
  MapFlyToTarget,
  OutputLayerId,
  PostGisConfig,
  ProcessedLayerResult,
  TargetCrs,
  ValidationIssue,
} from './types/spatial';

export default function App() {
  const [ingested, setIngested] = useState<Partial<Record<LayerId, IngestedLayerData>>>({});
  const [targetCrs, setTargetCrs] = useState<TargetCrs>('EPSG:4326');
  const [basemapMode, setBasemapMode] = useState<BasemapMode>('satellite');

  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [validationSummaries, setValidationSummaries] = useState<
    Partial<Record<LayerId, LayerValidationSummary>>
  >({});
  const [hasValidated, setHasValidated] = useState(false);

  const [processedLayers, setProcessedLayers] = useState<ProcessedLayerResult[]>([]);
  const [hasAttributeEdits, setHasAttributeEdits] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  const [visibleLayers, setVisibleLayers] = useState<Record<string, boolean>>({});
  const [selectedPreviewLayer, setSelectedPreviewLayer] = useState<OutputLayerId | LayerId | null>(
    null
  );
  const [flyToTarget, setFlyToTarget] = useState<MapFlyToTarget | null>(null);

  const [isIngestionOpen, setIsIngestionOpen] = useState(false);
  const [ingestionFocusLayer, setIngestionFocusLayer] = useState<LayerId | null>(null);
  const [isCalibrationOpen, setIsCalibrationOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);

  const [postGisConfig, setPostGisConfig] = useState<PostGisConfig>(DEFAULT_POSTGIS_CONFIG);

  const handleOpenIngestion = useCallback((layerId?: LayerId) => {
    setIngestionFocusLayer(layerId ?? null);
    setIsIngestionOpen(true);
  }, []);

  const handleUpsertLayer = useCallback((layerId: LayerId, data: IngestedLayerData) => {
    setIngested((prev) => ({ ...prev, [layerId]: data }));
    setHasValidated(false);
    setIssues([]);
    setValidationSummaries({});
    setProcessedLayers([]);
    setHasAttributeEdits(false);
    setSelectedPreviewLayer(layerId);
  }, []);

  const handleRemoveLayer = useCallback((layerId: LayerId) => {
    setIngested((prev) => {
      const next = { ...prev };
      delete next[layerId];
      return next;
    });
    setHasValidated(false);
    setIssues([]);
    setValidationSummaries({});
    setProcessedLayers([]);
    setHasAttributeEdits(false);
  }, []);

  const handleValidate = useCallback(() => {
    const result = validateAllIngestedLayers(ingested);
    setIssues(result.issues);
    setValidationSummaries(result.summaries);
    setHasValidated(true);
    return result;
  }, [ingested]);

  const handleRunGeoprocessing = useCallback(() => {
    setIsProcessing(true);
    try {
      const valResult = validateAllIngestedLayers(ingested);
      setIssues(valResult.issues);
      setValidationSummaries(valResult.summaries);
      setHasValidated(true);

      const processed = runGeoprocessingPipeline(ingested, targetCrs);
      setProcessedLayers(processed);
      setHasAttributeEdits(false);
      if (processed.length > 0) {
        setSelectedPreviewLayer(processed[0].outputLayerId);
      }
    } finally {
      setIsProcessing(false);
    }
  }, [ingested, targetCrs]);

  const handleChangeTargetCrs = useCallback(
    (nextCrs: TargetCrs) => {
      setTargetCrs(nextCrs);
      if (processedLayers.length > 0) {
        if (!hasAttributeEdits) {
          const reprocessed = runGeoprocessingPipeline(ingested, nextCrs);
          setProcessedLayers(reprocessed);
        } else {
          // Preserve post-processing attribute edits while updating export geometry CRS
          setProcessedLayers((prev) =>
            prev.map((layer) => ({
              ...layer,
              targetCrs: nextCrs,
              exportGeoJson: {
                ...layer.exportGeoJson,
                features: layer.exportGeoJson.features.map((f) => ({
                  ...f,
                  geometry: f.geometry
                    ? transformGeometryTo2D(f.geometry, layer.targetCrs, nextCrs)
                    : f.geometry,
                })),
              },
              stats: {
                ...layer.stats,
                targetCrs: nextCrs,
              },
            }))
          );
        }
      }
    },
    [ingested, processedLayers.length, hasAttributeEdits]
  );

  const handleToggleLayerVisibility = useCallback((key: string) => {
    setVisibleLayers((prev) => ({
      ...prev,
      [key]: prev[key] === false ? true : false,
    }));
  }, []);

  const handleExportLayerGeoJson = useCallback(
    (outputLayerId: OutputLayerId) => {
      const { verifiedLayers } = verifyAndEnsureCustomFieldsBeforeExport(
        processedLayers,
        ingested
      );
      const target = verifiedLayers.find((l) => l.outputLayerId === outputLayerId);
      if (!target) return;
      exportProcessedLayerToGeoJson(target, targetCrs);
    },
    [processedLayers, ingested, targetCrs]
  );

  // ============================================================================
  // Attribute Editing Handlers (Row Cell, Add Field, Delete Field, Batch Calc)
  // ============================================================================

  const handleUpdateAttributeCell = useCallback(
    ({
      layerId,
      isProcessed,
      featureIndex,
      fieldName,
      value,
    }: {
      layerId: string;
      isProcessed: boolean;
      featureIndex: number;
      fieldName: string;
      value: string | number | null;
    }) => {
      if (isProcessed) {
        setHasAttributeEdits(true);
        setProcessedLayers((prev) =>
          prev.map((layer) => {
            if (layer.outputLayerId !== layerId) return layer;
            const updateFeatures = (fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection => ({
              ...fc,
              features: fc.features.map((feat, idx) =>
                idx === featureIndex
                  ? {
                      ...feat,
                      properties: { ...(feat.properties ?? {}), [fieldName]: value },
                    }
                  : feat
              ),
            });
            return {
              ...layer,
              exportGeoJson: updateFeatures(layer.exportGeoJson),
              displayGeoJson: updateFeatures(layer.displayGeoJson),
            };
          })
        );
      } else {
        setIngested((prev) => {
          const id = layerId as LayerId;
          const existing = prev[id];
          if (!existing) return prev;
          const nextRaw: GeoJSON.FeatureCollection = {
            ...existing.rawGeoJson,
            features: existing.rawGeoJson.features.map((feat, idx) =>
              idx === featureIndex
                ? {
                    ...feat,
                    properties: { ...(feat.properties ?? {}), [fieldName]: value },
                  }
                : feat
            ),
          };
          const nextPreview: GeoJSON.FeatureCollection = {
            ...existing.previewGeoJson,
            features: existing.previewGeoJson.features.map((feat, idx) =>
              idx === featureIndex
                ? {
                    ...feat,
                    properties: { ...(feat.properties ?? {}), [fieldName]: value },
                  }
                : feat
            ),
          };
          const inspection = inspectFeatureCollection(nextRaw);
          return {
            ...prev,
            [id]: {
              ...existing,
              rawGeoJson: nextRaw,
              previewGeoJson: nextPreview,
              detectedFields: inspection.detectedFields,
            },
          };
        });
      }
    },
    []
  );

  const handleAddAttributeField = useCallback(
    ({
      layerId,
      isProcessed,
      fieldName,
      fieldType,
      defaultValue,
    }: {
      layerId: string;
      isProcessed: boolean;
      fieldName: string;
      fieldType: FieldSqlType;
      defaultValue: string | number | null;
    }) => {
      if (isProcessed) {
        setHasAttributeEdits(true);
        setProcessedLayers((prev) =>
          prev.map((layer) => {
            if (layer.outputLayerId !== layerId) return layer;
            const addToFeatures = (fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection => ({
              ...fc,
              features: fc.features.map((feat) => ({
                ...feat,
                properties: { ...(feat.properties ?? {}), [fieldName]: defaultValue },
              })),
            });
            const nextFields = [...layer.fields, { name: fieldName, type: fieldType }];
            const nextCustomNames = Array.from(
              new Set([...(layer.customFieldNames ?? []), fieldName])
            );
            return {
              ...layer,
              exportGeoJson: addToFeatures(layer.exportGeoJson),
              displayGeoJson: addToFeatures(layer.displayGeoJson),
              fields: nextFields,
              customFieldNames: nextCustomNames,
              stats: {
                ...layer.stats,
                keptFields: nextFields.map((f) => f.name),
              },
            };
          })
        );
      } else {
        setIngested((prev) => {
          const id = layerId as LayerId;
          const existing = prev[id];
          if (!existing) return prev;
          const nextRaw: GeoJSON.FeatureCollection = {
            ...existing.rawGeoJson,
            features: existing.rawGeoJson.features.map((feat) => ({
              ...feat,
              properties: { ...(feat.properties ?? {}), [fieldName]: defaultValue },
            })),
          };
          const nextPreview: GeoJSON.FeatureCollection = {
            ...existing.previewGeoJson,
            features: existing.previewGeoJson.features.map((feat) => ({
              ...feat,
              properties: { ...(feat.properties ?? {}), [fieldName]: defaultValue },
            })),
          };
          const detected = inspectFeatureCollection(nextRaw).detectedFields;
          // Ensure empty default still registers the newly created field
          if (!detected.some((f) => f.name === fieldName)) {
            detected.push({
              name: fieldName,
              type: fieldType === 'TEXT' ? 'string' : 'number',
              sample: defaultValue !== null ? String(defaultValue) : '—',
              nullCount: defaultValue !== null ? 0 : nextRaw.features.length,
            });
          }
          const existingCustom = existing.customAddedFields ?? [];
          const nextCustom = existingCustom.some((cf) => cf.name === fieldName)
            ? existingCustom
            : [...existingCustom, { name: fieldName, type: fieldType }];
          return {
            ...prev,
            [id]: {
              ...existing,
              rawGeoJson: nextRaw,
              previewGeoJson: nextPreview,
              detectedFields: detected,
              customAddedFields: nextCustom,
            },
          };
        });
      }
    },
    []
  );

  const handleDeleteAttributeField = useCallback(
    ({
      layerId,
      isProcessed,
      fieldName,
    }: {
      layerId: string;
      isProcessed: boolean;
      fieldName: string;
    }) => {
      if (isProcessed) {
        setHasAttributeEdits(true);
        setProcessedLayers((prev) =>
          prev.map((layer) => {
            if (layer.outputLayerId !== layerId) return layer;
            const stripField = (fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection => ({
              ...fc,
              features: fc.features.map((feat) => {
                const nextProps = { ...(feat.properties ?? {}) };
                delete nextProps[fieldName];
                return { ...feat, properties: nextProps };
              }),
            });
            const nextFields = layer.fields.filter((f) => f.name !== fieldName);
            const nextCustomNames = (layer.customFieldNames ?? []).filter((n) => n !== fieldName);
            return {
              ...layer,
              exportGeoJson: stripField(layer.exportGeoJson),
              displayGeoJson: stripField(layer.displayGeoJson),
              fields: nextFields,
              customFieldNames: nextCustomNames,
              stats: {
                ...layer.stats,
                keptFields: nextFields.map((f) => f.name),
                droppedFields: Array.from(new Set([...layer.stats.droppedFields, fieldName])),
              },
            };
          })
        );
      } else {
        setIngested((prev) => {
          const id = layerId as LayerId;
          const existing = prev[id];
          if (!existing) return prev;
          const stripField = (fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection => ({
            ...fc,
            features: fc.features.map((feat) => {
              const nextProps = { ...(feat.properties ?? {}) };
              delete nextProps[fieldName];
              return { ...feat, properties: nextProps };
            }),
          });
          const nextRaw = stripField(existing.rawGeoJson);
          const nextPreview = stripField(existing.previewGeoJson);
          const inspection = inspectFeatureCollection(nextRaw);
          return {
            ...prev,
            [id]: {
              ...existing,
              rawGeoJson: nextRaw,
              previewGeoJson: nextPreview,
              detectedFields: inspection.detectedFields,
              customAddedFields: (existing.customAddedFields ?? []).filter(
                (cf) => cf.name !== fieldName
              ),
              selectedFields: existing.selectedFields.filter((f) => f !== fieldName),
              contourElevationField:
                existing.contourElevationField === fieldName ? '' : existing.contourElevationField,
            },
          };
        });
      }
    },
    []
  );

  const handleBatchCalculateField = useCallback(
    ({
      layerId,
      isProcessed,
      targetField,
      isNewField,
      fieldType,
      rowIndices,
      values,
    }: {
      layerId: string;
      isProcessed: boolean;
      targetField: string;
      isNewField: boolean;
      fieldType: FieldSqlType;
      rowIndices: number[];
      values: (string | number | null)[];
    }) => {
      const valueByRow = new Map<number, string | number | null>();
      rowIndices.forEach((rowIdx, i) => {
        valueByRow.set(rowIdx, values[i] ?? null);
      });

      if (isProcessed) {
        setHasAttributeEdits(true);
        setProcessedLayers((prev) =>
          prev.map((layer) => {
            if (layer.outputLayerId !== layerId) return layer;
            const applyToFeatures = (fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection => ({
              ...fc,
              features: fc.features.map((feat, idx) => {
                const nextProps = { ...(feat.properties ?? {}) };
                if (valueByRow.has(idx)) {
                  nextProps[targetField] = valueByRow.get(idx) ?? null;
                } else if (isNewField && !(targetField in nextProps)) {
                  nextProps[targetField] = null;
                }
                return { ...feat, properties: nextProps };
              }),
            });

            const alreadyHas = layer.fields.some((f) => f.name === targetField);
            const nextFields = alreadyHas
              ? layer.fields
              : [...layer.fields, { name: targetField, type: fieldType }];
            const nextCustomNames = isNewField
              ? Array.from(new Set([...(layer.customFieldNames ?? []), targetField]))
              : layer.customFieldNames;

            return {
              ...layer,
              exportGeoJson: applyToFeatures(layer.exportGeoJson),
              displayGeoJson: applyToFeatures(layer.displayGeoJson),
              fields: nextFields,
              customFieldNames: nextCustomNames,
              stats: {
                ...layer.stats,
                keptFields: nextFields.map((f) => f.name),
              },
            };
          })
        );
      } else {
        setIngested((prev) => {
          const id = layerId as LayerId;
          const existing = prev[id];
          if (!existing) return prev;
          const applyToFeatures = (fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection => ({
            ...fc,
            features: fc.features.map((feat, idx) => {
              const nextProps = { ...(feat.properties ?? {}) };
              if (valueByRow.has(idx)) {
                nextProps[targetField] = valueByRow.get(idx) ?? null;
              } else if (isNewField && !(targetField in nextProps)) {
                nextProps[targetField] = null;
              }
              return { ...feat, properties: nextProps };
            }),
          });
          const nextRaw = applyToFeatures(existing.rawGeoJson);
          const nextPreview = applyToFeatures(existing.previewGeoJson);
          const detected = inspectFeatureCollection(nextRaw).detectedFields;
          if (!detected.some((f) => f.name === targetField)) {
            detected.push({
              name: targetField,
              type: fieldType === 'TEXT' ? 'string' : 'number',
              sample: '—',
              nullCount: nextRaw.features.length,
            });
          }
          const existingCustom = existing.customAddedFields ?? [];
          const nextCustom =
            isNewField && !existingCustom.some((cf) => cf.name === targetField)
              ? [...existingCustom, { name: targetField, type: fieldType }]
              : existingCustom;
          return {
            ...prev,
            [id]: {
              ...existing,
              rawGeoJson: nextRaw,
              previewGeoJson: nextPreview,
              detectedFields: detected,
              customAddedFields: nextCustom,
            },
          };
        });
      }
    },
    []
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-[#07090E] text-slate-100 overflow-hidden">
      <TopBar
        onOpenIngestion={() => handleOpenIngestion()}
        onOpenCalibration={() => setIsCalibrationOpen(true)}
        onOpenExport={() => setIsExportOpen(true)}
        canExport={processedLayers.length > 0}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <LayerSidebar
          ingested={ingested}
          validationSummaries={validationSummaries}
          processedLayers={processedLayers}
          visibleLayers={visibleLayers}
          targetCrs={targetCrs}
          isProcessing={isProcessing}
          hasValidated={hasValidated}
          onChangeTargetCrs={handleChangeTargetCrs}
          onToggleLayerVisibility={handleToggleLayerVisibility}
          onOpenIngestionForLayer={handleOpenIngestion}
          onOpenCalibration={() => setIsCalibrationOpen(true)}
          onValidate={handleValidate}
          onRunGeoprocessing={handleRunGeoprocessing}
          onOpenExport={() => setIsExportOpen(true)}
          onSelectPreviewLayer={(id) => setSelectedPreviewLayer(id)}
          onExportLayerGeoJson={handleExportLayerGeoJson}
        />

        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <MapDashboard
            ingested={ingested}
            processedLayers={processedLayers}
            issues={issues}
            visibleLayers={visibleLayers}
            basemapMode={basemapMode}
            flyToTarget={flyToTarget}
            onChangeBasemapMode={setBasemapMode}
            onOpenIngestion={() => handleOpenIngestion()}
          />

          <ValidationTray
            issues={issues}
            hasValidated={hasValidated}
            processedLayers={processedLayers}
            ingested={ingested}
            selectedPreviewLayer={selectedPreviewLayer}
            onSelectPreviewLayer={setSelectedPreviewLayer}
            onFlyToIssue={(issue) => {
              if (!issue.centroid4326) return;
              setFlyToTarget({
                centroid4326: issue.centroid4326,
                title: `${issue.ruleCode} · ${issue.layerLabel} #${issue.featureIndex + 1}`,
                subtitle: issue.message,
                severity: issue.severity,
                nonce: Date.now(),
              });
            }}
            onFlyToFeature={(target) =>
              setFlyToTarget({
                ...target,
                nonce: Date.now(),
              })
            }
            onUpdateAttributeCell={handleUpdateAttributeCell}
            onAddAttributeField={handleAddAttributeField}
            onDeleteAttributeField={handleDeleteAttributeField}
            onBatchCalculateField={handleBatchCalculateField}
          />
        </main>
      </div>

      <IngestionModal
        isOpen={isIngestionOpen}
        initialFocusLayerId={ingestionFocusLayer}
        ingested={ingested}
        onUpsertLayer={handleUpsertLayer}
        onRemoveLayer={handleRemoveLayer}
        onClose={() => setIsIngestionOpen(false)}
      />

      <CalibrationModal
        isOpen={isCalibrationOpen}
        onClose={() => setIsCalibrationOpen(false)}
      />

      <ExportModal
        isOpen={isExportOpen}
        processedLayers={processedLayers}
        ingested={ingested}
        targetCrs={targetCrs}
        postGisConfig={postGisConfig}
        onChangePostGisConfig={setPostGisConfig}
        onClose={() => setIsExportOpen(false)}
      />
    </div>
  );
}
