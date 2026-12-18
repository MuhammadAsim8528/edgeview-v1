// Synthetic dBASE III-compatible fixed-width fixture, no purchased source data.
export const dbfFields = [
  { name:'BE_LINK', type:'C', width:12, decimals:0 },
  { name:'BE_DATE', type:'D', width:8, decimals:0 },
  { name:'COUNTRY', type:'C', width:8, decimals:0 },
  { name:'IMPORTER', type:'C', width:20, decimals:0 },
  { name:'EXPORTER', type:'C', width:20, decimals:0 },
  { name:'ITEM', type:'C', width:20, decimals:0 },
  { name:'TOT_FC', type:'N', width:20, decimals:2 },
  { name:'ACTIVE', type:'L', width:1, decimals:0 },
] as const;
export const dbfHeaderLength = 33+32*dbfFields.length;
export const dbfRecordLength = 1+dbfFields.reduce((sum,field)=>sum+field.width,0);
export const dbfFieldOffset = (index: number) => 32+32*index;
export const dbfRecordOffset = (index: number) => dbfHeaderLength+dbfRecordLength*index;

export function makeDbfFixture(): Buffer {
  // Buffer latin1 is used only to construct specified single-byte fixture
  // code points; 0x80 deliberately means Euro in Windows-1252, not Latin-1.
  const records = [
    { flag:0x20, values:['S1','20260901','Kenya','Fixture Buyer','Fixture Seller','Caf\xe9 \x80','9007199254740993.01','T'] },
    { flag:0x2a, values:['S1','20260901','Kenya','Deleted Fixture','Fixture Seller','\x81','9999.00','?'] },
    { flag:0x20, values:['S1','20260901','Kenya','Fixture Buyer','Fixture Seller','Second product','0.10','Y'] },
    { flag:0x20, values:['S2','20260902','Kenya','Fixture Buyer','Fixture Seller','Unknown amount','','?'] },
    { flag:0x20, values:['S3','20260903','Uganda','Fixture Buyer','Fixture Seller','=literal','0.00','F'] },
  ];
  const bytes=Buffer.alloc(dbfHeaderLength+dbfRecordLength*records.length+1);
  bytes[0]=0x03; bytes[1]=126; bytes[2]=9; bytes[3]=1; bytes[29]=0x03;
  bytes.writeUInt32LE(records.length,4); bytes.writeUInt16LE(dbfHeaderLength,8); bytes.writeUInt16LE(dbfRecordLength,10);
  for(const [index,field] of dbfFields.entries()) {
    const offset=dbfFieldOffset(index);
    bytes.write(field.name,offset,10,'ascii'); bytes[offset+11]=field.type.charCodeAt(0);
    bytes[offset+16]=field.width; bytes[offset+17]=field.decimals;
  }
  bytes[dbfHeaderLength-1]=0x0d;
  for(const [index,record] of records.entries()) {
    let offset=dbfRecordOffset(index);
    bytes[offset++]=record.flag;
    for(const [position,field] of dbfFields.entries()) {
      const raw=Buffer.from(record.values[position],'latin1');
      if(raw.length>field.width) throw new Error('Fixture field too long');
      bytes.fill(0x20,offset,offset+field.width);
      raw.copy(bytes,field.type==='N'?offset+field.width-raw.length:offset);
      offset+=field.width;
    }
  }
  bytes[bytes.length-1]=0x1a;
  return bytes;
}
