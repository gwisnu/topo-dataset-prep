import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Maximize2, Upload } from 'lucide-react';
import { LAYER_CATALOG, TUTUPAN_DEFAULT_CENTER_4326 } from '../constants/layers';
import { utm2Ttp, wgs84ToUtm50S } from '../engine/crsTransform';
import {
  BasemapMode,
  IngestedLayerData,
  LayerId,
  MapFlyToTarget,
  ProcessedLayerResult,
  ValidationIssue,
} from '../types/spatial';

interface MapDashboardProps {
  ingested: Partial<Record<LayerId, IngestedLayerData>>;
  processedLayers: ProcessedLayerResult[];
  issues: ValidationIssue[];
  visibleLayers: Record<string, boolean>;
  basemapMode: BasemapMode;
  flyToTarget: MapFlyToTarget | null;
  onChangeBasemapMode: (mode: BasemapMode) => void;
  onOpenIngestion: () => void;
}

interface CursorTelemetry {
  lon: number;
  lat: number;
  utmX: number;
  utmY: number;
  ttpX: number;
  ttpY: number;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function collectBoundsFromFeatureCollections(
  fcs: GeoJSON.FeatureCollection[]
): [[number, number], [number, number]] | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  function scan(node: unknown) {
    if (!Array.isArray(node)) return;
    if (node.length > 0 && typeof node[0] === 'number') {
      const x = node[0] as number;
      const y = node[1] as number;
      if (Number.isFinite(x) && Number.isFinite(y) && x >= -180 && x <= 180 && y >= -90 && y <= 90) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      return;
    }
    for (const child of node) scan(child);
  }

  for (const fc of fcs) {
    for (const f of fc.features) {
      if (f.geometry && f.geometry.type !== 'GeometryCollection') {
        scan(f.geometry.coordinates);
      }
    }
  }

  if (!Number.isFinite(minX)) return null;
  return [
    [minX, minY],
    [maxX, maxY],
  ];
}

