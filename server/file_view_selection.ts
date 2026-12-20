import { normalizeFileRows, groupShipmentRows, sortByProjectedAmount, type ShipmentGroupingOptions } from './grouping';

// This pure selector is shared by the desktop API and browser-side processing.
export function selectFileViewRows(rawRows: Record<string, any>[], query: Record<string, unknown>, reviewedOptions?: ShipmentGroupingOptions) {
    const search = (query.search as string || '').toLowerCase().trim();
    const sortBy = query.sort_by as string;
    const sortDir = (query.sort_dir as string || 'asc').toLowerCase();

    const isGrouped = query.group_shipments === 'true' || query.group === 'true';
    const productFilter = (query.product as string || '').toLowerCase().trim();
    const countryFilter = (query.country as string || '').toLowerCase().trim();
    const importerFilter = (query.importer as string || '').toLowerCase().trim();
    const startDate = (query.start_date as string || '').trim();
    const endDate = (query.end_date as string || '').trim();

    const rowIndexes = new Map<Record<string, any>, number>();
    let rows = normalizeFileRows(rawRows);
    rows.forEach((row, index) => rowIndexes.set(row, index));

    if (countryFilter) {
      rows = rows.filter((r) => String(r.Country || r.country || '').toLowerCase() === countryFilter);
    }

    if (importerFilter) {
      rows = rows.filter((r) => String(r.Importer || r.importer || '').toLowerCase() === importerFilter);
    }

    if (isGrouped || reviewedOptions) {
      const sourceIndexes = rows.map(row => rowIndexes.get(row)!);
      rows = groupShipmentRows(rows, { ...reviewedOptions, groupRows: isGrouped }).map(row => {
        const indices = row._edgeview_source_row_indices;
        return Array.isArray(indices) ? {
          ...row, _edgeview_source_row_indices: indices.map(index => sourceIndexes[index]),
        } : row;
      });
    }

    if (startDate || endDate) {
      rows = rows.filter((r) => {
        let d = String(r.Date || r.date || '').trim();
        if (/^\d{8}$/.test(d)) d = d.slice(0,4) + '-' + d.slice(4,6) + '-' + d.slice(6);
        // Unknown dates cannot be admitted into an explicitly bounded interval.
        if (!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(d)) return false;
        const day = d.slice(0,10);
        if (startDate && day < startDate) return false;
        if (endDate && day > endDate) return false;
        return true;
      });
    }

    if (productFilter) {
      rows = rows.filter((r) => String(r.Item || r.item || '').toLowerCase().includes(productFilter));
    }

    if (search) {
      rows = rows.filter((r) =>
        Object.values(r).some((v) => String(v).toLowerCase().includes(search))
      );
    }

    if (sortBy) {
      const sortKey = ({ date: 'Date', country: 'Country', importer: 'Importer', exporter: 'Exporter', item: 'Item', total_fc_usd: 'Total Value (USD)' } as Record<string, string>)[sortBy] || sortBy;
      if (sortKey === 'Total Value (USD)' && (isGrouped || reviewedOptions)) {
        // Sort the reviewed exact amounts, never mixed Number/string display
        // values. Unknown amounts stay last in either direction.
        return sortByProjectedAmount(rows,
          row => row._edgeview_amount_status === 'known' ? row._edgeview_amount_decimal : null,
          sortDir === 'asc' ? 1 : -1);
      }
      rows = [...rows].sort((a, b) => {
        const valA = a[sortKey];
        const valB = b[sortKey];
        if (typeof valA === 'number' && typeof valB === 'number') {
          return sortDir === 'asc' ? valA - valB : valB - valA;
        }
        const strA = String(valA ?? '').toLowerCase();
        const strB = String(valB ?? '').toLowerCase();
        if (strA < strB) return sortDir === 'asc' ? -1 : 1;
        if (strA > strB) return sortDir === 'asc' ? 1 : -1;
        return 0;
      });
    }

    return rows;
}
