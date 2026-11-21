import React, { useMemo, useState } from 'react';
import { Calculator, Play, X } from 'lucide-react';
import {
  coerceAttributeValue,
  compileExpression,
  FieldSqlType,
  sanitizeFieldName,
} from '../engine/attributeCalculator';

interface FieldCalculatorModalProps {
  isOpen: boolean;
  layerLabel: string;
  features: GeoJSON.Feature[];
  fields: { name: string; type: FieldSqlType }[];
  selectedRowIndices: number[];
  onApply: (params: {
    targetField: string;
    isNewField: boolean;
    fieldType: FieldSqlType;
    rowIndices: number[];
    values: (string | number | null)[];
  }) => void;
  onClose: () => void;
}

export const FieldCalculatorModal: React.FC<FieldCalculatorModalProps> = ({
  isOpen,
  layerLabel,
  features,
  fields,
  selectedRowIndices,
  onApply,
  onClose,
}) => {
  const [mode, setMode] = useState<'existing' | 'new'>(fields.length > 0 ? 'existing' : 'new');
  const [existingField, setExistingField] = useState<string>(fields[0]?.name ?? '');
  const [newFieldName, setNewFieldName] = useState<string>('');
  const [newFieldType, setNewFieldType] = useState<FieldSqlType>('TEXT');
  const [onlySelected, setOnlySelected] = useState<boolean>(selectedRowIndices.length > 0);
  const [expression, setExpression] = useState<string>(
    fields[0] ? `"${fields[0].name}"` : `'VALUE'`
  );

  const activeExistingField =
    fields.find((f) => f.name === existingField)?.name ?? fields[0]?.name ?? '';

  const targetFieldName =
    mode === 'existing' ? activeExistingField : sanitizeFieldName(newFieldName);

  const targetFieldType: FieldSqlType =
    mode === 'existing'
      ? fields.find((f) => f.name === activeExistingField)?.type ?? 'TEXT'
      : newFieldType;

  const targetIndices = useMemo(() => {
    if (onlySelected && selectedRowIndices.length > 0) {
      return selectedRowIndices;
    }
    return features.map((_, idx) => idx);
  }, [onlySelected, selectedRowIndices, features]);

  const evaluation = useMemo(() => {
    try {
      const fn = compileExpression(expression);
      const previewRows = targetIndices.slice(0, 5).map((idx) => {
        const feat = features[idx];
        const rawOut = fn({ fid: idx + 1, properties: feat?.properties ?? {} });
        const coerced = coerceAttributeValue(rawOut, targetFieldType);
        return {
          fid: idx + 1,
          current: activeExistingField ? feat?.properties?.[activeExistingField] ?? null : null,
          next: coerced,
        };
      });
      return { fn, error: null as string | null, previewRows };
    } catch (err) {
      return {
        fn: null,
        error: err instanceof Error ? err.message : 'Invalid expression.',
        previewRows: [] as { fid: number; current: unknown; next: unknown }[],
      };
    }
  }, [expression, targetIndices, features, targetFieldType, activeExistingField]);

  if (!isOpen) return null;

  const insertSnippet = (snippet: string) => {
    setExpression((prev) => (prev.trim() ? `${prev} ${snippet}` : snippet));
  };

  const canApply =
    Boolean(evaluation.fn) &&
    !evaluation.error &&
    Boolean(targetFieldName) &&
    targetFieldName !== 'fid' &&
    targetFieldName !== 'geom' &&
    targetIndices.length > 0;

  const handleApply = () => {
    if (!evaluation.fn || !canApply) return;
    const computedValues = targetIndices.map((idx) => {
      const feat = features[idx];
      const rawOut = evaluation.fn!({ fid: idx + 1, properties: feat?.properties ?? {} });
      return coerceAttributeValue(rawOut, targetFieldType);
    });
    onApply({
      targetField: targetFieldName,
      isNewField: mode === 'new',
      fieldType: targetFieldType,
      rowIndices: targetIndices,
      values: computedValues,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[90vh] bg-[#0B0E17] border border-[#1E293B] rounded-lg flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#1E293B] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Calculator className="w-4 h-4 text-cyan-400" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Field Calculator
              </h2>
              <p className="text-xs text-slate-400">
                Batch-calculate attributes for <span className="font-mono text-slate-200">{layerLabel}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Field Calculator"
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Target Field & Scope */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-[#111827] border border-[#1E293B] rounded-md p-4">
            <div className="space-y-3">
              <div className="flex items-center gap-1 p-1 bg-[#07090E] border border-[#1E293B] rounded-md">
                <button
                  type="button"
                  disabled={fields.length === 0}
                  onClick={() => setMode('existing')}
                  className={`flex-1 px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                    mode === 'existing'
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : fields.length === 0
                      ? 'text-slate-600 cursor-not-allowed'
                      : 'text-slate-400 hover:text-slate-200 cursor-pointer'
                  }`}
                >
                  Update Existing Field
                </button>
                <button
                  type="button"
                  onClick={() => setMode('new')}
                  className={`flex-1 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                    mode === 'new'
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Create New Field
                </button>
              </div>

              {mode === 'existing' ? (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Target Field</label>
                  <select
                    value={activeExistingField}
                    onChange={(e) => setExistingField(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                  >
                    {fields.map((f) => (
                      <option key={f.name} value={f.name}>
                        {f.name} ({f.type})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="block text-[11px] text-slate-400 mb-1">New Field Name</label>
                    <input
                      type="text"
                      placeholder="e.g. pit_zone"
                      value={newFieldName}
                      onChange={(e) => setNewFieldName(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Type</label>
                    <select
                      value={newFieldType}
                      onChange={(e) => setNewFieldType(e.target.value as FieldSqlType)}
                      className="w-full px-2 py-1.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded focus:outline-none focus:border-cyan-500"
                    >
                      <option value="TEXT">TEXT</option>
                      <option value="INTEGER">INTEGER</option>
                      <option value="REAL">REAL</option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div className="text-[11px] text-slate-400">Row Scope</div>
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="radio"
                    name="calc-scope"
                    checked={!onlySelected || selectedRowIndices.length === 0}
                    onChange={() => setOnlySelected(false)}
                    className="accent-cyan-500"
                  />
                  <span>All features ({features.length} rows)</span>
                </label>
                <label
                  className={`flex items-center gap-2 text-xs ${
                    selectedRowIndices.length > 0
                      ? 'text-slate-200 cursor-pointer'
                      : 'text-slate-600 cursor-not-allowed'
                  }`}
                >
                  <input
                    type="radio"
                    name="calc-scope"
                    disabled={selectedRowIndices.length === 0}
                    checked={onlySelected && selectedRowIndices.length > 0}
                    onChange={() => setOnlySelected(true)}
                    className="accent-cyan-500"
                  />
                  <span>Selected rows only ({selectedRowIndices.length} rows)</span>
                </label>
              </div>
              {mode === 'new' && newFieldName && (
                <div className="text-[11px] text-slate-400 font-mono">
                  Sanitized column: <span className="text-cyan-300">{targetFieldName}</span>
                </div>
              )}
            </div>
          </div>

          {/* Expression Editor & Quick Insert Toolbar */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-200">Expression</span>
              <span className="text-[11px] text-slate-400 font-mono">
                Syntax: "field", 'text', +, -, *, /, %, CASE WHEN ... THEN ... END
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => insertSnippet('"fid"')}
                className="px-2 py-1 text-[11px] font-mono bg-[#111827] border border-[#1E293B] text-slate-300 hover:border-cyan-500/50 rounded cursor-pointer"
              >
                "fid"
              </button>
              {fields.map((f) => (
                <button
                  key={f.name}
                  type="button"
                  onClick={() => insertSnippet(`"${f.name}"`)}
                  className="px-2 py-1 text-[11px] font-mono bg-[#111827] border border-[#1E293B] text-cyan-300 hover:border-cyan-500/50 rounded cursor-pointer"
                >
                  "{f.name}"
                </button>
              ))}
              <span className="text-slate-600 mx-1">|</span>
              {[
                { label: 'upper()', code: 'upper("label")' },
                { label: 'concat()', code: `concat("label", ' - ', "fid")` },
                { label: 'round()', code: 'round("elev")' },
                { label: 'coalesce()', code: `coalesce("label", 'N/A')` },
                {
                  label: 'CASE WHEN',
                  code: `case when ("elev" % 10 = 0) then 4 else 1 end`,
                },
              ].map((fn) => (
                <button
                  key={fn.label}
                  type="button"
                  onClick={() => setExpression(fn.code)}
                  className="px-2 py-1 text-[11px] font-mono bg-[#07090E] border border-[#1E293B] text-slate-400 hover:text-slate-100 rounded cursor-pointer"
                >
                  {fn.label}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              value={expression}
              onChange={(e) => setExpression(e.target.value)}
              placeholder={`e.g. upper("label") or "elev" + 10 or case when ("elev" % 40 = 0) then 6 else 1 end`}
              className="w-full px-3 py-2.5 text-xs font-mono bg-[#07090E] border border-[#1E293B] text-slate-100 rounded-md focus:outline-none focus:border-cyan-500"
            />

            {evaluation.error && (
              <div className="px-3 py-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded">
                {evaluation.error}
              </div>
            )}
          </div>

          {/* Live Output Preview */}
          {!evaluation.error && evaluation.previewRows.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-300">
                Preview (first {evaluation.previewRows.length} target rows)
              </div>
              <div className="border border-[#1E293B] rounded overflow-hidden">
                <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                  <thead className="bg-[#07090E] border-b border-[#1E293B] text-[11px] text-slate-400">
                    <tr>
                      <th className="py-1.5 px-3 font-medium">fid</th>
                      <th className="py-1.5 px-3 font-medium">
                        {mode === 'existing' ? `Current (${activeExistingField})` : 'Target'}
                      </th>
                      <th className="py-1.5 px-3 font-medium">
                        Calculated ({targetFieldName || '—'} · {targetFieldType})
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B]/60">
                    {evaluation.previewRows.map((row) => (
                      <tr key={row.fid}>
                        <td className="py-1.5 px-3 text-slate-500">{row.fid}</td>
                        <td className="py-1.5 px-3 text-slate-400">
                          {row.current !== null && row.current !== undefined
                            ? String(row.current)
                            : 'NULL'}
                        </td>
                        <td className="py-1.5 px-3 text-emerald-300">
                          {row.next !== null && row.next !== undefined ? String(row.next) : 'NULL'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-[#1E293B] bg-[#0B0E17] flex items-center justify-between shrink-0">
          <span className="text-xs text-slate-400 tabular-nums">
            Target: <strong className="text-slate-200">{targetIndices.length}</strong> rows
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium bg-[#111827] border border-[#1E293B] text-slate-200 rounded-md hover:border-slate-600 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canApply}
              onClick={handleApply}
              className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Apply to {targetIndices.length} Rows
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
