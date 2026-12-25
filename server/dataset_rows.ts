import { db } from './db';

function getRawDatasetRows(fileId?: string): Record<string, any>[] {
  if (fileId) {
    return db.files.get(fileId)?.rows || [];
  }
  return Array.from(db.files.values()).flatMap(file => file.rows ?? []);
}

export function getAllDatasetRows(fileId?: string): Array<{
  country: string;
  importer: string;
  exporter: string;
  product: string;
  total_value: number;
  quantity: number;
  unit: string;
}> {
  const rawRows = getRawDatasetRows(fileId);
  return rawRows.map((row) => {
    const country = row.Country || row.COUNTRY || row.DESTINATION_COUNTRY || row.cntry || row.ORIGIN || 'Unknown';
    const importer = row.Importer || row.IMPORTER || row.BUYER || row.BUYER_NAME || row.Consignee || 'Unknown Importer';
    const exporter = row.Exporter || row.EXPORTER || row.SELLER || row.SUPPLIER || row.SUPPLIER_NAME || 'Unknown Exporter';
    const product = row.Item || row.ITEM || row.PRODUCT || row.product_name || row.DESCRIPTION || 'Unknown Product';

    const fcVal = row['Total Value (USD)'] || row['Total FC (USD)'] || row.TOT_FC || row.VAL_USD || row.total_cost_usd || row.AMOUNT || 0;
    const total_value = typeof fcVal === 'number' ? fcVal : (parseFloat(String(fcVal)) || 0);

    const qtyVal = row.QTY || row.qty || row.Qty || row.QUANTITY || row.GROSS || row.NET || 0;
    const quantity = typeof qtyVal === 'number' ? qtyVal : (parseFloat(String(qtyVal)) || 0);

    const unit = row.UNT || row.unit || row.UNIT || row.UOM || row.qty_unit || 'KG';

    let cleanCountry = String(country).trim();
    if (!cleanCountry || cleanCountry.toLowerCase() === 'nan' || cleanCountry === '3004') cleanCountry = 'Unknown';
    else cleanCountry = cleanCountry.charAt(0).toUpperCase() + cleanCountry.slice(1).toLowerCase();

    return {
      country: cleanCountry,
      importer: String(importer).trim() || 'Unknown Importer',
      exporter: String(exporter).trim() || 'Unknown Exporter',
      product: String(product).trim() || 'Unknown Product',
      total_value,
      quantity,
      unit: String(unit).trim().toUpperCase() || 'KG',
    };
  });
}

export { getRawDatasetRows };