export const MapDashboard: React.FC<MapDashboardProps> = ({
  ingested,
  processedLayers,
  issues,
  visibleLayers,
  basemapMode,
  flyToTarget,
  onChangeBasemapMode,
  onOpenIngestion,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const dynamicLayerIdsRef = useRef<string[]>([]);
  const dynamicSourceIdsRef = useRef<string[]>([]);
  const [mapReady, setMapReady] = useState(false);
  const [cursor, setCursor] = useState<CursorTelemetry | null>(null);

  const hasAnyData = Object.keys(ingested).length > 0 || processedLayers.length > 0;

  // Initialize MapLibre GL once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: TUTUPAN_DEFAULT_CENTER_4326,
      zoom: 12,
      attributionControl: false,
      style: {
        version: 8,
        sources: {
          'dark-vector-tiles': {
            type: 'raster',
            tiles: ['https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png'],
            tileSize: 256,
            attribution: '© OpenStreetMap © CARTO',
          },
          'satellite-tiles': {
            type: 'raster',
            tiles: ['https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}'],
            tileSize: 256,
            attribution: '© Google Satellite',
          },
          'orthophoto-tiles': {
            type: 'raster',
            tiles: [
              'http://10.165.1.14:9090/service?layer=basemap-image&style=&tilematrixset=grid_merc&Service=WMTS&Request=GetTile&Version=1.3.0&Format=png&TileMatrix={z}&TileCol={x}&TileRow={y}',
            ],
            tileSize: 256,
            attribution: '© Orthophoto WMTS',
          },
        },
        layers: [
          {
            id: 'bg-canvas',
            type: 'background',
            paint: { 'background-color': '#07090E' },
          },
          {
            id: 'basemap-dark',
            type: 'raster',
            source: 'dark-vector-tiles',
            layout: { visibility: basemapMode === 'dark_vector' ? 'visible' : 'none' },
          },
          {
            id: 'basemap-satellite',
            type: 'raster',
            source: 'satellite-tiles',
            layout: { visibility: basemapMode === 'satellite' ? 'visible' : 'none' },
          },
          {
            id: 'basemap-orthophoto',
            type: 'raster',
            source: 'orthophoto-tiles',
            layout: { visibility: basemapMode === 'orthophoto' ? 'visible' : 'none' },
          },
        ],
      },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');

    map.on('load', () => {
      setMapReady(true);
    });

    map.on('mousemove', (e) => {
      const { lng, lat } = e.lngLat;
      try {
        const [utmX, utmY] = wgs84ToUtm50S(lng, lat);
        const [ttpX, ttpY] = utm2Ttp(utmX, utmY, 0);
        setCursor({ lon: lng, lat, utmX, utmY, ttpX, ttpY });
      } catch {
        setCursor(null);
      }
    });

    map.on('mouseleave', () => setCursor(null));

    mapRef.current = map;

    return () => {
      popupRef.current?.remove();
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Switch basemap visibility cleanly without wiping vector layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer('basemap-dark')) {
      map.setLayoutProperty(
        'basemap-dark',
        'visibility',
        basemapMode === 'dark_vector' ? 'visible' : 'none'
      );
    }
    if (map.getLayer('basemap-satellite')) {
      map.setLayoutProperty(
        'basemap-satellite',
        'visibility',
        basemapMode === 'satellite' ? 'visible' : 'none'
      );
    }
    if (map.getLayer('basemap-orthophoto')) {
      map.setLayoutProperty(
        'basemap-orthophoto',
        'visibility',
        basemapMode === 'orthophoto' ? 'visible' : 'none'
      );
    }
  }, [basemapMode, mapReady]);

  // Synchronize vector layers (Processed if available, else Ingested Preview) + Validation error markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    // Remove previous dynamic layers & sources
    for (const lid of dynamicLayerIdsRef.current) {
      if (map.getLayer(lid)) map.removeLayer(lid);
    }
    for (const sid of dynamicSourceIdsRef.current) {
      if (map.getSource(sid)) map.removeSource(sid);
    }
    dynamicLayerIdsRef.current = [];
    dynamicSourceIdsRef.current = [];

    const layersToRender: {
      key: string;
      label: string;
      category: 'Polyline' | 'Polygon' | 'Point';
      color: string;
      lineWidth?: number;
      dashArray?: number[];
      fc: GeoJSON.FeatureCollection;
    }[] =
      processedLayers.length > 0
        ? processedLayers.map((p) => ({
            key: p.outputLayerId,
            label: p.label,
            category: p.category,
            color: p.color,
            lineWidth: p.lineWidth,
            dashArray: p.dashArray,
            fc: p.displayGeoJson,
          }))
        : LAYER_CATALOG.filter((def) => Boolean(ingested[def.id])).map((def) => ({
            key: def.id,
            label: `${def.label} (Preview)`,
            category: def.category,
            color: def.color,
            lineWidth: def.lineWidth,
            dashArray: def.dashArray,
            fc: ingested[def.id]!.previewGeoJson,
          }));

    for (const item of layersToRender) {
      const sourceId = `src-${item.key}`;
      const isVisible = visibleLayers[item.key] !== false;
      const visibility = isVisible ? 'visible' : 'none';

      map.addSource(sourceId, {
        type: 'geojson',
        data: item.fc,
      });
      dynamicSourceIdsRef.current.push(sourceId);

      if (item.category === 'Polygon') {
        const fillId = `lyr-fill-${item.key}`;
        const outlineId = `lyr-outline-${item.key}`;
        map.addLayer({
          id: fillId,
          type: 'fill',
          source: sourceId,
          layout: { visibility },
          paint: {
            'fill-color': item.color,
            'fill-opacity': 0.25,
          },
        });
        map.addLayer({
          id: outlineId,
          type: 'line',
          source: sourceId,
          layout: { visibility },
          paint: {
            'line-color': item.color,
            'line-width': 1.8,
          },
        });
        dynamicLayerIdsRef.current.push(fillId, outlineId);
      } else if (item.category === 'Polyline') {
        const lineId = `lyr-line-${item.key}`;
        map.addLayer({
          id: lineId,
          type: 'line',
          source: sourceId,
          layout: { visibility, 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': item.color,
            'line-width': item.lineWidth ?? 1.8,
            ...(item.dashArray ? { 'line-dasharray': item.dashArray } : {}),
          },
        });
        dynamicLayerIdsRef.current.push(lineId);
      } else {
        const ptId = `lyr-pt-${item.key}`;
        map.addLayer({
          id: ptId,
          type: 'circle',
          source: sourceId,
          layout: { visibility },
          paint: {
            'circle-radius': 5.5,
            'circle-color': item.color,
            'circle-stroke-color': '#07090E',
            'circle-stroke-width': 1.5,
          },
        });
        dynamicLayerIdsRef.current.push(ptId);
      }
    }

    // Add Validation Error/Warning Overlay Points
    const issueFeatures: GeoJSON.Feature[] = issues
      .filter((iss) => iss.centroid4326 !== null && iss.severity === 'error')
      .slice(0, 500)
      .map((iss) => ({
        type: 'Feature',
        properties: {
          layerLabel: iss.layerLabel,
          ruleCode: iss.ruleCode,
          message: iss.message,
          featureIndex: iss.featureIndex + 1,
        },
        geometry: {
          type: 'Point',
          coordinates: iss.centroid4326!,
        },
      }));

    if (issueFeatures.length > 0) {
      map.addSource('src-validation-errors', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: issueFeatures },
      });
      map.addLayer({
        id: 'lyr-validation-errors',
        type: 'circle',
        source: 'src-validation-errors',
        paint: {
          'circle-radius': 6,
          'circle-color': '#DC2626',
          'circle-opacity': 0.85,
          'circle-stroke-color': '#FEE2E2',
          'circle-stroke-width': 1.5,
        },
      });
      dynamicSourceIdsRef.current.push('src-validation-errors');
      dynamicLayerIdsRef.current.push('lyr-validation-errors');
    }

    // Click handler for interactive feature inspection
    const handleClick = (e: maplibregl.MapMouseEvent) => {
      const clickable = dynamicLayerIdsRef.current.filter((id) => map.getLayer(id));
      if (clickable.length === 0) return;
      const hits = map.queryRenderedFeatures(e.point, { layers: clickable });
      if (!hits.length) return;

      const top = hits[0];
      const props = top.properties ?? {};
      const rowsHtml = Object.entries(props)
        .slice(0, 8)
        .map(
          ([k, v]) =>
            `<div style="display:flex;justify-content:space-between;gap:12px;font-size:11px;margin-top:3px;"><span style="color:#94A3B8;">${escapeHtml(
              k
            )}</span><span style="color:#F1F5F9;font-family:monospace;">${escapeHtml(v)}</span></div>`
        )
        .join('');

      popupRef.current?.remove();
      popupRef.current = new maplibregl.Popup({ closeButton: true, maxWidth: '280px' })
        .setLngLat(e.lngLat)
        .setHTML(
          `<div style="font-size:12px;font-weight:600;color:#38BDF8;margin-bottom:4px;">${escapeHtml(
            top.layer.id.replace(/^lyr-(fill|outline|line|pt)-/, '')
          )}</div>${rowsHtml || '<div style="font-size:11px;color:#94A3B8;">No attributes</div>'}`
        )
        .addTo(map);
    };

    map.on('click', handleClick);

    // Auto-fit bounds when new datasets arrive
    const bounds = collectBoundsFromFeatureCollections(layersToRender.map((l) => l.fc));
    if (bounds) {
      map.fitBounds(bounds, { padding: 56, maxZoom: 16, duration: 500 });
    }

    return () => {
      map.off('click', handleClick);
    };
  }, [ingested, processedLayers, issues, visibleLayers, mapReady]);

  // Fly to selected validation issue or Attribute Editor feature
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !flyToTarget?.centroid4326) return;
    const [lon, lat] = flyToTarget.centroid4326;
    map.flyTo({ center: [lon, lat], zoom: 17, duration: 600 });

    const titleColor =
      flyToTarget.severity === 'error'
        ? '#F87171'
        : flyToTarget.severity === 'warning'
        ? '#FBBF24'
        : '#38BDF8';

    const attrRowsHtml = flyToTarget.attributes
      ? Object.entries(flyToTarget.attributes)
          .slice(0, 8)
          .map(
            ([k, v]) =>
              `<div style="display:flex;justify-content:space-between;gap:12px;font-size:11px;margin-top:3px;"><span style="color:#94A3B8;">${escapeHtml(
                k
              )}</span><span style="color:#F1F5F9;font-family:monospace;">${escapeHtml(
                v === null || v === undefined || v === '' ? 'NULL' : v
              )}</span></div>`
          )
          .join('')
      : '';

    const subtitleHtml = flyToTarget.subtitle
      ? `<div style="font-size:11px;color:#E2E8F0;margin-top:4px;">${escapeHtml(
          flyToTarget.subtitle
        )}</div>`
      : '';

    popupRef.current?.remove();
    popupRef.current = new maplibregl.Popup({ closeButton: true, maxWidth: '280px' })
      .setLngLat([lon, lat])
      .setHTML(
        `<div style="font-size:12px;font-weight:600;color:${titleColor};">${escapeHtml(
          flyToTarget.title
        )}</div>${subtitleHtml}${attrRowsHtml}`
      )
      .addTo(map);
  }, [flyToTarget, mapReady]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map) return;
    const fcs =
      processedLayers.length > 0
        ? processedLayers.map((p) => p.displayGeoJson)
        : Object.values(ingested)
            .filter((d): d is IngestedLayerData => Boolean(d))
            .map((d) => d.previewGeoJson);
    const bounds = collectBoundsFromFeatureCollections(fcs);
    if (bounds) {
      map.fitBounds(bounds, { padding: 56, maxZoom: 16, duration: 450 });
    }
  };

  return (
    <div className="relative flex-1 bg-[#07090E] overflow-hidden">
      <div ref={containerRef} className="w-full h-full cursor-crosshair" />

      {/* Top-Left Basemap & View Controls HUD */}
      <div className="absolute top-3 left-3 z-10 flex items-center gap-2">
        <div className="flex items-center gap-1 p-1 bg-[#0B0E17]/95 border border-[#1E293B] rounded-md">
          <button
            type="button"
            onClick={() => onChangeBasemapMode('dark_vector')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              basemapMode === 'dark_vector'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Dark Vector
          </button>
          <button
            type="button"
            onClick={() => onChangeBasemapMode('satellite')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              basemapMode === 'satellite'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Satellite
          </button>
          <button
            type="button"
            onClick={() => onChangeBasemapMode('orthophoto')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              basemapMode === 'orthophoto'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Orthophoto
          </button>
        </div>

        {hasAnyData && (
          <button
            type="button"
            onClick={handleFitAll}
            title="Fit map extent to loaded layers"
            className="px-2.5 py-1.5 text-xs font-medium bg-[#0B0E17]/95 border border-[#1E293B] text-slate-200 hover:border-slate-600 rounded-md inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Maximize2 className="w-3.5 h-3.5 text-cyan-400" />
            Fit Extent
          </button>
        )}
      </div>

      {/* Bottom-Left Live Coordinate HUD */}
      <div className="absolute bottom-3 left-3 z-10 bg-[#0B0E17]/95 border border-[#1E293B] rounded-md px-3 py-2 text-[11px] font-mono tabular-nums text-slate-300 space-y-0.5 pointer-events-none">
        {cursor ? (
          <>
            <div className="flex items-center gap-3">
              <span className="text-slate-500 w-16">WGS84</span>
              <span>
                {cursor.lon.toFixed(6)}°, {cursor.lat.toFixed(6)}°
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-slate-500 w-16">UTM 50S</span>
              <span>
                {cursor.utmX.toFixed(3)} E, {cursor.utmY.toFixed(3)} N
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-slate-500 w-16">Tutupan</span>
              <span className="text-cyan-300">
                {cursor.ttpX.toFixed(3)} E, {cursor.ttpY.toFixed(3)} N
              </span>
            </div>
          </>
        ) : (
          <div className="text-slate-500">Move pointer over map for WGS84 / UTM 50S / Tutupan coordinates</div>
        )}
      </div>

      {/* Empty State Overlay when Workspace has Zero Layers */}
      {!hasAnyData && (
        <div className="absolute inset-0 z-10 flex items-center justify-center p-6 pointer-events-none">
          <div className="max-w-md w-full bg-[#0B0E17]/95 border border-[#1E293B] rounded-lg p-6 text-center space-y-4 pointer-events-auto">
            <div className="mx-auto w-10 h-10 rounded-md bg-[#111827] border border-[#1E293B] flex items-center justify-center text-cyan-400">
              <Upload className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-base font-semibold text-slate-100">
                Empty Spatial Workbench
              </h1>
              <p className="text-xs text-slate-400 leading-relaxed">
                Open the Data Ingestion Form to assign Shapefile, DXF, KML, or GeoJSON datasets to your 15 topographic layers, validate geometry integrity, run Tutupan-to-WGS84/UTM50S geoprocessing, and export a single GeoPackage with an OGR2OGR PostGIS script.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenIngestion}
              className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 transition-colors cursor-pointer"
            >
              Open Data Ingestion Form
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
