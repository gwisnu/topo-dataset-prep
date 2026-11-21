import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  exportProcessedLayerToGeoJson,
  generateGeoPackageBytes,
  triggerBinaryDownload,
} from '../engine/geopackageExport';
import { verifyAndEnsureCustomFieldsBeforeExport } from '../engine/geoprocessor';
import { generateOgr2OgrScript, triggerTextScriptDownload } from '../engine/ogr2ogrScript';
import {
  IngestedLayerData,
  LayerId,
  PostGisConfig,
  ProcessedLayerResult,
  TargetCrs,
} from '../types/spatial';

interface ExportModalProps {
  isOpen: boolean;
  processedLayers: ProcessedLayerResult[];
  ingested: Partial<Record<LayerId, IngestedLayerData>>;
  targetCrs: TargetCrs;
  postGisConfig: PostGisConfig;
  onChangePostGisConfig: (next: PostGisConfig) => void;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  processedLayers,
  ingested,
  targetCrs,
  postGisConfig,
  onChangePostGisConfig,
  onClose,
}) => {
  const [isExportingGpkg, setIsExportingGpkg] = useState(false);
  const [gpkgError, setGpkgError] = useState<string | null>(null);
  const [gpkgSuccess, setGpkgSuccess] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);

  const preExportCheck = useMemo(
    () => verifyAndEnsureCustomFieldsBeforeExport(processedLayers, ingested),
    [processedLayers, ingested]
  );

  const scriptText = useMemo(
    () => generateOgr2OgrScript(postGisConfig, preExportCheck.verifiedLayers, targetCrs),
    [postGisConfig, preExportCheck.verifiedLayers, targetCrs]
  );

  const totalRetainedCustomFields = useMemo(
    () => preExportCheck.report.reduce((acc, r) => acc + r.retainedCustomFields.length, 0),
    [preExportCheck.report]
  );

  if (!isOpen) return null;

  const handleDownloadGeoPackage = async () => {
    setIsExportingGpkg(true);
    setGpkgError(null);
    setGpkgSuccess(false);
    try {
      const { verifiedLayers } = verifyAndEnsureCustomFieldsBeforeExport(
        processedLayers,
        ingested
      );
      const bytes = await generateGeoPackageBytes(verifiedLayers, targetCrs);
      const filename = postGisConfig.gpkgFilename.endsWith('.gpkg')
        ? postGisConfig.gpkgFilename
        : `${postGisConfig.gpkgFilename || 'tutupan_topographic_basemap'}.gpkg`;
      triggerBinaryDownload(bytes, filename, 'application/geopackage+sqlite3');
      setGpkgSuccess(true);
    } catch (err) {
      setGpkgError(err instanceof Error ? err.message : 'Failed to generate GeoPackage.');
    } finally {
      setIsExportingGpkg(false);
    }
  };

  const handleDownloadScript = () => {
    const ext = postGisConfig.scriptFormat === 'bat' ? 'bat' : 'sh';
    const baseName = (postGisConfig.gpkgFilename || 'tutupan_topographic_basemap').replace(/\.gpkg$/i, '');
    triggerTextScriptDownload(scriptText, `import_${baseName}_postgis.${ext}`);
  };

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(scriptText);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const updateField = <K extends keyof PostGisConfig>(key: K, value: PostGisConfig[K]) => {
    onChangePostGisConfig({ ...postGisConfig, [key]: value });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[90vh] bg-[#0B0E17] border border-[#1E293B] rounded-lg flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#1E293B] flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              GeoPackage & PostGIS OGR2OGR Export
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Package all processed 2D singlepart datasets into one .gpkg file and download the executable PostGIS import script
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Export Modal"
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Section 1: Single GeoPackage Export */}
          <div className="bg-[#111827] border border-[#1E293B] rounded-md p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <Database className="w-4 h-4 text-cyan-400" />
                  1. Single GeoPackage Bundle (.gpkg) — Default
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Target CRS: <span className="font-mono text-slate-200">{targetCrs}</span> ·{' '}
                  {processedLayers.length} PostGIS-ready dataset tables (or export individual layers as GeoJSON below)
                </p>
              </div>

              <div className="flex items-center gap-3">
                <input
                  type="text"
                  value={postGisConfig.gpkgFilename}
                  onChange={(e) => updateField('gpkgFilename', e.target.value)}
                  aria-label="GeoPackage filename"
                  className="w-64 px-3 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                />
                <button
                  type="button"
                  onClick={handleDownloadGeoPackage}
                  disabled={isExportingGpkg || processedLayers.length === 0}
                  className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  {isExportingGpkg ? 'Building SQLite .gpkg...' : 'Download GeoPackage (.gpkg)'}
                </button>
              </div>
            </div>

            {gpkgError && (
              <div className="px-3 py-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded">
                {gpkgError}
              </div>
            )}

            {gpkgSuccess && (
              <div className="px-3 py-2 text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded">
                GeoPackage downloaded successfully. Place the .gpkg file in the same folder as the OGR2OGR script below.
              </div>
            )}

            {/* Pre-Export Schema & Custom Field Check */}
            {preExportCheck.verifiedLayers.length > 0 && (
              <div className="px-3 py-2.5 bg-[#07090E] border border-[#1E293B] rounded flex items-start gap-2.5 text-xs">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-medium text-slate-200">
                    Pre-Export Schema Check Passed
                    {totalRetainedCustomFields > 0
                      ? ` · ${totalRetainedCustomFields} newly added custom field${totalRetainedCustomFields > 1 ? 's' : ''} preserved`
                      : ' · Core schema verified'}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Newly added custom fields (not from the original ingested dataset) are protected from schema pruning and included in the exported GeoPackage.
                  </div>
                </div>
              </div>
            )}

            {/* Table Schema Preview */}
            <div className="border border-[#1E293B] rounded overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#07090E] border-b border-[#1E293B] text-[11px] text-slate-400">
                  <tr>
                    <th className="py-2 px-3 font-medium">Dataset / Table</th>
                    <th className="py-2 px-3 font-medium">Geometry</th>
                    <th className="py-2 px-3 font-medium text-right">Features</th>
                    <th className="py-2 px-3 font-medium">Attribute Columns</th>
                    <th className="py-2 px-3 font-medium text-right whitespace-nowrap">
                      GeoJSON (Optional)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B]/60 text-xs font-mono tabular-nums">
                  {preExportCheck.verifiedLayers.map((layer) => {
                    const customSet = new Set(layer.customFieldNames ?? []);
                    return (
                      <tr key={layer.outputLayerId}>
                        <td className="py-1.5 px-3 text-cyan-300">{layer.tableName}</td>
                        <td className="py-1.5 px-3 text-slate-300">{layer.category} (2D)</td>
                        <td className="py-1.5 px-3 text-right text-slate-200">
                          {layer.stats.outputSinglepartCount}
                        </td>
                        <td className="py-1.5 px-3 text-slate-400">
                          <span>fid, geom</span>
                          {layer.fields.map((f) => (
                            <span key={f.name}>
                              {', '}
                              <span className={customSet.has(f.name) ? 'text-cyan-300' : ''}>
                                {f.name}:{f.type}
                                {customSet.has(f.name) ? ' (added)' : ''}
                              </span>
                            </span>
                          ))}
                        </td>
                        <td className="py-1.5 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => exportProcessedLayerToGeoJson(layer, targetCrs)}
                            title={`Download ${layer.tableName}.geojson`}
                            className="px-2 py-1 text-[11px] font-mono bg-[#07090E] border border-[#1E293B] text-slate-300 hover:text-cyan-300 hover:border-cyan-500/50 rounded inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            .geojson
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 2: Executable OGR2OGR PostGIS Script */}
          <div className="bg-[#111827] border border-[#1E293B] rounded-md p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <FileCode2 className="w-4 h-4 text-emerald-400" />
                  2. Executable PSQL + OGR2OGR PostGIS Conversion Script
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Runs <span className="font-mono text-slate-200">psql DROP INDEX IF EXISTS / DROP TABLE IF EXISTS ... CASCADE</span> before creating fresh PostGIS tables via <span className="font-mono text-slate-200">ogr2ogr</span>
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-[#07090E] border border-[#1E293B] rounded-md">
                <button
                  type="button"
                  onClick={() => updateField('scriptFormat', 'sh')}
                  className={`px-3 py-1 text-xs font-mono rounded cursor-pointer ${
                    postGisConfig.scriptFormat === 'sh'
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Bash (.sh)
                </button>
                <button
                  type="button"
                  onClick={() => updateField('scriptFormat', 'bat')}
                  className={`px-3 py-1 text-xs font-mono rounded cursor-pointer ${
                    postGisConfig.scriptFormat === 'bat'
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Windows (.bat)
                </button>
              </div>
            </div>

            {/* PostgreSQL Connection Parameters */}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Host</label>
                <input
                  type="text"
                  value={postGisConfig.host}
                  onChange={(e) => updateField('host', e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Port</label>
                <input
                  type="text"
                  value={postGisConfig.port}
                  onChange={(e) => updateField('port', e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Database</label>
                <input
                  type="text"
                  value={postGisConfig.dbname}
                  onChange={(e) => updateField('dbname', e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Target Schema</label>
                <input
                  type="text"
                  value={postGisConfig.schema}
                  onChange={(e) => updateField('schema', e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">User</label>
                <input
                  type="text"
                  value={postGisConfig.user}
                  onChange={(e) => updateField('user', e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={postGisConfig.password}
                    onChange={(e) => updateField('password', e.target.value)}
                    className="w-full pl-2.5 pr-8 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Generated Script Preview */}
            <pre className="text-[11px] font-mono text-slate-200 bg-[#07090E] border border-[#1E293B] rounded-md p-3.5 max-h-60 overflow-auto leading-relaxed">
              {scriptText}
            </pre>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] text-slate-400 font-mono">
                {postGisConfig.scriptFormat === 'sh'
                  ? 'Run via: chmod +x import_*.sh && ./import_*.sh'
                  : 'Run inside OSGeo4W Shell or CMD with GDAL ogr2ogr in PATH'}
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyScript}
                  className="px-3 py-2 text-xs font-medium bg-[#07090E] border border-[#1E293B] text-slate-200 hover:border-slate-600 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedScript ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Script
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadScript}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Script (.{postGisConfig.scriptFormat})
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
