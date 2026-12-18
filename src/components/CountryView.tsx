import React, { useState, useEffect, useMemo, useRef } from 'react';
import { processAndValidateExportResponse } from '../utils/exportValidator';
import { safeFetchJson } from '../utils/safeFetch';
import {
  Globe,
  Download,
  Search,
  ChevronDown,
  ChevronRight,
  Building2,
  Ship,
  DollarSign,
  Package,
  Layers,
  FileSpreadsheet,
  RefreshCw,
  AlertCircle,
  TrendingUp,
  Boxes,
} from 'lucide-react';
import { ParsedFile } from '../types';
import { GlobalExportPayload } from './GlobalExportModal';

interface CountryViewProps {
  files?: ParsedFile[];
  selectedFile?: ParsedFile | null;
  onOpenExport?: (payload: GlobalExportPayload) => void;
}

interface CountrySummary {
  country: string;
  importers_count: number;
  total_export_value: number | null;
  total_export_value_decimal: string | null;
  money_status?: string;
  exporters_count: number;
}

interface ImporterItem {
  importer: string;
  total_export_value: number | null;
  total_export_value_decimal: string | null;
  money_status?: string;
  exporters_count: number;
}

interface ExporterDetail {
  exporter: string;
  product: string;
  quantity: number | string | null;
  unit: string;
  total_value: number | null;
  total_value_decimal: string | null;
  amount_reason?: string;
  source_file_name?: string;
}

