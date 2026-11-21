import React from 'react';
import { Lock, X } from 'lucide-react';
import { TUTUPAN_CALIBRATION } from '../constants/layers';

interface CalibrationModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CalibrationModal: React.FC<CalibrationModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  const planeParams = [
    { label: 'Rotation Angle (rot)', value: `${TUTUPAN_CALIBRATION.rotDeg}°` },
    { label: 'Scale Factor (sf)', value: TUTUPAN_CALIBRATION.sf.toFixed(8) },
    { label: 'Shift X (dx)', value: TUTUPAN_CALIBRATION.dx.toFixed(3) },
    { label: 'Shift Y (dy)', value: TUTUPAN_CALIBRATION.dy.toFixed(3) },
    { label: 'UTM Origin X (ox)', value: TUTUPAN_CALIBRATION.ox.toFixed(3) },
    { label: 'UTM Origin Y (oy)', value: TUTUPAN_CALIBRATION.oy.toFixed(3) },
    { label: 'Local Origin X (olocx)', value: TUTUPAN_CALIBRATION.olocx.toFixed(3) },
    { label: 'Local Origin Y (olocy)', value: TUTUPAN_CALIBRATION.olocy.toFixed(3) },
  ];

  const inclinedParams = [
    { label: 'Origin Easting', value: TUTUPAN_CALIBRATION.inclinedPlane.originEasting.toFixed(3) },
    { label: 'Origin Northing', value: TUTUPAN_CALIBRATION.inclinedPlane.originNorthing.toFixed(3) },
    { label: 'Slope Easting (ppm)', value: TUTUPAN_CALIBRATION.inclinedPlane.slopeEasting.toFixed(3) },
    { label: 'Slope Northing (ppm)', value: TUTUPAN_CALIBRATION.inclinedPlane.slopeNorthing.toFixed(3) },
    { label: 'Elevation Offset', value: `+${TUTUPAN_CALIBRATION.inclinedPlane.zOffset.toFixed(3)} m` },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#0B0E17] border border-[#1E293B] rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-[#1E293B] flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Tutupan Site Calibration Parameters
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Fixed local-to-UTM Zone 50S (EPSG:32750) 2D plane and inclined elevation adjustment
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close calibration modal"
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
          <div className="flex items-center gap-2 text-xs text-slate-300 bg-[#111827] border border-[#1E293B] px-3.5 py-2.5 rounded-md">
            <Lock className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>
              Calibration constants are locked to verified Tutupan survey control parameters (Ttp2UTM to EPSG:32750, then proj4 to EPSG:4326).
            </span>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-300">2D Conformal Plane Transformation</h3>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 bg-[#111827] border border-[#1E293B] rounded-md p-4">
              {planeParams.map((item) => (
                <div key={item.label} className="flex items-center justify-between py-1 border-b border-[#1E293B]/60 last:border-b-0">
                  <span className="text-xs text-slate-400">{item.label}</span>
                  <span className="text-xs font-mono text-slate-100 tabular-nums">{item.value}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-300">Inclined Plane Elevation Model</h3>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 bg-[#111827] border border-[#1E293B] rounded-md p-4">
              {inclinedParams.map((item) => (
                <div key={item.label} className="flex items-center justify-between py-1 border-b border-[#1E293B]/60 last:border-b-0">
                  <span className="text-xs text-slate-400">{item.label}</span>
                  <span className="text-xs font-mono text-slate-100 tabular-nums">{item.value}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-300">Transformation Pipeline Formula</h3>
            <pre className="text-[11px] font-mono text-cyan-300/90 bg-[#07090E] border border-[#1E293B] rounded-md p-3.5 overflow-x-auto leading-relaxed">
{`x1 = (E_loc - olocx) / sf + olocx
y1 = (N_loc - olocy) / sf + olocy
x2 = x1 - dx;  y2 = y1 - dy
x3 = (x2 - ox) * cos(-rot) - (y2 - oy) * sin(-rot) + ox
y3 = (y2 - oy) * cos(-rot) + (x2 - ox) * sin(-rot) + oy
-> EPSG:32750 [x3, y3] -> proj4 -> EPSG:4326 [lon, lat]`}
            </pre>
          </div>
        </div>

        <div className="px-6 py-3.5 border-t border-[#1E293B] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium bg-[#111827] border border-[#1E293B] text-slate-200 rounded-md hover:border-slate-600 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
