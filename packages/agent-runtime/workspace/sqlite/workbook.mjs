import { writeFileSync } from "node:fs";
import { Zip, ZipDeflate } from "fflate";

const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const sheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const pkg = "http://schemas.openxmlformats.org/package/2006";
const types = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
const relationship = (type,file) =>
  '<Relationships xmlns="'+pkg+'/relationships"><Relationship Id="rId1" Type="'+office+'/'+type+'" Target="'+file+'"/></Relationships>';

function column(n) {
  let label = "";
  while (n > 0) {
    n--;
    label = String.fromCharCode(65+n%26) + label;
    n = Math.floor(n/26);
  }
  return label;
}

// All text is inline, including formula-like input. Excel rounds integers beyond
// 15 significant digits in numeric cells, so keep those identifiers as strings.
function cell(ref, value) {
  if (value === null) return "";
  const start = '<c r="'+ref+'"';
  if (typeof value === "number" && Math.abs(value) < 1e15)
    return start+'><v>'+value+'</v></c>';
  const text = typeof value === "object" ? value.base64 : String(value);
  if (text.length > 32767) throw Error("A cell exceeds the Excel character limit. Export JSON instead.");
  const xml = text.replace(/_x[\da-f]{4}_/gi, token => "_x005F" + token)
    .replace(/[\x00-\x08\x0b-\x0c\x0e-\x1f\ufffe\uffff]/g,
      c => "_x"+c.charCodeAt(0).toString(16).padStart(4,"0")+"_")
    .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll("\r","&#13;");
  return start+' t="inlineStr"><is><t xml:space="preserve">'+xml+'</t></is></c>';
}

export function workbook(fd, names, rows, scalar) {
  const zip = new Zip((error,chunk) => {
    if (error) throw error;
    writeFileSync(fd,chunk);
  });
  const part = (path,xml) => {
    const file = new ZipDeflate(path,{level:1});
    zip.add(file);
    if (xml) file.push(Buffer.from(xml),true);
    return file;
  };
  part("[Content_Types].xml",'<Types xmlns="'+pkg+'/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/>'+
    '<Override PartName="/xl/workbook.xml" ContentType="'+types+'sheet.main+xml"/>'+
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="'+types+'worksheet+xml"/></Types>');
  part("_rels/.rels",relationship("officeDocument","xl/workbook.xml"));
  part("xl/workbook.xml",'<workbook xmlns="'+sheet+'" xmlns:r="'+office+'"><sheets>'+
    '<sheet name="Results" sheetId="1" r:id="rId1"/></sheets></workbook>');
  part("xl/_rels/workbook.xml.rels",relationship("worksheet","worksheets/sheet1.xml"));
  const file = part("xl/worksheets/sheet1.xml");
  let buffer = '<worksheet xmlns="'+sheet+'"><sheetViews><sheetView workbookViewId="0">'+
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'+
    '<cols><col min="1" max="'+names.length+'" width="20" customWidth="1"/></cols><sheetData>';
  let count = 0, bytes = 0;
  const labels = names.map((_,i) => column(i+1));
  function flush(final) {
    bytes += Buffer.byteLength(buffer);
    if (bytes > 64*1024*1024) throw Error("Excel sheet exceeds 64 MB. Filter the rows or export CSV.");
    file.push(Buffer.from(buffer),final);
    buffer = "";
  }
  function row(values) {
    if (++count > 1048576) throw Error("Too many rows for Excel. Filter the results.");
    buffer += '<row r="'+count+'">';
    for (let i=0; i<values.length; i++) {
      buffer += cell(labels[i]+count,scalar(values[i]));
      if (buffer.length >= 65536) flush(false);
    }
    buffer += "</row>";
  }
  row(names);
  for (const values of rows) row(values);
  buffer += '</sheetData><autoFilter ref="A1:'+labels.at(-1)+count+'"/></worksheet>';
  flush(true);
  zip.end();
  return {count:count-1};
}
