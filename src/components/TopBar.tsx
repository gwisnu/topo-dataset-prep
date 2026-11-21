import React from 'react';

interface TopBarProps {
  onOpenIngestion: () => void;
  onOpenCalibration: () => void;
  onOpenExport: () => void;
  canExport: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  onOpenIngestion,
  onOpenCalibration,
  onOpenExport,
  canExport,
}) => {
  return (
    <header className="h-14 shrink-0 bg-[#0B0E17] border-b border-[#1E293B] px-6 flex items-center justify-between gap-8">
      {/* Zone 1: Single-element brand wordmark */}
      <span className="font-display text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
        Topographic Basemap Preparation
      </span>

      {/* Zone 2: Concise single-line navigation links */}
      <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
        <button
          type="button"
          onClick={onOpenIngestion}
          className="hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Layer Ingestion
        </button>
        <button
          type="button"
          onClick={onOpenCalibration}
          className="hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Site Calibration
        </button>
        <button
          type="button"
          onClick={onOpenExport}
          disabled={!canExport}
          className={`transition-colors whitespace-nowrap shrink-0 ${
            canExport
              ? 'hover:text-slate-100 hover:underline underline-offset-4 cursor-pointer'
              : 'text-slate-600 cursor-not-allowed'
          }`}
        >
          PostGIS Export
        </button>
      </nav>

      {/* Zone 3: Single primary action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onOpenIngestion}
          className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
        >
          Data Ingestion Form
        </button>
      </div>
    </header>
  );
};