export const CountryView: React.FC<CountryViewProps> = ({ files = [], selectedFile, onOpenExport }) => {
  const [countries, setCountries] = useState<{ country: string; importers_count: number }[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Accordion state
  const [expandedCountries, setExpandedCountries] = useState<Record<string, boolean>>({});
  const [countrySummaries, setCountrySummaries] = useState<Record<string, CountrySummary>>({});
  const [countryImporters, setCountryImporters] = useState<Record<string, ImporterItem[]>>({});
  const [loadingCountry, setLoadingCountry] = useState<Record<string, boolean>>({});

  const [expandedImporters, setExpandedImporters] = useState<Record<string, boolean>>({});
  const [importerDetails, setImporterDetails] = useState<Record<string, ExporterDetail[]>>({});
  const [loadingImporter, setLoadingImporter] = useState<Record<string, boolean>>({});

  const generation = useRef(0);
  const scopeId = selectedFile?.id ?? '';
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [overview, setOverview] = useState<{
    total_records: number; total_countries: number; total_companies: number; total_exporters: number;
    total_value_decimal: string | null; money_status: string; overlap_possible: boolean;
    view_revision: string | null; view_filters: Record<string, string>;
  } | null>(null);
  const fileParam = scopeId ? '?file_id=' + encodeURIComponent(scopeId) : '';
  const isCurrent = loadedScope === scopeId;
  const money = (value: string | null | undefined, reason?: string) => value !== null && value !== undefined
    ? '$' + value : reason === 'cross-file-overlap-unchecked' ? 'Overlap unchecked' : 'Needs review';

  useEffect(() => {
    const request = ++generation.current;
    const controller = new AbortController();
    setLoading(true); setError(''); setOverview(null); setCountries([]);
    setExpandedCountries({}); setCountrySummaries({}); setCountryImporters({});
    setLoadingCountry({}); setExpandedImporters({}); setImporterDetails({}); setLoadingImporter({});
    void Promise.all([
      safeFetchJson<any>('/api/countries/overview' + fileParam, { signal: controller.signal }),
      safeFetchJson<{ country: string; importers_count: number }[]>('/api/countries' + fileParam, { signal: controller.signal }),
    ]).then(([view, list]) => {
      if (request !== generation.current || controller.signal.aborted) return;
      setLoading(false);
      if (!view.ok || !view.data || !list.ok || !Array.isArray(list.data)) {
        setError(view.error || list.error || 'Could not load country analysis. Refresh the dataset.');
        return;
      }
      setOverview(view.data); setCountries(list.data); setLoadedScope(scopeId);
    });
    return () => { controller.abort(); generation.current++; };
  }, [scopeId, files]);

  const toggleCountry = async (countryName: string) => {
    if (!isCurrent) return;
    const open = Boolean(expandedCountries[countryName]);
    setExpandedCountries(prev => ({ ...prev, [countryName]: !open }));
    if (open || (countrySummaries[countryName] && countryImporters[countryName])) return;
    const request = generation.current;
    setLoadingCountry(prev => ({ ...prev, [countryName]: true }));
    const country = encodeURIComponent(countryName);
    const [summary, importers] = await Promise.all([
      safeFetchJson<CountrySummary>('/api/countries/' + country + '/summary' + fileParam),
      safeFetchJson<ImporterItem[]>('/api/countries/' + country + '/importers' + fileParam),
    ]);
    if (request !== generation.current) return;
    setLoadingCountry(prev => ({ ...prev, [countryName]: false }));
    if (!summary.ok || !summary.data || !importers.ok || !Array.isArray(importers.data)) {
      setError(summary.error || importers.error || 'Could not load reviewed country details. Collapse and reopen to retry.');
      return;
    }
    setCountrySummaries(prev => ({ ...prev, [countryName]: summary.data! }));
    setCountryImporters(prev => ({ ...prev, [countryName]: importers.data! }));
  };

  const toggleImporter = async (countryName: string, importerName: string) => {
    if (!isCurrent) return;
    const key = countryName + '::' + importerName;
    const open = Boolean(expandedImporters[key]);
    setExpandedImporters(prev => ({ ...prev, [key]: !open }));
    if (open || importerDetails[key]) return;
    const request = generation.current;
    setLoadingImporter(prev => ({ ...prev, [key]: true }));
    const response = await safeFetchJson<ExporterDetail[]>('/api/countries/' + encodeURIComponent(countryName) + '/' + encodeURIComponent(importerName) + '/details' + fileParam);
    if (request !== generation.current) return;
    setLoadingImporter(prev => ({ ...prev, [key]: false }));
    if (!response.ok || !Array.isArray(response.data)) {
      setError(response.error || 'Could not load reviewed shipment details. Collapse and reopen to retry.');
      return;
    }
    setImporterDetails(prev => ({ ...prev, [key]: response.data! }));
  };

  const filteredCountries = useMemo(() => {
    if (!isCurrent) return [];
    const query = searchQuery.trim().toLowerCase();
    return countries.filter(c => c.country.toLowerCase().includes(query));
  }, [countries, searchQuery, isCurrent]);
  const [isExporting, setIsExporting] = useState(false);
  const handleExportFullReport = async () => {
    if (!isCurrent || !overview || isExporting) return;
    if (selectedFile && overview.view_revision && onOpenExport) {
      onOpenExport({
        dataset: 'country', title: 'Country Trade Analytics (' + selectedFile.name + ')', records: [],
        fileSource: { fileId: selectedFile.id, mode: 'view', expectedCount: overview.total_records, revision: overview.view_revision, filters: overview.view_filters },
        filenamePrefix: 'EdgeView_Country_Analytics_' + selectedFile.name.replace(/\.[^/.]+$/, ''),
      });
      return;
    }
    setIsExporting(true);
    try {
      const response = await fetch('/api/export/country/csv' + fileParam);
      const { blob, filename } = await processAndValidateExportResponse(response, 'csv');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Country report export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#0a0a0a] text-white p-4 sm:p-6 space-y-6 custom-scrollbar">
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#262626] pb-5">
        <div className="flex items-center space-x-3">
          <div className="p-2.5 bg-[#10b981]/10 border border-[#10b981]/20 rounded-xl text-[#10b981]">
            <Globe className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2">
              <span>Country Trade Analytics</span>
              {selectedFile && (
                <span className="text-xs bg-[#242424] text-[#10b981] border border-[#333333] px-2.5 py-0.5 rounded-full font-mono">
                  {selectedFile.name}
                </span>
              )}
            </h1>
            <p className="text-xs text-gray-400 mt-0.5">
              Hierarchical breakdown by destination country, importers, and exporter product values.
            </p>
          </div>
        </div>

        <button
          onClick={handleExportFullReport}
          id="export-full-country-report-btn"
          disabled={isExporting || !isCurrent || !overview?.total_records}
          className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-[#10b981] hover:bg-[#0d9668] disabled:opacity-50 text-white font-semibold text-xs shadow-xs transition-colors self-start md:self-auto"
        >
          <Download className="w-4 h-4" />
          <span>{isExporting ? 'Preparing report…' : selectedFile ? 'Export Full Report' : 'Export source-separated CSV'}</span>
        </button>
      </div>

      {error && <div role="alert" className="text-xs text-rose-400">{error}</div>}
      {overview?.overlap_possible && <div className="text-xs text-amber-400">Multiple source files may contain overlapping shipment snapshots. Cross-file monetary totals are withheld. Select one reviewed file for authoritative grouped amounts; source rows and non-money navigation remain available.</div>}
      {/* Global Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#1a1a1a] rounded-xl border border-[#262626] p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">Countries</span>
            <Globe className="w-4 h-4 text-[#10b981]" />
          </div>
          <div className="text-2xl font-bold font-mono text-white mt-2">
            {isCurrent ? overview?.total_countries ?? '—' : '—'}
          </div>
          <div className="text-[11px] text-gray-400 mt-1">Active trade destinations</div>
        </div>

        <div className="bg-[#1a1a1a] rounded-xl border border-[#262626] p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">Total Importers</span>
            <Building2 className="w-4 h-4 text-[#10b981]" />
          </div>
          <div className="text-2xl font-bold font-mono text-[#10b981] mt-2">
            {isCurrent ? overview?.total_companies.toLocaleString() ?? '—' : '—'}
          </div>
          <div className="text-[11px] text-gray-400 mt-1">Importer-country entities</div>
        </div>

        <div className="bg-[#1a1a1a] rounded-xl border border-[#262626] p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">Total Exporters</span>
            <Ship className="w-4 h-4 text-blue-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-white mt-2">
            {isCurrent ? overview?.total_exporters.toLocaleString() ?? '—' : '—'}
          </div>
          <div className="text-[11px] text-gray-400 mt-1">Unique supply partners</div>
        </div>

        <div className="bg-[#1a1a1a] rounded-xl border border-[#262626] p-4 shadow-sm overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#10b981] uppercase tracking-wider">Total Trade Value</span>
            <DollarSign className="w-4 h-4 text-[#10b981]" />
          </div>
          <div
            className="text-2xl font-bold font-mono text-[#10b981] mt-2 truncate"
            title={money(overview?.total_value_decimal, overview?.money_status)}
          >
            {isCurrent && overview ? money(overview.total_value_decimal, overview.money_status) : '—'}
          </div>
          <div className="text-[11px] text-gray-400 mt-1">Reviewed grouped USD only</div>
        </div>
      </div>

      {/* Search Input Filter */}
      <div className="relative">
        <Search className="w-4 h-4 text-gray-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          placeholder="Search country by name (e.g. Afghanistan, Bangladesh, Bahrain)..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full pl-10 pr-4 py-2.5 bg-[#1a1a1a] border border-[#262626] rounded-xl text-xs font-medium text-white placeholder-gray-500 focus:outline-none focus:border-[#10b981] shadow-xs"
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery('')}
            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs text-gray-400 hover:text-white"
          >
            Clear
          </button>
        )}
      </div>

      {/* Accordion Country List */}
      <div className="bg-[#1a1a1a] rounded-xl border border-[#262626] shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 bg-[#242424] border-b border-[#262626] flex items-center justify-between">
          <span className="text-xs font-bold text-white uppercase tracking-wider">
            Countries A to Z ({filteredCountries.length})
          </span>
          <span className="text-xs text-gray-400 italic">
            Click any country to expand importers & summary
          </span>
        </div>

        {loading ? (
          <div className="p-12 text-center text-gray-400 space-y-3">
            <RefreshCw className="w-6 h-6 text-[#10b981] animate-spin mx-auto" />
            <p className="text-xs font-medium">Loading country analytics data...</p>
          </div>
        ) : filteredCountries.length === 0 ? (
          <div className="p-12 text-center text-gray-400">
            <AlertCircle className="w-8 h-8 text-gray-600 mx-auto mb-2" />
            <p className="text-sm font-semibold text-white">No matching countries found</p>
            <p className="text-xs text-gray-400 mt-1">Try adjusting your search query above.</p>
          </div>
        ) : (
          <div className="divide-y divide-[#262626]">
            {filteredCountries.map((c) => {
              const isExpanded = Boolean(expandedCountries[c.country]);
              const summary = countrySummaries[c.country];
              const importers = countryImporters[c.country] || [];
              const isCountryLoading = Boolean(loadingCountry[c.country]);

              return (
                <div key={c.country} className="transition-colors">
                  {/* Level 1: Country Header Item */}
                  <div
                    onClick={() => toggleCountry(c.country)}
                    className="px-5 py-4 flex items-center justify-between cursor-pointer hover:bg-[#242424] transition-colors select-none"
                  >
                    <div className="flex items-center space-x-3">
                      <div className="text-gray-400">
                        {isExpanded ? (
                          <ChevronDown className="w-5 h-5 text-[#10b981]" />
                        ) : (
                          <ChevronRight className="w-5 h-5" />
                        )}
                      </div>

                      <div>
                        <span className="text-sm font-bold text-white">
                          {c.country}
                        </span>
                        <span className="ml-2.5 px-2.5 py-0.5 rounded-full text-xs font-semibold font-mono bg-[#10b981]/10 text-[#10b981] border border-[#10b981]/20">
                          {c.importers_count} {c.importers_count === 1 ? 'importer' : 'importers'}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-[#10b981] font-semibold flex items-center space-x-1">
                      <span>{isExpanded ? 'Collapse' : 'Expand'}</span>
                    </div>
                  </div>

                  {/* Expanded Country Content */}
                  {isExpanded && (
                    <div className="bg-[#121212] border-t border-[#262626] p-5 space-y-5 pl-10 md:pl-12">
                      {isCountryLoading ? (
                        <div className="p-4 flex items-center space-x-2 text-xs text-gray-400">
                          <RefreshCw className="w-4 h-4 animate-spin text-[#10b981]" />
                          <span>Loading summary and importers list for {c.country}...</span>
                        </div>
                      ) : (
                        <>
                          {/* Level 2: Country Summary Card */}
                          {summary && (
                            <div className="bg-[#1a1a1a] border border-[#262626] rounded-xl p-4 shadow-xs space-y-3">
                              <div className="text-xs font-bold text-[#10b981] uppercase tracking-wider flex items-center gap-1.5">
                                <Globe className="w-3.5 h-3.5 text-[#10b981]" />
                                <span>Country Summary: {summary.country}</span>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                                <div className="border-r border-[#262626] last:border-0 pr-4">
                                  <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider block">
                                    Total Importers
                                  </span>
                                  <span className="text-lg font-bold font-mono text-white block mt-0.5">
                                    {summary.importers_count}
                                  </span>
                                </div>

                                <div className="border-r border-[#262626] last:border-0 pr-4">
                                  <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider block">
                                    Total Export Value
                                  </span>
                                  <span
                                    className="text-lg font-bold font-mono text-[#10b981] block mt-0.5 truncate max-w-[200px]"
                                    title={money(summary.total_export_value_decimal, summary.money_status)}
                                  >
                                    {money(summary.total_export_value_decimal, summary.money_status)}
                                  </span>
                                </div>

                                <div>
                                  <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider block">
                                    Total Exporters (unique)
                                  </span>
                                  <span className="text-lg font-bold font-mono text-white block mt-0.5">
                                    {summary.exporters_count}
                                  </span>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Level 3: Importer List */}
                          <div className="space-y-3">
                            <div className="text-xs font-bold text-gray-300 uppercase tracking-wider flex items-center justify-between">
                              <span>Importers ({importers.length})</span>
                              <span className="text-[10px] text-gray-500 font-normal">Sorted A to Z</span>
                            </div>

                            {importers.length === 0 ? (
                              <div className="text-xs text-gray-500 italic p-3 bg-[#1a1a1a] rounded-lg border border-[#262626]">
                                No importers recorded for this country.
                              </div>
                            ) : (
                              <div className="space-y-2">
                                {importers.map((imp) => {
                                  const impKey = `${c.country}::${imp.importer}`;
                                  const isImpExpanded = Boolean(expandedImporters[impKey]);
                                  const details = importerDetails[impKey] || [];
                                  const isImpLoading = Boolean(loadingImporter[impKey]);

                                  return (
                                    <div
                                      key={imp.importer}
                                      className="bg-[#1a1a1a] border border-[#262626] rounded-lg overflow-hidden transition-all shadow-xs"
                                    >
                                      {/* Level 3 Importer Card Header */}
                                      <div
                                        onClick={() => toggleImporter(c.country, imp.importer)}
                                        className="p-3.5 flex flex-wrap items-center justify-between cursor-pointer hover:bg-[#242424] transition-colors select-none gap-2"
                                      >
                                        <div className="flex items-center space-x-2.5 min-w-0">
                                          <div className="text-gray-400 shrink-0">
                                            {isImpExpanded ? (
                                              <ChevronDown className="w-4 h-4 text-[#10b981]" />
                                            ) : (
                                              <ChevronRight className="w-4 h-4" />
                                            )}
                                          </div>
                                          <Building2 className="w-4 h-4 text-[#10b981] shrink-0" />
                                          <span className="text-xs font-bold text-white truncate">
                                            Importer: {imp.importer}
                                          </span>
                                        </div>

                                        <div className="flex items-center space-x-6 text-xs ml-6">
                                          <div>
                                            <span className="text-gray-400 text-[10px] uppercase block font-medium">
                                              Export Value
                                            </span>
                                            <span
                                              className="font-mono font-semibold text-[#10b981] block truncate max-w-[150px]"
                                              title={money(imp.total_export_value_decimal, imp.money_status)}
                                            >
                                              {money(imp.total_export_value_decimal, imp.money_status)}
                                            </span>
                                          </div>

                                          <div>
                                            <span className="text-gray-400 text-[10px] uppercase block font-medium">
                                              Exporters
                                            </span>
                                            <span className="font-mono font-medium text-gray-200">
                                              {imp.exporters_count}
                                            </span>
                                          </div>
                                        </div>
                                      </div>

                                      {/* Level 4: Exporter Breakdown Details Table */}
                                      {isImpExpanded && (
                                        <div className="border-t border-[#262626] bg-[#141414] p-3">
                                          {isImpLoading ? (
                                            <div className="p-3 flex items-center space-x-2 text-xs text-gray-400">
                                              <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#10b981]" />
                                              <span>Loading exporter breakdown...</span>
                                            </div>
                                          ) : details.length === 0 ? (
                                            <div className="text-xs text-gray-500 italic p-2">
                                              No detailed breakdown records available.
                                            </div>
                                          ) : (
                                            <div className="overflow-x-auto rounded-lg border border-[#262626] bg-[#1a1a1a]">
                                              <table className="w-full text-xs text-left">
                                                <thead className="bg-[#242424] text-gray-400 font-bold uppercase text-[10px] tracking-wider border-b border-[#262626]">
                                                  <tr>
                                                    <th className="px-3.5 py-2.5">Exporter Name</th>
                                                    <th className="px-3.5 py-2.5">Product</th>
                                                    <th className="px-3.5 py-2.5 text-right">Quantity</th>
                                                    <th className="px-3.5 py-2.5">Unit</th>
                                                    <th className="px-3.5 py-2.5 text-right text-[#10b981]">
                                                      Total Value ($)
                                                    </th>
                                                  </tr>
                                                </thead>
                                                <tbody className="divide-y divide-[#262626] text-gray-200 font-medium">
                                                  {details.map((dt, dIdx) => (
                                                    <tr
                                                      key={dIdx}
                                                      className="hover:bg-[#222222] transition-colors"
                                                    >
                                                      <td className="px-3.5 py-2 text-white font-semibold">
                                                        {dt.exporter}
                                                      </td>
                                                      <td className="px-3.5 py-2 text-gray-300">
                                                        {dt.product}
                                                        {dt.source_file_name && <div className="text-[10px] text-gray-500">Source: {dt.source_file_name}</div>}
                                                      </td>
                                                      <td className="px-3.5 py-2 text-right font-mono">
                                                        {dt.quantity ?? '—'}
                                                      </td>
                                                      <td className="px-3.5 py-2 font-mono text-gray-400">
                                                        {dt.unit || '—'}
                                                      </td>
                                                      <td className="px-3.5 py-2 text-right font-mono text-[#10b981] font-bold">
                                                        {money(dt.total_value_decimal, dt.amount_reason)}
                                                      </td>
                                                    </tr>
                                                  ))}
                                                </tbody>
                                              </table>
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
