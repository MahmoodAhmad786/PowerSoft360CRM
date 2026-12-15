import React, { useState } from 'react';
import { Download, FileSpreadsheet, Upload, X } from 'lucide-react';

interface CsvImportModalProps {
  open: boolean;
  title: string;
  description: string;
  headers: string[];
  sampleRows: string[][];
  sampleFilename: string;
  onClose: () => void;
  onImport: (rows: Record<string, string>[]) => Promise<number>;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCsvText(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return { headers: [], rows: [] };

  const headers = parseCsvLine(lines[0]).map((h) => h.replace(/^"|"$/g, '').trim());
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i]);
    if (vals.every((v) => v === '')) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = (vals[idx] ?? '').replace(/^"|"$/g, '').trim();
    });
    rows.push(obj);
  }
  return { headers, rows };
}

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  open,
  title,
  description,
  headers,
  sampleRows,
  sampleFilename,
  onClose,
  onImport,
}) => {
  const [rawCsv, setRawCsv] = useState('');
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const parsed = parseCsvText(rawCsv);

  const handleDownloadTemplate = () => {
    const escape = (v: string) => (v.includes(',') || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v);
    const csvContent = [
      headers.map(escape).join(','),
      ...sampleRows.map((row) => row.map(escape).join(',')),
    ].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sampleFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setRawCsv(String(reader.result || ''));
      setErrorMsg(null);
    };
    reader.readAsText(file);
  };

  const handleLoadSample = () => {
    const escape = (v: string) => (v.includes(',') || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v);
    const csvContent = [
      headers.map(escape).join(','),
      ...sampleRows.map((row) => row.map(escape).join(',')),
    ].join('\n');
    setRawCsv(csvContent);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsed.rows.length === 0) {
      setErrorMsg('Please upload a CSV file or paste valid CSV data with at least 1 data row.');
      return;
    }
    setImporting(true);
    setErrorMsg(null);
    try {
      await onImport(parsed.rows);
      setRawCsv('');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Bulk CSV Data Import</span>
            </div>
            <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{title}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{description}</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              Upload CSV File
              <input type="file" accept=".csv,text/csv" onChange={handleFileChange} className="hidden" />
            </label>
            <button
              type="button"
              onClick={handleLoadSample}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Load Sample Rows
            </button>
          </div>

          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            Download CSV Template
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Expected Columns: <span className="font-mono text-slate-800 dark:text-slate-200">{headers.join(', ')}</span>
          </div>
          <textarea
            rows={6}
            value={rawCsv}
            onChange={(e) => setRawCsv(e.target.value)}
            placeholder={`Paste CSV rows starting with header line:\n${headers.join(',')}`}
            className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
          />
        </div>

        {errorMsg && (
          <div className="p-3 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
            {errorMsg}
          </div>
        )}

        {parsed.rows.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Preview ({parsed.rows.length} row(s) ready to import)
            </div>
            <div className="max-h-44 overflow-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
                    {parsed.headers.slice(0, 6).map((h) => (
                      <th key={h} className="py-2 px-3 font-medium text-slate-500">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {parsed.rows.slice(0, 8).map((row, idx) => (
                    <tr key={idx}>
                      {parsed.headers.slice(0, 6).map((h) => (
                        <td key={h} className="py-1.5 px-3 truncate max-w-[160px]">{row[h] || '—'}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700">
            Cancel
          </button>
          <button
            type="submit"
            disabled={importing || parsed.rows.length === 0}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
          >
            {importing ? 'Importing...' : `Import ${parsed.rows.length} Record(s)`}
          </button>
        </form>
      </div>
    </div>
  );
};
