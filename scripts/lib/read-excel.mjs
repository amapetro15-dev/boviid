// Чтение Excel заказчика: каждый лист → массив строк { _row: номер строки в Excel, 'Заголовок': значение }
import { ExcelJS, isEmpty } from './clean.mjs';

export async function readWorkbook(path) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  const sheets = {};
  for (const ws of wb.worksheets) {
    const headers = ws.getRow(1).values; // values[0] у ExcelJS всегда пустой
    const rows = [];
    ws.eachRow((row, r) => {
      if (r === 1) return;
      const obj = { _row: r };
      let filled = false;
      for (let c = 1; c < headers.length; c++) {
        const h = headers[c];
        if (!h) continue;
        const v = row.getCell(c).value;
        obj[String(h).trim()] = v;
        if (!isEmpty(v)) filled = true;
      }
      if (filled) rows.push(obj);
    });
    sheets[ws.name] = rows;
  }
  return sheets;
}
